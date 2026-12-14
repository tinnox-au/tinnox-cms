-- 0025: a web page's fallback image is a published file (CMS-18, DEC-49; step 6 of
-- docs/portal-v2/stage-c-web-pages.md, section 9.6). Every earlier file is unchanged.
--
-- publication_asset_guard (0004) takes an asset row only when its media_id is the assetId of the
-- manifest item at the row's position. A web item of manifest version 6 has no assetId of its own:
-- its optional fallback image is at fallback.assetId (ManifestWebItemSchema,
-- packages/contracts/src/manifest.ts). Without a row the player cannot download that image
-- (POST /api/player/media-urls and the signed media route read publication_asset), retention would
-- not keep it, and "where is this used" would not see it. So the guard also takes, at the
-- position of an item whose kind is 'web', that item's fallback.assetId. A web item whose fallback
-- is null gets no row; no other kind gains anything. The same xmin test, the same errors, the
-- same search_path and the same trigger; CREATE OR REPLACE keeps the owner and the grants, and the
-- REVOKE is repeated so the function stays out of PUBLIC's reach.
--
-- This migration was not in section 9's build plan: step 6 found that the 0004 guard refuses the
-- row the design gives a fallback image (9.1, decision I).
--
-- Locks: none on any table. Replacing the function locks only its catalogue row; a publish that
-- runs meanwhile fires the old or the new body, and every row the old body took the new one takes
-- too. No row is read or rewritten.

CREATE OR REPLACE FUNCTION public.publication_asset_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  item jsonb;
  listed text;
BEGIN
  SELECT p.manifest -> 'assets' -> NEW.position INTO item
  FROM public.publication p
  WHERE p.id = NEW.publication_id AND p.org_id = NEW.org_id
    AND p.xmin = pg_catalog.pg_current_xact_id()::xid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'publication assets can only be added with their publication'
      USING ERRCODE = 'restrict_violation';
  END IF;
  listed := item ->> 'assetId';
  -- A web item (version 6) names its one file, its fallback image, under fallback; a null
  -- fallback yields NULL here, which no media_id matches.
  IF listed IS DISTINCT FROM NEW.media_id::text AND item ->> 'kind' = 'web' THEN
    listed := item -> 'fallback' ->> 'assetId';
  END IF;
  IF listed IS DISTINCT FROM NEW.media_id::text THEN
    RAISE EXCEPTION 'publication asset does not match the manifest'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.publication_asset_guard() FROM PUBLIC;
