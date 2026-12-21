-- 0030: maps on screens (CMS-117; docs/wayfinding-plan.md section 6.5; step 3.1 of its section
-- 9). Every earlier file is unchanged. Michael agreed the migration and its three parts on
-- 21 December 2026 (plan section 14.18): section 6.10 had named one migration for wayfinding's
-- tables, in phase 2.
--
--   1. app: a row of the eighth type, 'wayfinding' (LIBRARY_APP_TYPES of
--      packages/contracts/src/app.ts). Its settings ({ mapId, hereRef, facingDegrees, categories,
--      linkId }, WayfindingScreenSettingsSchema) are an object of at most 4 KB, as every type's
--      (app_settings_shape, 0007). The map and the link are named inside the settings, with no
--      foreign key: a map is deleted by a mark and a link is revoked by a mark, neither of which
--      a key would refuse, so the API checks both when the app is saved and again at every push.
--   2. publication: the manifest may be schema version 7 (ManifestV7Schema: version 6 with the
--      item kind 'wayfinding'). Nothing else of the check changes.
--   3. publication_map_asset: the row that ties a published map version to the publication that
--      put it on a screen, as publication_asset does for a media file (D13). The player's two
--      file routes read it, so a screen can download the public document of exactly the versions
--      its own publication names; "which screens show this map" reads it; and its key keeps a
--      version that a screen still shows from ever being removed.
--
-- No route reads or writes any of this yet: the API of step 3.1 creates the app, writes version 7
-- and this table's rows, and serves the document. Until then the API never writes the type
-- 'wayfinding', a version 7 manifest or a row of the new table.
--
-- The new table's rules are publication_asset's:
--   - A row can be added only in the transaction that created its publication, and only as the
--     frozen manifest lists it (0004, 0025): at the row's position the manifest has an item of
--     kind 'wayfinding' whose map.assetId is the row's version. The guard also holds the item's
--     map.bytes and map.sha256 to the version's own public_bytes and public_sha256, so a
--     manifest can never promise a player other bytes than the route serves. A draft has no
--     public document, so its size and hash are NULL and it is refused: only a published
--     version, which never changes again (wayfinding_map_version_guard, 0027), gets a row.
--   - Rows are immutable for every role, the table owner included, as a publication is.
--   - Forced row-level security with the tenant policy. The guard runs as the inserting role, so
--     it sees the publication and the version only inside the role's own organisation; the
--     policy's WITH CHECK and the two composite keys hold the row to that organisation too. The
--     guard's own org_id tests repeat what those already hold.
--
-- Grants: SELECT and INSERT on publication_map_asset to tinnox_app, as on publication_asset
-- (0001). tinnox_app's table-wide INSERT and SELECT on app (0007) and on publication (0001) cover
-- the widened checks. tinnox_definer gets nothing, and no sec.* function is added or changed.
--
-- Locks: ACCESS EXCLUSIVE on app and publication until commit (DROP and ADD CONSTRAINT), and
-- SHARE ROW EXCLUSIVE on publication, wayfinding_map_version and organization, also until commit,
-- for the new table's keys (it blocks their writes, not their reads). No table is rewritten. app
-- is read once for its CHECK (a few dozen rows per organisation); publication is read once to
-- validate publication_manifest_shape, which reads each manifest's top-level fields, as 0009,
-- 0011 and 0024 did (one row per publish). Every existing row passes. An API from before 0030
-- never writes what the new checks allow, so migrate, then start the new API; run it while the
-- API is idle.

-- ---------------------------------------------------------------------------- 1. app

ALTER TABLE public.app
  -- 0024's check, widened under its own name (twin: LIBRARY_APP_TYPES).
  DROP CONSTRAINT app_type_known,
  ADD CONSTRAINT app_type_known
    CHECK (type IN ('clock', 'date', 'countdown', 'ticker', 'qr', 'text', 'web', 'wayfinding'));

-- --------------------------------------------------------------------- 2. publication

-- 0024's NULL-safe form, with 7 added.
ALTER TABLE public.publication DROP CONSTRAINT publication_manifest_shape,
  ADD CONSTRAINT publication_manifest_shape CHECK (
    (
      jsonb_typeof(manifest) = 'object'
      AND manifest ->> 'schemaVersion' IN ('1', '2', '3', '4', '5', '6', '7')
      AND manifest ->> 'publicationId' = id::text
      AND manifest ->> 'displayId' = display_id::text
      AND jsonb_typeof(manifest -> 'assets') = 'array'
      AND jsonb_array_length(manifest -> 'assets') BETWEEN 1 AND 500
      AND pg_column_size(manifest) <= 1048576
    ) IS TRUE
  );

-- ----------------------------------------------------------- 3. publication_map_asset

CREATE TABLE public.publication_map_asset (
  publication_id uuid NOT NULL,
  -- The index of the wayfinding item in the manifest's assets.
  position       integer NOT NULL,
  org_id         uuid NOT NULL,
  -- The published version whose public document the item draws.
  map_version_id uuid NOT NULL,
  PRIMARY KEY (publication_id, position),
  CONSTRAINT publication_map_asset_position_range CHECK (position >= 0),
  CONSTRAINT publication_map_asset_org_fk FOREIGN KEY (org_id)
    REFERENCES public.organization (id),
  CONSTRAINT publication_map_asset_publication_fk FOREIGN KEY (publication_id, org_id)
    REFERENCES public.publication (id, org_id),
  -- NO ACTION: a version that a publication names cannot be removed.
  CONSTRAINT publication_map_asset_version_fk FOREIGN KEY (map_version_id, org_id)
    REFERENCES public.wayfinding_map_version (id, org_id)
);
-- "Which screens show this version", and the key's check from wayfinding_map_version.
CREATE INDEX publication_map_asset_version_idx ON public.publication_map_asset (map_version_id);

CREATE FUNCTION public.publication_map_asset_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  item jsonb;
BEGIN
  SELECT p.manifest -> 'assets' -> NEW.position INTO item
  FROM public.publication p
  WHERE p.id = NEW.publication_id AND p.org_id = NEW.org_id
    AND p.xmin = pg_catalog.pg_current_xact_id()::xid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'publication assets can only be added with their publication'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- IS NOT TRUE: an item with no kind or no map makes the test NULL, and NULL must refuse.
  IF (
    item ->> 'kind' = 'wayfinding'
    AND item -> 'map' ->> 'assetId' = NEW.map_version_id::text
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'publication asset does not match the manifest'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- The size and the hash the manifest gives the player are the stored document's own. A draft's
  -- are NULL, which equal nothing.
  PERFORM 1
  FROM public.wayfinding_map_version v
  WHERE v.id = NEW.map_version_id AND v.org_id = NEW.org_id
    AND pg_catalog.to_jsonb(v.public_bytes) = item -> 'map' -> 'bytes'
    AND pg_catalog.encode(v.public_sha256, 'hex') = item -> 'map' ->> 'sha256';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'publication asset does not match the manifest'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- Trigger functions run as the inserting role; nobody needs to call this one directly.
REVOKE ALL ON FUNCTION public.publication_map_asset_guard() FROM PUBLIC;

CREATE TRIGGER publication_map_asset_insert_guard BEFORE INSERT ON public.publication_map_asset
  FOR EACH ROW EXECUTE FUNCTION public.publication_map_asset_guard();
CREATE TRIGGER publication_map_asset_immutable BEFORE UPDATE OR DELETE
  ON public.publication_map_asset
  FOR EACH ROW EXECUTE FUNCTION public.reject_change();
CREATE TRIGGER publication_map_asset_no_truncate BEFORE TRUNCATE ON public.publication_map_asset
  FOR EACH STATEMENT EXECUTE FUNCTION public.reject_change();

ALTER TABLE public.publication_map_asset ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publication_map_asset FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.publication_map_asset
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

GRANT SELECT, INSERT ON public.publication_map_asset TO tinnox_app;
