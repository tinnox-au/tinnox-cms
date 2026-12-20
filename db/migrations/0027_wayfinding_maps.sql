-- 0027: wayfinding maps in the CMS (CMS-116; docs/wayfinding-plan.md sections 6.1, 6.3 and 7.3;
-- step 2.1 of its build plan, section 9). Every earlier file is unchanged.
--
--   1. organization: wayfinding_enabled, the per-organisation switch of decision W16.
--   2. wayfinding_map: one map of an organisation: its name, the title visitors see, its site,
--      and the version shown to the public now.
--   3. wayfinding_map_version: one imported document, kept as the bytes that were checked, and,
--      once it is published, the public document derived from it.
--   4. wayfinding_link: a public address of a map: the token a QR code carries.
--   5. wayfinding_closure: paths and connectors closed for a time.
--   6. wayfinding_link_day: how often a link was opened on a day (decision W8, b).
--   7. Row-level security and grants.
--   8. sec.wayfinding_link_by_token_hash: the organisation, link and map of a token's hash.
--
-- No route reads or writes any of this yet: step 2.2 (the operator routes) imports, publishes
-- and makes links, and step 2.3 (the public route) opens a link and counts. Phase 5 writes
-- closures. Until then only the tests write these tables.
--
-- Where the plan left the choice to this step:
--   - Documents are bytea, not jsonb. A version is evidence of what was checked and what was
--     published, and the public document goes to phones now and to players in phase 3 with its
--     SHA-256 and size (plan 6.5), so the row keeps the exact bytes and the database works out
--     the hash and the size itself (generated columns): neither is a claim the API makes. jsonb
--     keeps a value, not its bytes, and its text form is PostgreSQL's to choose. Each document
--     must still parse as one JSON object with no key twice in any object (IS JSON, checked on
--     the bytes), at most 8 MiB. Nothing in SQL reads inside a document. To tell that no key
--     is there twice, PostgreSQL reads every string of the document, so the rule also refuses
--     two escapes that are JSON and that PostgreSQL cannot hold as text: \u0000, and half a
--     surrogate pair (\ud800 with no second half). The map format refuses both in every label
--     (packages/contracts/src/wayfinding.ts), so no checked map holds either.
--   - "Published" is a fact the keys hold. A version's publish columns are set once, together,
--     and wayfinding_map.published_version_id can only name a version of the same map that has
--     them: the generated column `published` is carried into the key, as media.is_page is
--     (0022). So a map with a published version always has a public document to serve, and
--     section 8's function needs to read no document.
--   - A link's hash is generated from its token, so the two cannot disagree, and
--     tinnox_definer reads the hash and never the token (plan 7.3, items 1 and 4).
--   - A closure names paths and connectors by reference, which is what the route finder takes
--     (WayfindingClosuresV2, packages/domain/src/wayfinding-route-v2.ts). The plan's "or an
--     area" has no column: phase 5 either turns an area into the paths inside it when the
--     closure is made, or adds the column then.
--   - The switch stops the public address too: section 8's function finds no link of an
--     organisation whose wayfinding is switched off, so staff can take a map off the public
--     host at once. Switching it on again brings the links back.
--   - A map is never deleted here, only hidden (deleted_at): the runtime role gets no DELETE on
--     any of these tables. Removing old versions is the data lifecycle work's (plan 6.1).
--
-- Grants, each with the statement that needs it. tinnox_app:
--   wayfinding_map
--     SELECT: the list and a map's page (step 2.2); the open's read of the public title and
--       the published version (step 2.3).
--     INSERT (org_id, name, public_title, site_id): creating a map (step 2.2).
--     UPDATE (name, public_title, site_id, published_version_id, deleted_at): renaming, the
--       publish and the withdrawal (which set and clear published_version_id), and hiding a
--       deleted map (step 2.2). Nothing else of a map changes.
--   wayfinding_map_version
--     SELECT: the versions of a map and the publish preview (step 2.2); the open's read of
--       the public document (step 2.3).
--     INSERT (org_id, map_id, document, checker_version, warning_codes, imported_by): the
--       import (step 2.2). Not id, imported_at or any publish column: the database gives the
--       id and stamps the import, and no version is born published.
--     UPDATE (public_document, published_by, published_at, publish_confirmation): the
--       publish (step 2.2), once (wayfinding_map_version_guard).
--   wayfinding_link
--     SELECT: the list with each link's address and code (step 2.2), and in phase 3 the push,
--       which writes the address into a screen's manifest. This reads the token: plan 7.3,
--       item 4, which step 2.7 records as a residual.
--     INSERT (org_id, map_id, label, start_ref, token, created_by): making a link (step 2.2).
--     UPDATE (revoked_at, revoked_by): revoking it (step 2.2). Nothing else of a link changes.
--   wayfinding_closure
--     SELECT: the open's read of the closures active now (step 2.3). No write: phase 5 brings
--       its routes and their grants.
--   wayfinding_link_day
--     SELECT: the counts beside each link (step 2.2). INSERT (link_id, day, org_id, opens) and
--       UPDATE (opens): the counting job's upsert, once a minute (step 2.3).
--   sec.wayfinding_link_by_token_hash(bytea)
--     EXECUTE: the open (step 2.3).
-- tinnox_definer, for that function alone:
--   wayfinding_link SELECT (id, org_id, map_id, token_sha256, revoked_at): never the token,
--     the label or the starting place.
--   wayfinding_map SELECT (id, org_id, published_version_id, deleted_at): never a name or title.
--   organization: nothing new. Its table-wide SELECT (0001) covers wayfinding_enabled, which is
--     not a secret.
-- tinnox_migrator owns the tables, as every other.
--
-- The new sec.* function (AGENTS.md section 1). A visitor's phone sends a link's token and
-- nothing else, so the organisation is unknown until the token's hash is found: a read across
-- organisations by the hash of a 256-bit secret, as sec.device_by_token_hash is. It takes only
-- the hash and returns three ids, and only for a link that is not revoked, of a map that is
-- not deleted and has a published version, in an organisation with wayfinding switched on.
-- Every other case returns no row, so the route answers them all alike (plan 6.3, threat T24).
-- The API then reads the map under row-level security, inside the organisation the function
-- named.
--
-- Held by the application, not here: that a document is a checked format 2 map and that the
-- public document is the one derived from it (the checker and deriveWayfindingPublicMap; the
-- database holds JSON, size and hash only); that a link's starting place and a closure's
-- references exist in the map (a reference the map lacks starts or closes nothing); that
-- nothing is added to a deleted map (the guard holds the map's own row: a version or a link
-- added to a deleted map is kept, never shown and never answered); who may
-- publish (W4) and the stale-publish answer (the publish writes WHERE published_version_id is
-- what the member saw); how many maps, versions and links an organisation may have; which
-- calendar wayfinding_link_day.day is on (the counting job's: the day at the map's site, or
-- in UTC for a map with none).
--
-- Locks: ACCESS EXCLUSIVE on organization until commit (ADD COLUMN, NOT NULL with a constant
-- default, is a catalogue change: nothing is rewritten or scanned), so every read of an
-- organisation row waits for it: sign-in and the session lookup. SHARE ROW EXCLUSIVE on
-- organization, site and membership from the first CREATE TABLE to commit, for the new foreign
-- keys: writes to those tables wait, reads do not. The five new tables are empty, and creating
-- the function locks only its own catalogue rows. On an idle system all of this is
-- milliseconds; behind a long transaction on organization the file waits up to the runner's
-- lock_timeout (30 s) and then fails, so run it while the API is quiet. An API from before
-- 0027 keeps working: it names none of this. So migrate, then start the new API.

-- ------------------------------------------------------------------ 1. organization

ALTER TABLE public.organization
  -- W16: TINNOX staff switch wayfinding on per organisation; off until they do. tinnox_app
  -- reads it and can never write it (no UPDATE on organization), as web_pages_enabled (0024).
  ADD COLUMN wayfinding_enabled boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------- 2. wayfinding_map

-- Twins in packages/contracts/src/wayfinding-map.ts (the limits and lists named beside each
-- CHECK below). The contract counts UTF-16 code units and char_length counts characters, so
-- the database is never the stricter.
CREATE TABLE public.wayfinding_map (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES public.organization (id),
  -- For members: the list in the portal.
  name         text NOT NULL,
  -- For visitors: the phone page shows it at the top, beside the host (threat T26).
  public_title text NOT NULL,
  -- The site the map is of, when the organisation keeps sites; its time zone is the map's.
  site_id      uuid,
  -- The version the public sees now; NULL while nothing is published or after a withdrawal.
  published_version_id uuid,
  -- True exactly when a version is named, and carried into the key below, so that the
  -- version named is one that has been published.
  published_version_published boolean
    GENERATED ALWAYS AS (CASE WHEN published_version_id IS NOT NULL THEN true END) STORED,
  -- A deleted map is hidden, and its links stop answering at once (section 8).
  deleted_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  -- WAYFINDING_MAP_NAME_MAX_LENGTH.
  CONSTRAINT wayfinding_map_name_length CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT wayfinding_map_name_trimmed CHECK (name = btrim(name)),
  -- WAYFINDING_PUBLIC_TITLE_MAX_LENGTH.
  CONSTRAINT wayfinding_map_public_title_length CHECK (char_length(public_title) BETWEEN 1 AND 80),
  CONSTRAINT wayfinding_map_public_title_trimmed CHECK (public_title = btrim(public_title)),
  CONSTRAINT wayfinding_map_public_title_one_line CHECK (public_title !~ '[\n\r]'),
  CONSTRAINT wayfinding_map_site_fk FOREIGN KEY (site_id, org_id)
    REFERENCES public.site (id, org_id)
);
-- The list of an organisation's maps, oldest first; a hidden map is not in it.
CREATE INDEX wayfinding_map_live_idx ON public.wayfinding_map (org_id, created_at)
  WHERE deleted_at IS NULL;
CREATE TRIGGER wayfinding_map_set_updated_at BEFORE UPDATE ON public.wayfinding_map
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- A deleted map is final: no write may bring it back, rename it, or show or withdraw a version
-- on it. The guard holds the map's own row and no other: a version or a link can still be
-- written for a deleted map, and it changes nothing a visitor sees, because the map can no
-- longer name the version and section 8 finds no link of a deleted map. The API never reaches
-- either: its writes name a map WHERE deleted_at IS NULL and answer 404 otherwise.
CREATE FUNCTION public.wayfinding_map_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'a deleted map cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'wayfinding_map_guard';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER wayfinding_map_guard BEFORE UPDATE ON public.wayfinding_map
  FOR EACH ROW EXECUTE FUNCTION public.wayfinding_map_guard();

-- Trigger functions run as the writing role; nobody needs to call them directly.
REVOKE ALL ON FUNCTION public.wayfinding_map_guard() FROM PUBLIC;

-- -------------------------------------------------------- 3. wayfinding_map_version

CREATE TABLE public.wayfinding_map_version (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL,
  map_id          uuid NOT NULL,
  -- The normalised format 2 document, hidden features included, as the bytes of the JSON
  -- text the API checked (UTF-8). Never changed, and never sent to the public.
  document        bytea NOT NULL,
  document_sha256 bytea GENERATED ALWAYS AS (sha256(document)) STORED,
  document_bytes  integer GENERATED ALWAYS AS (octet_length(document)) STORED,
  -- Which checker passed it, so that a later, stricter checker can say which versions it has
  -- not seen.
  checker_version integer NOT NULL,
  -- The codes of the checker's warnings, never its text, which names places. The import writes
  -- each code once; the database holds their shape and their number, not that.
  warning_codes   text[] NOT NULL,
  -- The member who imported it.
  imported_by     uuid NOT NULL,
  imported_at     timestamptz NOT NULL DEFAULT now(),
  -- Set once, together, by the publish. public_document is what visitors get: the document
  -- with its hidden features and their paths left out, derived at the publish and never at
  -- an open (plan 7.3, item 5).
  public_document bytea,
  public_sha256   bytea GENERATED ALWAYS AS (sha256(public_document)) STORED,
  public_bytes    integer GENERATED ALWAYS AS (octet_length(public_document)) STORED,
  -- The Admin or Owner who published it (W4), and the sentence they confirmed.
  published_by    uuid,
  published_at    timestamptz,
  publish_confirmation text,
  published       boolean GENERATED ALWAYS AS (published_at IS NOT NULL) STORED,
  UNIQUE (id, org_id),
  -- The target of wayfinding_map's key: a version, its map, and whether it has been published.
  CONSTRAINT wayfinding_map_version_published_key UNIQUE (id, map_id, org_id, published),
  -- WAYFINDING_V2_LIMITS.maxDocumentBytes. "{}" is the shortest JSON object.
  CONSTRAINT wayfinding_map_version_document_size
    CHECK (octet_length(document) BETWEEN 2 AND 8388608),
  -- One JSON object, in UTF-8, with no key twice in any object: two readers of the same bytes
  -- then never see two different maps (threat T27). Also no \u0000 and no half of a surrogate
  -- pair as an escape in any string, key or value: WITH UNIQUE KEYS reads them all (header).
  CONSTRAINT wayfinding_map_version_document_json
    CHECK (document IS JSON OBJECT WITH UNIQUE KEYS),
  CONSTRAINT wayfinding_map_version_public_document_size
    CHECK ((public_document IS NULL OR octet_length(public_document) BETWEEN 2 AND 8388608) IS TRUE),
  CONSTRAINT wayfinding_map_version_public_document_json
    CHECK ((public_document IS NULL OR public_document IS JSON OBJECT WITH UNIQUE KEYS) IS TRUE),
  CONSTRAINT wayfinding_map_version_checker_version_range CHECK (checker_version >= 1),
  -- At most 100 codes (WAYFINDING_VERSION_MAX_WARNING_CODES) in one dimension, none NULL, each
  -- a lower-case identifier of at most 64 characters (WAYFINDING_WARNING_CODE_PATTERN). The
  -- codes are joined by commas to be matched, and split again to be counted, so a code with a
  -- comma in it is not taken for two. The count also refuses a NULL, which the join skips; the
  -- test for NULL before it says so by name and is not needed for it.
  CONSTRAINT wayfinding_map_version_warning_codes_shape CHECK (
    cardinality(warning_codes) = 0
    OR (
      array_ndims(warning_codes) = 1
      AND cardinality(warning_codes) <= 100
      AND array_position(warning_codes, NULL) IS NULL
      AND array_to_string(warning_codes, ',') ~ '^[a-z][a-z0-9_]{0,63}(,[a-z][a-z0-9_]{0,63})*$'
      AND cardinality(string_to_array(array_to_string(warning_codes, ','), ','))
        = cardinality(warning_codes)
    )
  ),
  -- All four or none. num_nulls is never NULL.
  CONSTRAINT wayfinding_map_version_publish_together CHECK (
    (num_nulls(public_document, published_by, published_at, publish_confirmation) IN (0, 4)) IS TRUE
  ),
  -- WAYFINDING_PUBLISH_CONFIRMATIONS: which sentence the member confirmed. A reworded
  -- sentence is a new code.
  CONSTRAINT wayfinding_map_version_publish_confirmation_known CHECK (
    (publish_confirmation IS NULL OR publish_confirmation IN ('public_and_safe_1')) IS TRUE
  ),
  CONSTRAINT wayfinding_map_version_published_after_import CHECK (
    (published_at IS NULL OR published_at >= imported_at) IS TRUE
  ),
  CONSTRAINT wayfinding_map_version_map_fk FOREIGN KEY (map_id, org_id)
    REFERENCES public.wayfinding_map (id, org_id),
  CONSTRAINT wayfinding_map_version_imported_by_fk FOREIGN KEY (imported_by, org_id)
    REFERENCES public.membership (id, org_id),
  CONSTRAINT wayfinding_map_version_published_by_fk FOREIGN KEY (published_by, org_id)
    REFERENCES public.membership (id, org_id)
);
-- The versions of a map, newest first. The list never reads a document: it names the columns
-- it shows, and the two sizes and hashes are columns of their own.
CREATE INDEX wayfinding_map_version_map_idx
  ON public.wayfinding_map_version (map_id, imported_at DESC);

-- A version is written once. The publish sets its four publish columns, once; nothing else of
-- it ever changes, and a published version never changes again. The API never reaches this:
-- the publish writes WHERE published_at IS NULL, and tinnox_app holds UPDATE on the publish
-- columns only. A later migration that updates version rows must lift the guard for its
-- backfill and restore it in the same transaction.
CREATE FUNCTION public.wayfinding_map_version_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'a published map version cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'wayfinding_map_version_guard';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.map_id IS DISTINCT FROM OLD.map_id
     OR NEW.document IS DISTINCT FROM OLD.document
     OR NEW.checker_version IS DISTINCT FROM OLD.checker_version
     OR NEW.warning_codes IS DISTINCT FROM OLD.warning_codes
     OR NEW.imported_by IS DISTINCT FROM OLD.imported_by
     OR NEW.imported_at IS DISTINCT FROM OLD.imported_at THEN
    RAISE EXCEPTION 'only the publish columns of a map version may be set'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'wayfinding_map_version_guard';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER wayfinding_map_version_guard BEFORE UPDATE ON public.wayfinding_map_version
  FOR EACH ROW EXECUTE FUNCTION public.wayfinding_map_version_guard();

REVOKE ALL ON FUNCTION public.wayfinding_map_version_guard() FROM PUBLIC;

-- The version the public sees is a published version of this very map: the key carries the
-- map, the organisation and `published`, which is true on this side whenever a version is
-- named. MATCH SIMPLE: a map with nothing published (both NULL) is not checked. NO ACTION:
-- versions are never deleted by the runtime role, and a version's `published` only ever goes
-- from false to true, when no map can yet name it.
ALTER TABLE public.wayfinding_map
  ADD CONSTRAINT wayfinding_map_published_version_fk
    FOREIGN KEY (published_version_id, id, org_id, published_version_published)
    REFERENCES public.wayfinding_map_version (id, map_id, org_id, published);

-- --------------------------------------------------------------- 4. wayfinding_link

CREATE TABLE public.wayfinding_link (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL,
  map_id       uuid NOT NULL,
  -- For members: where the code hangs, for example "Gate 3 screen".
  label        text NOT NULL,
  -- Where a visitor who opens the link starts: a place's reference, or NULL for "ask".
  start_ref    text,
  -- The secret part of the address: 32 random bytes as base64url, made by the API. Kept
  -- readable on purpose (plan 7.3, item 4): the portal shows the address and the push writes
  -- it into a screen's code. It opens the public map and nothing else.
  token        text NOT NULL,
  -- What the public route looks a token up by. The token is 43 ASCII characters with no
  -- backslash (wayfinding_link_token_shape), so its bytea input form is its bytes: this is
  -- the SHA-256 of the token as the phone sends it. A token with a backslash never gets that
  -- far: its escape either does not read, and the cast refuses it, or reads, and the CHECK does.
  token_sha256 bytea GENERATED ALWAYS AS (sha256(token::bytea)) STORED,
  -- The member who made it.
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  -- The member who revoked it; any holder of map.link may, not only its maker.
  revoked_by   uuid,
  UNIQUE (id, org_id),
  -- Across all organisations: the lookup finds one link or none.
  CONSTRAINT wayfinding_link_token_key UNIQUE (token_sha256),
  -- WAYFINDING_LINK_LABEL_MAX_LENGTH.
  CONSTRAINT wayfinding_link_label_length CHECK (char_length(label) BETWEEN 1 AND 120),
  CONSTRAINT wayfinding_link_label_trimmed CHECK (label = btrim(label)),
  -- WayfindingRefSchema (packages/contracts/src/wayfinding-v2.ts).
  CONSTRAINT wayfinding_link_start_ref_shape
    CHECK ((start_ref IS NULL OR start_ref ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') IS TRUE),
  -- WAYFINDING_LINK_TOKEN_PATTERN.
  CONSTRAINT wayfinding_link_token_shape CHECK (token ~ '^[A-Za-z0-9_-]{43}$'),
  CONSTRAINT wayfinding_link_revoke_pair CHECK (
    ((revoked_at IS NULL) = (revoked_by IS NULL)) IS TRUE
  ),
  CONSTRAINT wayfinding_link_revoked_after_creation CHECK (
    (revoked_at IS NULL OR revoked_at >= created_at) IS TRUE
  ),
  CONSTRAINT wayfinding_link_map_fk FOREIGN KEY (map_id, org_id)
    REFERENCES public.wayfinding_map (id, org_id),
  CONSTRAINT wayfinding_link_created_by_fk FOREIGN KEY (created_by, org_id)
    REFERENCES public.membership (id, org_id),
  CONSTRAINT wayfinding_link_revoked_by_fk FOREIGN KEY (revoked_by, org_id)
    REFERENCES public.membership (id, org_id)
);
-- The links of a map, oldest first.
CREATE INDEX wayfinding_link_map_idx ON public.wayfinding_link (map_id, created_at);

-- A revoked link is final: it cannot be brought back, so a leaked address stays dead. And a
-- link keeps its token and its map for life, so the hash the public route finds always means
-- the same map. The API never reaches this: the revocation writes WHERE revoked_at IS NULL.
CREATE FUNCTION public.wayfinding_link_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked link cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'wayfinding_link_guard';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.map_id IS DISTINCT FROM OLD.map_id
     OR NEW.token IS DISTINCT FROM OLD.token THEN
    RAISE EXCEPTION 'a link keeps its token and its map'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'wayfinding_link_guard';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER wayfinding_link_guard BEFORE UPDATE ON public.wayfinding_link
  FOR EACH ROW EXECUTE FUNCTION public.wayfinding_link_guard();

REVOKE ALL ON FUNCTION public.wayfinding_link_guard() FROM PUBLIC;

-- ------------------------------------------------------------ 5. wayfinding_closure

-- Not part of a version: closures come and go faster than versions, and act at once, with no
-- publish. So a closure holds no text of its own, only a reason from a closed list (plan 6.2,
-- threat T28). It is active while cleared_at IS NULL AND starts_at <= now() AND now() <
-- ends_at; time passing writes nothing.
CREATE TABLE public.wayfinding_closure (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL,
  map_id         uuid NOT NULL,
  -- References of the paths and of the connectors that are closed (WayfindingRefSchema).
  path_refs      text[] NOT NULL,
  connector_refs text[] NOT NULL,
  reason         text NOT NULL,
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  -- The member who closed them.
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  cleared_at     timestamptz,
  -- The member who ended it early; any holder of map.write may.
  cleared_by     uuid,
  UNIQUE (id, org_id),
  -- Each list: one dimension, no NULL, every entry a reference. The entries are joined by
  -- commas to be matched, and split again to be counted, so an entry with a comma in it is not
  -- taken for two references. The count also refuses a NULL, which the join skips; the test
  -- for NULL before it says so by name and is not needed for it.
  CONSTRAINT wayfinding_closure_path_refs_shape CHECK (
    cardinality(path_refs) = 0
    OR (
      array_ndims(path_refs) = 1
      AND array_position(path_refs, NULL) IS NULL
      AND array_to_string(path_refs, ',')
        ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(,[A-Za-z0-9][A-Za-z0-9._-]{0,63})*$'
      AND cardinality(string_to_array(array_to_string(path_refs, ','), ',')) = cardinality(path_refs)
    )
  ),
  CONSTRAINT wayfinding_closure_connector_refs_shape CHECK (
    cardinality(connector_refs) = 0
    OR (
      array_ndims(connector_refs) = 1
      AND array_position(connector_refs, NULL) IS NULL
      AND array_to_string(connector_refs, ',')
        ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(,[A-Za-z0-9][A-Za-z0-9._-]{0,63})*$'
      AND cardinality(string_to_array(array_to_string(connector_refs, ','), ',')) = cardinality(connector_refs)
    )
  ),
  -- A closure closes something, and at most WAYFINDING_CLOSURE_MAX_REFS things.
  CONSTRAINT wayfinding_closure_refs_count
    CHECK (cardinality(path_refs) + cardinality(connector_refs) BETWEEN 1 AND 200),
  -- WAYFINDING_CLOSURE_REASONS.
  CONSTRAINT wayfinding_closure_reason_known
    CHECK (reason IN ('works', 'cleaning', 'event', 'hazard', 'lift_out_of_service')),
  CONSTRAINT wayfinding_closure_period_order CHECK (ends_at > starts_at),
  CONSTRAINT wayfinding_closure_clear_pair CHECK (
    ((cleared_at IS NULL) = (cleared_by IS NULL)) IS TRUE
  ),
  CONSTRAINT wayfinding_closure_cleared_after_creation CHECK (
    (cleared_at IS NULL OR cleared_at >= created_at) IS TRUE
  ),
  CONSTRAINT wayfinding_closure_map_fk FOREIGN KEY (map_id, org_id)
    REFERENCES public.wayfinding_map (id, org_id),
  CONSTRAINT wayfinding_closure_created_by_fk FOREIGN KEY (created_by, org_id)
    REFERENCES public.membership (id, org_id),
  CONSTRAINT wayfinding_closure_cleared_by_fk FOREIGN KEY (cleared_by, org_id)
    REFERENCES public.membership (id, org_id)
);
-- The open's read: a map's closures that are not cleared and have not ended. Ended rows stay
-- in the index (time passing writes nothing) and are skipped by the range on ends_at.
CREATE INDEX wayfinding_closure_active_idx ON public.wayfinding_closure (map_id, ends_at)
  WHERE cleared_at IS NULL;

-- A cleared closure is final: clearing cannot be undone or given another member or time.
CREATE FUNCTION public.wayfinding_closure_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.cleared_at IS NOT NULL THEN
    RAISE EXCEPTION 'a cleared closure cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'wayfinding_closure_guard';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER wayfinding_closure_guard BEFORE UPDATE ON public.wayfinding_closure
  FOR EACH ROW EXECUTE FUNCTION public.wayfinding_closure_guard();

REVOKE ALL ON FUNCTION public.wayfinding_closure_guard() FROM PUBLIC;

-- ----------------------------------------------------------- 6. wayfinding_link_day

-- W8 (b): how many times a link was opened on a day, and nothing about who opened it: no
-- address, no identifier, no time within the day. The public route counts in memory and a job
-- adds the counts here once a minute, with ON CONFLICT on the primary key. The organisation
-- leads the key, so a write that names another organisation's link never meets that
-- organisation's row: it is refused by the foreign key whether or not the link was opened that
-- day, and so tells nothing about it.
CREATE TABLE public.wayfinding_link_day (
  link_id uuid NOT NULL,
  day     date NOT NULL,
  org_id  uuid NOT NULL,
  opens   integer NOT NULL,
  PRIMARY KEY (org_id, link_id, day),
  CONSTRAINT wayfinding_link_day_opens_positive CHECK (opens >= 1),
  CONSTRAINT wayfinding_link_day_link_fk FOREIGN KEY (link_id, org_id)
    REFERENCES public.wayfinding_link (id, org_id)
);

-- ------------------------------------------------------------- 7. RLS and grants

ALTER TABLE public.wayfinding_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wayfinding_map FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.wayfinding_map
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.wayfinding_map_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wayfinding_map_version FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.wayfinding_map_version
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.wayfinding_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wayfinding_link FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.wayfinding_link
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.wayfinding_closure ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wayfinding_closure FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.wayfinding_closure
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.wayfinding_link_day ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wayfinding_link_day FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.wayfinding_link_day
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

-- Each grant's statement is in the header.
GRANT SELECT ON public.wayfinding_map TO tinnox_app;
GRANT INSERT (org_id, name, public_title, site_id) ON public.wayfinding_map TO tinnox_app;
GRANT UPDATE (name, public_title, site_id, published_version_id, deleted_at)
  ON public.wayfinding_map TO tinnox_app;

GRANT SELECT ON public.wayfinding_map_version TO tinnox_app;
GRANT INSERT (org_id, map_id, document, checker_version, warning_codes, imported_by)
  ON public.wayfinding_map_version TO tinnox_app;
GRANT UPDATE (public_document, published_by, published_at, publish_confirmation)
  ON public.wayfinding_map_version TO tinnox_app;

GRANT SELECT ON public.wayfinding_link TO tinnox_app;
GRANT INSERT (org_id, map_id, label, start_ref, token, created_by)
  ON public.wayfinding_link TO tinnox_app;
GRANT UPDATE (revoked_at, revoked_by) ON public.wayfinding_link TO tinnox_app;

GRANT SELECT ON public.wayfinding_closure TO tinnox_app;

GRANT SELECT ON public.wayfinding_link_day TO tinnox_app;
GRANT INSERT (link_id, day, org_id, opens) ON public.wayfinding_link_day TO tinnox_app;
GRANT UPDATE (opens) ON public.wayfinding_link_day TO tinnox_app;

-- What sec.wayfinding_link_by_token_hash reads; never the token, a label or a title.
GRANT SELECT (id, org_id, map_id, token_sha256, revoked_at)
  ON public.wayfinding_link TO tinnox_definer;
GRANT SELECT (id, org_id, published_version_id, deleted_at)
  ON public.wayfinding_map TO tinnox_definer;

-- -------------------------------------------------------------------- 8. sec.*

SET LOCAL ROLE tinnox_definer;

-- The organisation, link and map of the link whose token has this hash: a link that is not
-- revoked, of a map that is not deleted and has a published version, in an organisation whose
-- wayfinding is switched on. Unknown, revoked, deleted, unpublished and switched off all
-- return no row. The hash is unique, so one row or none.
CREATE FUNCTION sec.wayfinding_link_by_token_hash(p_token_hash bytea)
  RETURNS TABLE (org_id uuid, link_id uuid, map_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT l.org_id, l.id, l.map_id
  FROM public.wayfinding_link l
  JOIN public.wayfinding_map m ON m.id = l.map_id AND m.org_id = l.org_id
  JOIN public.organization o ON o.id = l.org_id
  WHERE l.token_sha256 = p_token_hash
    AND l.revoked_at IS NULL
    AND m.deleted_at IS NULL
    AND m.published_version_id IS NOT NULL
    AND o.wayfinding_enabled
$$;

REVOKE ALL ON FUNCTION sec.wayfinding_link_by_token_hash(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.wayfinding_link_by_token_hash(bytea) TO tinnox_app;

RESET ROLE;
