-- 0028: which screens use a licence, for parked screens (licences, slice S10;
-- docs/licence-parked-screens-design.md sections 3.6 and 9, items 13 to 16, which Michael
-- approved on 18 December 2026: "Approve all"). Every earlier file is unchanged.
--
--   1. sec.displays_in_use: the ids of the caller's organisation's displays that use a licence
--      now.
--
-- Why. While an active organisation has more screens in use than its licences give, the screens
-- it added last, as many as it is over, are parked: publish and push refuse them (design section
-- 3.1). The API works out which screens those are: the screens in use, in the Screens list's
-- order (display.created_at, then id), after the first as many as the licences give. That needs
-- to know *which* displays use a licence, not how many: sec.screens_in_use (0026) returns only a
-- count. A display whose new player has not collected its credential yet uses a licence through
-- a claimed pairing_session row, which tinnox_app cannot read, so this is a sec.* function too.
-- Without the claims, a parked screen would move into a live screen's slot while that screen's
-- replacement player waits to collect (sec.pairing_claim revokes the old registration at the
-- claim, 0017), and an organisation could push to its parked screens one after another that way
-- (design section 3.6).
--
-- One definition of "in use". The function's body is sec.screens_in_use's (0026) with the
-- display ids returned instead of counted and nothing left out: a display with a registration
-- that is not revoked, or with a claimed session that has not been past its expiry for a minute.
-- sec.screens_in_use is not changed: the pairing claim's proof stays as it is. A test holds the
-- two to the same answer in every state the integration tests build
-- (packages/db/test/sec.integration.test.ts).
--
-- Grants, each with the statement that needs it. tinnox_app:
--   sec.displays_in_use()
--     EXECUTE: the parked screens of publish, push, the push plan and the screen status view,
--       and of a sent emergency message's limits (design sections 3.7 and 3.12).
-- tinnox_definer: no new table grant. The function reads player_registration and
-- pairing_session, which tinnox_definer reads already (0001), as sec.screens_in_use does.
--
-- The new sec.* function (AGENTS.md section 1). It takes nothing from its caller and returns the
-- ids of displays of public.app_org_id() only; it refuses to run without an organisation context.
-- So it is not a read across organisations (the register marks it crossOrg false). It reads
-- player_registration and pairing_session and nothing else, and returns no column of either but
-- the display id, which tinnox_app reads already (display, player_registration).
--
-- Locks: none on any table. No existing table is altered, rewritten or scanned; creating the
-- function locks only its own catalogue rows. An API from before 0028 keeps working: it names
-- none of this. So migrate, then start the new API.

-- -------------------------------------------------------------------- 1. sec.*

SET LOCAL ROLE tinnox_definer;

-- The displays of the caller's organisation that use a licence now (design section 3.6): a
-- display with a live player, or a display that was claimed and whose player has not collected
-- its credential yet, each once. The same definition, and the same minute after a claim's
-- expiry, as sec.screens_in_use (0026), whose header says why the minute.
--
-- One statement reads both tables, so one snapshot sees a completing pairing as the claim or as
-- the registration, never as neither (0026).
--
-- STABLE: it changes nothing and takes no lock, so it also runs in a read-only transaction.
CREATE FUNCTION sec.displays_in_use()
  RETURNS SETOF uuid
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_org uuid := public.app_org_id();
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'displays_in_use requires an organisation context' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT pr.display_id FROM public.player_registration pr
    WHERE pr.org_id = v_org AND pr.revoked_at IS NULL
    UNION
    SELECT ps.display_id FROM public.pairing_session ps
    WHERE ps.org_id = v_org AND ps.status = 'claimed'
      AND ps.expires_at > now() - interval '1 minute';
END $$;

REVOKE ALL ON FUNCTION sec.displays_in_use() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.displays_in_use() TO tinnox_app;

RESET ROLE;
