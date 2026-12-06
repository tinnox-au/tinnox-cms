-- 0019: tinnox_definer gives up three grants that nothing uses (CMS-29; adoption plan step 6,
-- SCR-27). Every earlier file is unchanged.
--
--   1. SELECT (invited_by) on member_invite (0013). The definer reads the invite queue only for
--      provision-member, under SET LOCAL ROLE tinnox_definer: pending expires old invites and
--      lists the pending ones (id, org_id, role, name, email, status, created_at, expires_at),
--      and fulfil finds an invite's org_id. Fulfil reads invited_by after enterOrg, as
--      tinnox_migrator, not as the definer. No sec.* function reads member_invite. The other
--      eight column reads and UPDATE (status) stay.
--   2. UPDATE on login_state (0001, table-wide). sec.login_state_put deletes expired rows and
--      inserts one; sec.login_state_take deletes one and returns it. Neither updates nor locks a
--      row (no FOR UPDATE, FOR SHARE or ON CONFLICT). SELECT, INSERT and DELETE stay.
--   3. UPDATE on pairing_claim_failure (0001, table-wide). sec.pairing_claim deletes old
--      failures, counts an operator's recent ones and inserts one; it locks no failure row (it
--      serialises on an advisory lock). SELECT, INSERT and DELETE stay.
--
-- Both table-wide UPDATE grants are the only UPDATE the definer holds on those tables: there is
-- no column-level UPDATE on them to leave behind, and a table-level REVOKE also clears any
-- column-level one. Revoking a privilege the role does not hold is not an error in PostgreSQL,
-- so a database where one was already removed by hand applies this file all the same.
--
-- Locks: none on the tables' rows. REVOKE rewrites the ACL of pg_class (login_state,
-- pairing_claim_failure) and of pg_attribute (member_invite.invited_by); nothing is scanned or
-- rewritten. No definer statement needs any of the three, so nothing in flight fails on it. Safe
-- while the API runs.

REVOKE SELECT (invited_by) ON public.member_invite FROM tinnox_definer;
REVOKE UPDATE ON public.login_state FROM tinnox_definer;
REVOKE UPDATE ON public.pairing_claim_failure FROM tinnox_definer;
