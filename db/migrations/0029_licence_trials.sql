-- 0029: licence trials (licence trials, slice T2; docs/licence-trials-design.md sections 3.1 to
-- 3.5, 4.1 and 5, which Michael approved on 18 December 2026: "Approve (b) and all"). Every earlier file
-- is unchanged.
--
--   1. licence_grant: the closed list of reasons gains 'trial'; a trial gives at most 5 screens
--      and lasts at most 32 days; an organisation has at most one trial that is not void.
--   2. The grant: tinnox_app reads a licence's reason.
--
-- Why. A trial of 7 or 30 days is a licence row with the reason 'trial' (design section 3.1): it
-- says what a licence says, so the screen limit at the pairing claim, the read-only gate, the
-- session summary, the licence number, the audit rows and the rule that only the staff tool
-- writes a licence (0026) all hold for it unchanged. What makes a trial different is held here,
-- whoever writes the row (design section 5, item 2):
--   - at most 5 screens (section 3.2): it caps what a free trial can cost. A larger evaluation is
--     a licence with the reason 'pilot';
--   - at most 32 days of 24 hours (section 3.3): the staff tool gives 7 or 30 days, to the end
--     of the last day in Sydney; 32 days leave room for the rest of the first day and a clock
--     change;
--   - one per organisation that is not void (section 3.5). An ended trial still holds the
--     organisation's one place: a second trial is refused for good, not until the first ends. A
--     void trial (its end is its start, 0026) never counted and holds none.
-- Held by the staff tool, not here (design section 4.5; later slices): that a trial is exactly 7
-- or 30 days and starts when it is granted, that it is granted only to an organisation in
-- try-out, and that a licence which has started is not voided. No CHECK here reads a clock, as
-- in 0026.
--
-- No existing row changes. Every licence written before this file has one of the five earlier
-- reasons, which the new list keeps, and the two new checks and the index judge trials only.
--
-- Grants, each with the statement that needs it. tinnox_app:
--   licence_grant
--     SELECT (reason): the API's read of the organisation's licences (apps/api/src/licence.ts,
--       slice T4), so it can tell a trial from a licence for the session's summary and the
--       trial's own messages. 0026 kept the reason from tinnox_app so that a hijacked API
--       process could not read it for any organisation. That process already reads every
--       licence's reason in the detail of audit_event's org.licence_grant rows, so the column
--       gives it nothing it could not read before (design section 5). The reason still reaches
--       no customer as a reason: the session carries only whether a licence is a trial.
--     Still not request_ref or created_by, and still no INSERT, UPDATE or DELETE: the API cannot
--       write, lengthen or end a trial (design section 5, item 4).
-- tinnox_definer: nothing, as before. No sec.* function is added or changed.
--
-- Locks: ACCESS EXCLUSIVE on licence_grant from the ALTER TABLE to commit, while its reason
-- check is replaced and two checks are added (each validated against the table's rows: a
-- handful per organisation), then SHARE while the unique index is built over the same rows.
-- Only the staff tool writes licence_grant; the API's reads of it wait milliseconds. No row is
-- rewritten. An API from before 0029 keeps working: it does not name the reason, no row it
-- reads changes, and nothing it could do is taken away. So migrate, then start the new API.

-- ------------------------------------------------------------- 1. licence_grant

-- Twins in packages/contracts/src/licence.ts (LICENCE_REASONS, LICENCE_TRIAL_SCREENS_MAX).
ALTER TABLE public.licence_grant
  DROP CONSTRAINT licence_grant_reason_known,
  ADD CONSTRAINT licence_grant_reason_known
    CHECK (reason IN ('contract', 'pilot', 'demo', 'hardware_included', 'staff_exception', 'trial')),
  -- A trial gives 1 to 5 screens.
  ADD CONSTRAINT licence_grant_trial_screens CHECK (reason <> 'trial' OR screens <= 5),
  -- At most 30 days after the day it starts, to the end of that day: 31 days, plus an hour when
  -- Sydney's clocks change, with room. A difference of two instants, as licence_grant_term_max.
  ADD CONSTRAINT licence_grant_trial_term
    CHECK (reason <> 'trial' OR ends_at - starts_at <= interval '32 days');

-- One trial per organisation that is not void. A void trial (ends_at = starts_at) never counted.
-- No clock in the predicate: it is immutable.
CREATE UNIQUE INDEX licence_grant_one_trial
  ON public.licence_grant (org_id) WHERE reason = 'trial' AND ends_at > starts_at;

-- ----------------------------------------------------------------- 2. The grant

-- The grant's statement is in the header.
GRANT SELECT (reason) ON public.licence_grant TO tinnox_app;
