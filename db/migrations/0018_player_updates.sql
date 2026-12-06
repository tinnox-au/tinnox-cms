-- 0018: which release a Linux player runs (CMS-67; U7 and U10 of DEC-39;
-- docs/linux-player-update-design.md section 14). 0001 to 0017 are unchanged.
--
--   1. player_release: a release TINNOX published, by product and sequence. Never changed.
--   2. player_channel: the release a channel offers, and the lowest key set version its displays
--      must hold.
--   3. display_update: the channel a display follows, its pin, and the last update result that
--      raised an alert.
--   4. Row-level security and grants.
--   5. sec.player_update_target.
--
-- Who writes what. Only TINNOX staff choose a release (DEC-39, 5 December 2026): no route writes
-- any of this. player_release and player_channel are TINNOX's own rollout state, the same for
-- every organisation, so they have no organisation column and no policy; forced row-level
-- security then leaves them to tinnox_definer alone, as session and pairing_session are. The
-- staff tool (design 14.1) logs in as tinnox_migrator and writes them under SET LOCAL ROLE
-- tinnox_definer, in the one statement that also writes the audit row. display_update is a
-- tenant table: the staff tool writes it as tinnox_migrator inside the display's organisation.
--
-- The new sec.* function (AGENTS.md section 1). sec.player_update_target reads player_channel
-- and player_release and nothing else. It takes the product, channel and pin that GET
-- /player/update read from the display's own display_update row under row-level security, and
-- returns one row: the release's sequence and manifest hash, and a key set version. It reads no
-- organisation's rows, so it is not a read across organisations; the register marks it crossOrg
-- because its tables have no organisation. A caller that invents its arguments learns which
-- release any channel offers and its key set version, and, with a pin of its choosing, the
-- manifest hash and key set version of every recorded release of a product that has a channel.
-- The public file host shows the same once a release's files are there (U4), so staff record a
-- release only after they are (design 14.2).
--
-- Grants. tinnox_app: SELECT on display_update and UPDATE on its two alert columns (the claim
-- of the alert check), nothing on player_release and player_channel. tinnox_definer: SELECT on
-- both for the function; INSERT on player_release, and INSERT and UPDATE (sequence,
-- keyset_version) on player_channel, for the staff tool only. No sec.* function writes either.
--
-- Locks: SHARE ROW EXCLUSIVE on display until commit, for display_update's foreign key; nothing
-- is rewritten or scanned (the new tables are empty). An API from before 0018 keeps working (it
-- names none of this), so migrate, then start the new API.

-- ------------------------------------------------------------------ 1. player_release

-- Twins in packages/contracts/src/player-update.ts (PLAYER_UPDATE_PRODUCT,
-- PLAYER_UPDATE_MAX_SEQUENCE, the manifest hash of PlayerUpdatePointerSchema).
CREATE TABLE public.player_release (
  product         text NOT NULL,
  sequence        bigint NOT NULL,
  -- SHA-256 of the release's manifest, the second line of its release.json, in hex.
  manifest_sha256 text NOT NULL,
  -- The lowest key set version that lists the key this release is signed with.
  keyset_version  integer NOT NULL,
  PRIMARY KEY (product, sequence),
  CONSTRAINT player_release_product_shape CHECK (product ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  CONSTRAINT player_release_sequence_range CHECK (sequence BETWEEN 1 AND 999999999999999),
  CONSTRAINT player_release_manifest_shape CHECK (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT player_release_keyset_range CHECK (keyset_version >= 1)
);

-- ------------------------------------------------------------------ 2. player_channel

CREATE TABLE public.player_channel (
  product        text NOT NULL,
  name           text NOT NULL,
  -- The release the channel offers. NULL offers none: its displays stay on what they run.
  sequence       bigint,
  -- The lowest key set version every display of the channel must hold, whatever it runs: raised
  -- for a rotation or a revocation that comes with no release (design 3.3).
  keyset_version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (product, name),
  CONSTRAINT player_channel_release_fk FOREIGN KEY (product, sequence)
    REFERENCES public.player_release (product, sequence),
  CONSTRAINT player_channel_product_shape CHECK (product ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  CONSTRAINT player_channel_name_shape CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,30}$'),
  CONSTRAINT player_channel_keyset_range CHECK (keyset_version >= 1)
);

-- ------------------------------------------------------------------ 3. display_update

-- A row exists only for a display TINNOX staff assigned to a channel. A display without one is
-- offered no update (GET /player/update answers 404), so a new display is untouched until staff
-- assign it (UPD-01). Displays are never deleted (0017 keeps the row), so no cascade.
CREATE TABLE public.display_update (
  display_id      uuid PRIMARY KEY,
  org_id          uuid NOT NULL,
  product         text NOT NULL,
  channel         text NOT NULL,
  -- A pin (UPD-05): the display is offered this release whatever its channel offers.
  pinned_sequence bigint,
  -- The last update result the alert check raised an alert for, as the heartbeat's version
  -- string ends: a code and the release's sequence ("f13"). The column accepts f, d, x or e, so
  -- e can be alerted later without a migration; the code raises only f, d and x today.
  alerted_result  text,
  alerted_at      timestamptz,
  CONSTRAINT display_update_display_fk FOREIGN KEY (display_id, org_id)
    REFERENCES public.display (id, org_id),
  CONSTRAINT display_update_channel_fk FOREIGN KEY (product, channel)
    REFERENCES public.player_channel (product, name),
  CONSTRAINT display_update_pin_fk FOREIGN KEY (product, pinned_sequence)
    REFERENCES public.player_release (product, sequence),
  -- Written IS TRUE over IS NULL tests, so neither is ever NULL (0008).
  CONSTRAINT display_update_alerted_shape CHECK (
    (alerted_result IS NULL OR alerted_result ~ '^[fdxe][1-9][0-9]{0,14}$') IS TRUE
  ),
  CONSTRAINT display_update_alerted_pair CHECK (
    ((alerted_result IS NULL) = (alerted_at IS NULL)) IS TRUE
  )
);
-- The alert check reads an organisation's rows every minute.
CREATE INDEX display_update_org_idx ON public.display_update (org_id);
-- No index on the two foreign keys into player_channel and player_release: no row of those is
-- deleted and their keys never change, so nothing searches for the rows that point at one.

-- ------------------------------------------------------------- 4. RLS and grants

-- No policy on the two tables that have no organisation: only tinnox_definer reads them.
ALTER TABLE public.player_release ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_release FORCE ROW LEVEL SECURITY;
ALTER TABLE public.player_channel ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_channel FORCE ROW LEVEL SECURITY;

ALTER TABLE public.display_update ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.display_update FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.display_update
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

-- The pointer route reads the row; the alert check claims an alert in the two alert columns.
GRANT SELECT ON public.display_update TO tinnox_app;
GRANT UPDATE (alerted_result, alerted_at) ON public.display_update TO tinnox_app;

-- SELECT: sec.player_update_target. The rest: the staff tool, under SET LOCAL ROLE
-- tinnox_definer. A release is published once and never changed.
GRANT SELECT, INSERT ON public.player_release TO tinnox_definer;
GRANT SELECT, INSERT ON public.player_channel TO tinnox_definer;
GRANT UPDATE (sequence, keyset_version) ON public.player_channel TO tinnox_definer;

-- -------------------------------------------------------------------- 5. sec.*

SET LOCAL ROLE tinnox_definer;

-- What a display that follows this channel, with this pin, is offered. No row: no such channel.
-- A row with a NULL sequence: nothing is offered (the channel offers no release and there is no
-- pin, or the pin names no release). keyset_version is the higher of the channel's and the
-- offered release's: greatest() passes over a NULL.
CREATE FUNCTION sec.player_update_target(p_product text, p_channel text, p_pinned_sequence bigint)
  RETURNS TABLE (sequence bigint, manifest_sha256 text, keyset_version integer)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT r.sequence, r.manifest_sha256, greatest(c.keyset_version, r.keyset_version)
  FROM public.player_channel c
  LEFT JOIN public.player_release r
    ON r.product = c.product AND r.sequence = coalesce(p_pinned_sequence, c.sequence)
  WHERE c.product = p_product AND c.name = p_channel
$$;

REVOKE ALL ON FUNCTION sec.player_update_target(text, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.player_update_target(text, text, bigint) TO tinnox_app;

RESET ROLE;
