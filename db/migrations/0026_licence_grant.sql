-- 0026: staff-approved licences (CMS-20, CMS-105; docs/licence-phase-1-build-spec.md sections
-- 3.5, 4.1 and 6.2, and items 1 to 5 of its section 10, which Michael approved on 16 December
-- 2026). Every earlier file is unchanged.
--
--   1. licence_grant: one row is one licence TINNOX staff gave an organisation: its number, plan
--      and screens, the period it counts in, and why, against which request and by whom it was
--      written.
--   2. Row-level security and the grant.
--   3. sec.screens_in_use: how many of the caller's organisation's screens use a licence now.
--
-- Nothing reads or writes any of this yet: the staff commands, the session's licence summary and
-- the screen limit at the pairing claim are later slices of the same phase (spec section 11).
--
-- Who writes. Only TINNOX's offline staff tool, as tinnox_migrator inside the organisation and
-- under row-level security, as it writes display_update (0018): it inserts a licence and later
-- sets its end (spec section 5). A licence is never deleted: it is ended, or voided by setting
-- its end to its start. No route writes a licence, and the runtime role cannot: privileges alone
-- keep the writers apart, so there is no guard trigger.
--
-- The state is not stored. Whether an organisation is in try-out, active or locked, and how many
-- screens it may connect, is worked out from these rows and the API's clock each time it is
-- needed (licenceStateOf, packages/domain/src/licence.ts). Time passing writes nothing, so no
-- CHECK here reads a clock.
--
-- Grants, each with the statement that needs it. tinnox_app:
--   licence_grant
--     SELECT (id, org_id, licence_number, plan, screens, starts_at, ends_at, created_at): the
--       read of the organisation's licences that the session summary and every licence decision
--       start from (spec 6.1 to 6.4). Not reason, request_ref or created_by: the customer never
--       sees them (spec 6.4), so the API has no statement that needs them, and a hijacked API
--       process then cannot read them for any organisation (spec 3.6).
--     No INSERT, UPDATE or DELETE: a fault in the API cannot hand out, lengthen or remove a
--       licence (spec 3.5, item 3).
--   sec.screens_in_use(uuid)
--     EXECUTE: the count behind the screen limit of the pairing claim and behind "in use" in
--       the session summary (spec 6.2 and 6.4).
-- tinnox_definer: nothing on licence_grant, and no new table grant. sec.screens_in_use reads
-- player_registration and pairing_session, which tinnox_definer reads already (0001).
-- tinnox_migrator owns the table, as every other.
--
-- The new sec.* function (AGENTS.md section 1). sec.screens_in_use takes one display id to leave
-- out, or NULL, and returns one integer. It refuses to run without an organisation context and
-- takes no organisation from its caller: it counts displays of public.app_org_id() only, so it
-- is not a read across organisations (the register marks it crossOrg false). It reads
-- player_registration and pairing_session and nothing else. It is a sec.* function because a
-- claim whose player has not collected its credential is a pairing_session row, which
-- tinnox_app cannot read. Without that half any number of claims would pass on the last licence
-- while the players are held off the network: sec.pairing_claim keeps a claimed session alive
-- for at least two minutes (0017) and sec.pairing_complete checks no limit (0013). Neither is
-- changed here.
--
-- Held by the application, not here: that only the end of a licence ever changes (the staff
-- tool's one conditional UPDATE; tinnox_app has no UPDATE); the finer shapes of request_ref and
-- created_by (scripts/lib/provision.ts; the CHECKs hold their lengths only); the sum of screens
-- over the licences that count now, and its comparison with the screens in use (a rule over
-- several rows and a clock).
--
-- Locks: SHARE ROW EXCLUSIVE on organization from CREATE TABLE to commit, for the new foreign
-- key: writes to organization wait, reads do not. Only the staff tools write organization
-- (tinnox_app holds SELECT alone), so no request waits. No existing table is altered, rewritten
-- or scanned: licence_grant is new and empty, and creating the function locks only its own
-- catalogue rows. On an idle system all of this is milliseconds. An API from before 0026 keeps
-- working: it names none of this. So migrate, then start the new API.

-- ----------------------------------------------------------------- 1. licence_grant

-- Twins in packages/contracts/src/licence.ts (LICENCE_NUMBER_PATTERN, LICENCE_PLANS,
-- LICENCE_REASONS, LICENCE_SCREENS_MAX, LICENCE_TERM_MAX_DAYS). The lengths of request_ref and
-- created_by are those of --request-ref and --executed-by in scripts/lib/provision.ts
-- (REFERENCE, STAFF_ID), whose character classes are ASCII, so a character there is a character
-- here.
CREATE TABLE public.licence_grant (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES public.organization (id),
  -- The public reference, for example TNX-7K3M-9QWZ (spec 4.3): unique across all
  -- organisations, drawn at random by the staff tool, and not a secret. Nothing accepts it as
  -- proof of anything.
  licence_number text NOT NULL,
  -- A label in phase 1: no limit differs by plan yet.
  plan           text NOT NULL,
  -- How many screen licences this row gives. Several rows add up; more screens is a new row.
  screens        integer NOT NULL,
  -- The row counts in the half-open period [starts_at, ends_at). A row whose end is its start is
  -- void: it never counted, which is how staff undo a mistake (spec 4.2).
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  reason         text NOT NULL,
  -- The staff reference of the organisation's request (a quote, order or ticket number), never a
  -- customer's name. Unique in the organisation, so a repeated grant is refused.
  request_ref    text NOT NULL,
  -- The staff member who ran the command: a work handle, typed and not proven.
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  CONSTRAINT licence_grant_number_key UNIQUE (licence_number),
  CONSTRAINT licence_grant_org_request_ref_key UNIQUE (org_id, request_ref),
  -- TNX- and two groups of four Crockford Base32 characters: digits and capital letters
  -- without I, L, O and U.
  CONSTRAINT licence_grant_number_shape
    CHECK (licence_number ~ '^TNX-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
  CONSTRAINT licence_grant_plan_known CHECK (plan IN ('essential', 'professional', 'custom')),
  CONSTRAINT licence_grant_reason_known
    CHECK (reason IN ('contract', 'pilot', 'demo', 'hardware_included', 'staff_exception')),
  CONSTRAINT licence_grant_screens_range CHECK (screens BETWEEN 1 AND 10000),
  -- Equal is allowed: a void licence.
  CONSTRAINT licence_grant_period_order CHECK (ends_at >= starts_at),
  -- At most ten years, with a little room. Written as a difference of two timestamps, which no
  -- time zone setting changes: 3660 days of 24 hours.
  CONSTRAINT licence_grant_term_max CHECK (ends_at - starts_at <= interval '3660 days'),
  CONSTRAINT licence_grant_request_ref_length CHECK (char_length(request_ref) BETWEEN 1 AND 64),
  CONSTRAINT licence_grant_created_by_length CHECK (char_length(created_by) BETWEEN 2 AND 40)
);
-- The read of an organisation's licences, and of those that have not ended yet.
CREATE INDEX licence_grant_org_ends_idx ON public.licence_grant (org_id, ends_at);

-- ------------------------------------------------------------- 2. RLS and the grant

ALTER TABLE public.licence_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.licence_grant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.licence_grant
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

-- The grant's statement is in the header. No other right on the table goes to anyone.
GRANT SELECT (id, org_id, licence_number, plan, screens, starts_at, ends_at, created_at)
  ON public.licence_grant TO tinnox_app;

-- -------------------------------------------------------------------- 3. sec.*

SET LOCAL ROLE tinnox_definer;

-- How many displays of the caller's organisation use a licence now (spec 6.2): a display with a
-- live player, or a display that was claimed and whose player has not collected its credential
-- yet, each counted once. p_except_display is left out of the count, so the claim of a display
-- that already holds a licence (a replacement player) is not counted against itself; NULL
-- leaves nothing out. An id of another organisation, or one never issued, leaves out nothing
-- either: neither is among the displays counted.
--
-- One statement reads both tables. A pairing that completes turns its claimed session into a
-- registration in one transaction, so one snapshot that starts after that transaction committed
-- sees it as the one or as the other. STABLE already runs every statement of the body on the
-- caller's snapshot; one statement keeps that true even if the volatility ever changes.
--
-- A claim is still counted for one minute after its expiry. sec.pairing_complete judges
-- expires_at by now(), the start of its own transaction, so a collection that began before the
-- expiry may commit after it. A count in between sees neither half: the session is past its
-- expiry and the registration has not committed. The collection is one short transaction in
-- the player's pairing poll (apps/api/src/routes/player.ts: sec.pairing_complete, the
-- display's row, its audit row), normally milliseconds, in which tinnox_app cuts off a
-- statement at 15 s and an idle pause at 30 s; the minute is far longer than it runs. Only an
-- API process that stalls for over a minute inside that transaction could still pass a count,
-- which is the API-process limit of spec 3.6. A claim that lapsed uncollected holds its licence
-- one minute longer: a claim refused, never a screen too many.
--
-- STABLE: it changes nothing and takes no lock, so it also runs in a read-only transaction.
CREATE FUNCTION sec.screens_in_use(p_except_display uuid)
  RETURNS integer
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_org uuid := public.app_org_id();
  v_in_use integer;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'screens_in_use requires an organisation context' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(*)::integer INTO v_in_use
  FROM (
    SELECT pr.display_id FROM public.player_registration pr
    WHERE pr.org_id = v_org AND pr.revoked_at IS NULL
    UNION
    SELECT ps.display_id FROM public.pairing_session ps
    WHERE ps.org_id = v_org AND ps.status = 'claimed'
      AND ps.expires_at > now() - interval '1 minute'
  ) AS used
  WHERE used.display_id IS DISTINCT FROM p_except_display;
  RETURN v_in_use;
END $$;

REVOKE ALL ON FUNCTION sec.screens_in_use(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.screens_in_use(uuid) TO tinnox_app;

RESET ROLE;
