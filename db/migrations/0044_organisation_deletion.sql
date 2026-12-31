-- 0044: the record of a customer's deletion on its organisation row, and the two exceptions the
-- deletion tool needs (docs/customer-deletion-design.md, section 5): publications of a started
-- organisation may be deleted in their step, and the start may remove its last active Owner.
--
-- Locks: organization, ACCESS EXCLUSIVE to commit: nullable columns, no rewrite; the CHECKs scan one row per customer.
-- Locks: publication, SHARE ROW EXCLUSIVE to commit, to replace a row trigger: publishing waits, reads do not; no scan, no rewrite.
-- Locks: publication_asset, SHARE ROW EXCLUSIVE to commit, for the same reason; no scan, no rewrite.
-- Locks: publication_map_asset, SHARE ROW EXCLUSIVE to commit, for the same reason; no scan, no rewrite.
-- membership: no table lock; only the body of membership_guard is replaced.

-- ------------------------------------------------------------ 1. the record

ALTER TABLE public.organization
  ADD COLUMN deletion_notice_ref     text,
  ADD COLUMN deletion_notice_at      timestamptz,
  -- The start of the lock, or of the try-out clock, that the notice covered.
  ADD COLUMN deletion_notice_lock_at timestamptz,
  ADD COLUMN deletion_ref            text,
  ADD COLUMN deletion_basis          text,
  ADD COLUMN deletion_started_at     timestamptz,
  ADD COLUMN deletion_files_at       timestamptz,
  ADD COLUMN deletion_done_at        timestamptz,
  ADD CONSTRAINT organization_deletion_notice_ref_format CHECK (deletion_notice_ref ~ '^DEL-[0-9]{1,9}$'),
  ADD CONSTRAINT organization_deletion_ref_format CHECK (deletion_ref ~ '^DEL-[0-9]{1,9}$'),
  ADD CONSTRAINT organization_deletion_basis_known
    CHECK (deletion_basis IN ('notice', 'written_request', 'restore')),
  -- num_nonnulls and IS NULL are never NULL, so no half-filled row passes (0008).
  ADD CONSTRAINT organization_deletion_notice CHECK (
    num_nonnulls(deletion_notice_ref, deletion_notice_at, deletion_notice_lock_at) IN (0, 3)
    AND (deletion_notice_at IS NULL OR deletion_notice_lock_at <= deletion_notice_at)),
  ADD CONSTRAINT organization_deletion_start CHECK (
    num_nonnulls(deletion_ref, deletion_basis, deletion_started_at) IN (0, 3)),
  -- A start on the notice route names the case of the recorded notice.
  ADD CONSTRAINT organization_deletion_notice_route CHECK (
    deletion_basis IS DISTINCT FROM 'notice'
    OR (deletion_notice_ref IS NOT DISTINCT FROM deletion_ref AND deletion_notice_ref IS NOT NULL
        AND deletion_notice_at <= deletion_started_at)),
  ADD CONSTRAINT organization_deletion_order CHECK (
    (deletion_files_at IS NULL
     OR (deletion_started_at IS NOT NULL AND deletion_files_at >= deletion_started_at))
    AND (deletion_done_at IS NULL
     OR (deletion_files_at IS NOT NULL AND deletion_done_at >= deletion_files_at))),
  ADD CONSTRAINT organization_deletion_closed CHECK (
    deletion_started_at IS NULL OR (NOT wayfinding_enabled AND NOT web_pages_enabled));

-- ------------------------------------------------- 2. the record only goes forward

CREATE FUNCTION public.organization_deletion_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  allowed public.organization;
BEGIN
  IF OLD.deletion_done_at IS NOT NULL THEN
    RAISE EXCEPTION 'a deleted organisation cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'organization_deletion_guard';
  END IF;

  IF OLD.deletion_started_at IS NOT NULL THEN
    -- The one row this update may leave: the old one with its next step, and nothing else. A
    -- column added to this table later is closed here too.
    allowed := OLD;
    IF OLD.deletion_files_at IS NULL THEN
      allowed.deletion_files_at := NEW.deletion_files_at;
    ELSIF NEW.deletion_done_at IS NOT NULL THEN
      allowed.deletion_done_at := NEW.deletion_done_at;
      IF NEW.name = 'Deleted organisation' THEN
        allowed.name := NEW.name;
      END IF;
    END IF;
    IF NEW IS DISTINCT FROM allowed THEN
      RAISE EXCEPTION 'a started deletion only goes forward, one step at a time'
        USING ERRCODE = 'restrict_violation', CONSTRAINT = 'organization_deletion_guard';
    END IF;
    RETURN NEW;
  END IF;

  -- Not started. A start is one step, and it leaves a recorded notice as it is.
  IF NEW.deletion_started_at IS NOT NULL
     AND (num_nonnulls(NEW.deletion_files_at, NEW.deletion_done_at) > 0
          OR (NEW.deletion_notice_ref, NEW.deletion_notice_at, NEW.deletion_notice_lock_at)
             IS DISTINCT FROM
             (OLD.deletion_notice_ref, OLD.deletion_notice_at, OLD.deletion_notice_lock_at)) THEN
    RAISE EXCEPTION 'a deletion starts with the notice as recorded and no later step'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'organization_deletion_guard';
  END IF;

  -- A recorded notice is withdrawn (all three cleared) or left alone, never rewritten.
  IF OLD.deletion_notice_ref IS NOT NULL AND NEW.deletion_notice_ref IS NOT NULL
     AND (NEW.deletion_notice_ref, NEW.deletion_notice_at, NEW.deletion_notice_lock_at)
         IS DISTINCT FROM
         (OLD.deletion_notice_ref, OLD.deletion_notice_at, OLD.deletion_notice_lock_at) THEN
    RAISE EXCEPTION 'a recorded deletion notice is withdrawn, not changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'organization_deletion_guard';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.organization_deletion_guard() FROM PUBLIC;

CREATE TRIGGER organization_deletion_guard BEFORE UPDATE ON public.organization
  FOR EACH ROW EXECUTE FUNCTION public.organization_deletion_guard();

-- --------------------------------------------- 3. is this row's organisation at this step

-- True only for the login tinnox_migrator, in a transaction of that organisation which names its
-- case and its step (SET LOCAL). The settings prove nothing by themselves: the row must agree.
CREATE FUNCTION public.org_deletion_at(p_org uuid, p_step text) RETURNS boolean
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT session_user = 'tinnox_migrator' AND current_user = 'tinnox_migrator'
    AND p_step IN ('start', 'publications')
    AND public.app_org_id() IS NOT DISTINCT FROM p_org
    AND current_setting('tinnox.deletion_step', true) IS NOT DISTINCT FROM p_step
    AND EXISTS (
      SELECT 1 FROM public.organization o
      WHERE o.id = p_org
        AND o.deletion_done_at IS NULL
        AND o.deletion_ref = current_setting('tinnox.deletion_ref', true)
        AND CASE p_step
              WHEN 'start' THEN o.deletion_files_at IS NULL
                AND o.deletion_started_at = transaction_timestamp()
              ELSE o.deletion_files_at IS NOT NULL
            END)
$$;
REVOKE ALL ON FUNCTION public.org_deletion_at(uuid, text) FROM PUBLIC;

-- ------------------------------------------------------------- 4. publications

CREATE FUNCTION public.publication_reject_change() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  -- Two IFs: tinnox_app may not execute org_deletion_at, and gets the refusal below.
  IF TG_OP = 'DELETE' AND session_user = 'tinnox_migrator' THEN
    IF public.org_deletion_at(OLD.org_id, 'publications') THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% on table % is not allowed: rows are immutable', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;
REVOKE ALL ON FUNCTION public.publication_reject_change() FROM PUBLIC;

-- The names stay, and so do reject_change and the three TRUNCATE triggers.
CREATE OR REPLACE TRIGGER publication_immutable BEFORE UPDATE OR DELETE ON public.publication
  FOR EACH ROW EXECUTE FUNCTION public.publication_reject_change();
CREATE OR REPLACE TRIGGER publication_asset_immutable BEFORE UPDATE OR DELETE ON public.publication_asset
  FOR EACH ROW EXECUTE FUNCTION public.publication_reject_change();
CREATE OR REPLACE TRIGGER publication_map_asset_immutable BEFORE UPDATE OR DELETE ON public.publication_map_asset
  FOR EACH ROW EXECUTE FUNCTION public.publication_reject_change();

-- ------------------------------------------------------------- 5. the last Owner

-- As in 0013, with one exception inside 'IF others = 0'.
CREATE OR REPLACE FUNCTION public.membership_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  others integer;
BEGIN
  -- Fails closed outside the row's organisation, for every role and whether or not
  -- row-level security applies (a script without app.org_id, a superuser, FORCE lifted).
  IF public.app_org_id() IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'a membership is changed only inside its own organisation'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- A removal is final: removed_at and removed_by are set once and never changed or cleared,
  -- and a removed member's role stays as it was. Only TINNOX's provisioning scripts, logged in
  -- as tinnox_migrator, reactivate a removed member (see the file header).
  IF TG_OP = 'UPDATE' AND OLD.removed_at IS NOT NULL AND session_user <> 'tinnox_migrator'
     AND (NEW.removed_at IS DISTINCT FROM OLD.removed_at
          OR NEW.removed_by IS DISTINCT FROM OLD.removed_by
          OR NEW.role IS DISTINCT FROM OLD.role) THEN
    RAISE EXCEPTION 'a removed member cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'membership_removed_final';
  END IF;

  -- An organisation always keeps an active Owner. One check at a time per organisation (the
  -- lock the API and the scripts also take first); at READ COMMITTED each count takes a fresh
  -- snapshot, so the second of two concurrent demotions sees the first one's commit. Under
  -- REPEATABLE READ both would count the other as active, so any other level is refused.
  -- Rows changed earlier by the same statement are visible here, so a multi-row demotion
  -- fails on its last owner.
  IF OLD.role = 'owner' AND OLD.removed_at IS NULL
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.removed_at IS NOT NULL) THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'membership changes run at READ COMMITTED'
        USING ERRCODE = 'invalid_transaction_state';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('tinnox.membership:' || OLD.org_id::text, 0));
    SELECT count(*) INTO others
    FROM public.membership m
    WHERE m.org_id = OLD.org_id AND m.id <> OLD.id AND m.role = 'owner' AND m.removed_at IS NULL;
    IF others = 0 THEN
      -- The start of a deletion removes every active member, the last Owner too. Nested IFs:
      -- tinnox_app may not execute org_deletion_at, and gets the refusal below.
      IF TG_OP = 'UPDATE' AND session_user = 'tinnox_migrator' THEN
        IF NEW.role = OLD.role AND NEW.removed_at = transaction_timestamp()
           AND public.org_deletion_at(OLD.org_id, 'start') THEN
          RETURN NEW;
        END IF;
      END IF;
      RAISE EXCEPTION 'an organisation keeps at least one active owner'
        USING ERRCODE = 'restrict_violation', CONSTRAINT = 'membership_last_owner';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
