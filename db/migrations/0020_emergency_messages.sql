-- 0020: emergency messages (CMS-14, DEC-40; docs/portal-v2/stage-c-emergency.md sections 2, 4,
-- 6 and 7; step 2 of its build plan). Every earlier file is unchanged.
--
--   1. emergency_message: one message an Admin or Owner sent: its text, severity, targets'
--      scope, expiry and who cleared it. The row is the record of what was shown.
--   2. emergency_target: the screens a message with scope 'screens' names, fixed at the trigger.
--   3. emergency_delivery: one row the first time a screen's player reports showing a message.
--   4. display_delivery: the message and the heartbeat schema version of the last stored report.
--   5. Row-level security and grants.
--
-- No route reads or writes any of this yet: steps 3 (operator routes) and 4 (heartbeat version
-- 2) do. No sec.* function and no cross-organisation read: the operator's organisation comes
-- from the session and the player's from its credential, as today.
--
-- Grants, each with the statement that needs it. tinnox_app:
--   emergency_message
--     SELECT: the list, the detail and the banner (step 3); the hourly count and the
--       Idempotency-Key lookup of the trigger (step 3); the heartbeat's read of the message for
--       its display, and its check that a reported id targets the display (step 4).
--     INSERT (org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key):
--       the trigger (step 3). Not id, created_at, cleared_at or cleared_by: the database gives
--       the id and stamps the start (section 4: "at the commit of the trigger, on the server
--       clock"), and no message is born cleared.
--     UPDATE (cleared_at, cleared_by): the clear (step 3). Nothing else of a sent message
--       changes, and there is no DELETE.
--   emergency_target
--     SELECT: the heartbeat's "does this message name my display" (step 4) and the detail's
--       screen list (step 3). INSERT: the trigger (step 3). No UPDATE or DELETE: targets are
--       fixed at the trigger.
--   emergency_delivery
--     SELECT: the per-screen status and the counts (step 3). INSERT (emergency_id, display_id,
--       org_id): the heartbeat, the first time a display names a message (step 4);
--       first_reported_at is the database's clock. No UPDATE or DELETE: the row is kept as the
--       record of delivery.
--   display_delivery: nothing new. Its table-wide INSERT and UPDATE (0001) cover the two new
--     columns, which the heartbeat writes with the rest of the report (step 4).
-- tinnox_definer: nothing. tinnox_migrator owns the tables, as every other.
--
-- Times are the database's. created_at is always now(), the start of the trigger's transaction
-- (the runtime role cannot set it), so the trigger writes expires_at as now() plus the chosen
-- minutes in the same statement and the clear writes cleared_at = now() beside its
-- "expires_at > now()": a time from the API's own clock can land a 24 hour message past the
-- window, or a clear past the expiry, and the CHECK then refuses it (a 500). For the same reason
-- the heartbeat bounds the remaining time it reports to 1 ms and 24 hours: its transaction can
-- have started before the message's.
--
-- Held by the application, not here: a message with scope 'all' has no target rows and one with
-- scope 'screens' has 1 to 200 (rules over several rows, written in the trigger's one
-- transaction); the four durations the sender picks from (the CHECK holds the 24 hour maximum
-- only, so a new choice needs no migration); the finer rules of the text (invisible characters,
-- stacked accents; packages/contracts/src/emergency.ts); that a reported id targets the
-- reporting display (section 6); 20 triggers an hour (section 7).
--
-- Locks: SHARE ROW EXCLUSIVE on organization, membership and display from the first CREATE
-- TABLE to commit, for the new foreign keys: writes to those tables wait, reads do not. Then
-- ACCESS EXCLUSIVE on display_delivery until commit (ADD COLUMN, two nullable columns with no
-- default, is a catalogue change; ADD CONSTRAINT): every read and write of it waits, which is
-- the heartbeat, the player's manifest and media routes, publishing, the alert check and the
-- screens list. Validating the two CHECKs and then the foreign key reads display_delivery twice,
-- one row per display, and every row passes (both columns are NULL); nothing is rewritten. On an
-- idle system all of this is milliseconds. If a long transaction holds display_delivery, the
-- file waits for it up to the runner's lock_timeout (30 s) and then fails, and for that time
-- writes to displays and members and everything on display_delivery queue behind it: run it
-- while the API is quiet. An API from before 0020 keeps working: it names none of this (its
-- column lists are explicit), and its heartbeat write leaves the two new columns as they are.
-- So migrate, then start the new API.

-- ------------------------------------------------------------- 1. emergency_message

-- Twins in packages/contracts/src/emergency.ts (EMERGENCY_SEVERITIES, EMERGENCY_SCOPES,
-- EMERGENCY_HEADING_MAX_LENGTH, EMERGENCY_BODY_MAX_LENGTH, EMERGENCY_BODY_MAX_LINE_BREAKS,
-- EMERGENCY_MAX_DURATION_MINUTES) and playlist.ts (IdempotencyKeySchema). The contract counts
-- UTF-16 code units and char_length counts characters, so the database is never the stricter.
CREATE TABLE public.emergency_message (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES public.organization (id),
  severity        text NOT NULL,
  heading         text NOT NULL,
  -- Empty when the message is its heading alone.
  body            text NOT NULL,
  scope           text NOT NULL,
  -- The start: the message is active from here while cleared_at IS NULL AND now() < expires_at.
  -- Expiry writes nothing (section 4).
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- The member who sent it.
  created_by      uuid NOT NULL,
  expires_at      timestamptz NOT NULL,
  cleared_at      timestamptz,
  -- The member who cleared it; any holder of emergency.trigger may, not only the sender.
  cleared_by      uuid,
  -- The trigger's Idempotency-Key header: a double click sends one message.
  idempotency_key text NOT NULL,
  UNIQUE (id, org_id),
  CONSTRAINT emergency_message_idempotency UNIQUE (org_id, idempotency_key),
  CONSTRAINT emergency_message_severity_known
    CHECK (severity IN ('emergency', 'warning', 'notice')),
  CONSTRAINT emergency_message_scope_known CHECK (scope IN ('all', 'screens')),
  CONSTRAINT emergency_message_heading_length CHECK (char_length(heading) BETWEEN 1 AND 60),
  CONSTRAINT emergency_message_heading_one_line CHECK (heading !~ '[\n\r]'),
  CONSTRAINT emergency_message_body_length CHECK (char_length(body) <= 280),
  CONSTRAINT emergency_message_body_line_breaks
    CHECK (char_length(body) - char_length(replace(body, E'\n', '')) <= 2),
  CONSTRAINT emergency_message_idempotency_key_shape
    CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{16,64}$'),
  -- Decision C: expiry is required (NOT NULL) and at most 24 hours after the start. Written as a
  -- difference of two timestamps, which no time zone setting changes.
  CONSTRAINT emergency_message_expiry_window CHECK (
    expires_at - created_at > interval '0' AND expires_at - created_at <= interval '24 hours'
  ),
  -- Written IS TRUE over IS NULL tests, so neither is ever NULL (0008).
  CONSTRAINT emergency_message_clear_pair CHECK (
    ((cleared_at IS NULL) = (cleared_by IS NULL)) IS TRUE
  ),
  -- A message that has run out is expired, not cleared: the clear writes only while
  -- now() < expires_at, and answers 404 afterwards.
  CONSTRAINT emergency_message_clear_before_expiry CHECK (
    (cleared_at IS NULL OR cleared_at < expires_at) IS TRUE
  ),
  CONSTRAINT emergency_message_created_by_fk FOREIGN KEY (created_by, org_id)
    REFERENCES public.membership (id, org_id),
  CONSTRAINT emergency_message_cleared_by_fk FOREIGN KEY (cleared_by, org_id)
    REFERENCES public.membership (id, org_id)
);
-- The heartbeat's read, every 15 seconds for every display: the organisation's messages that are
-- not cleared and not yet expired. Expired rows stay in the index (expiry writes nothing) and
-- are skipped by the range on expires_at.
CREATE INDEX emergency_message_active_idx ON public.emergency_message (org_id, expires_at)
  WHERE cleared_at IS NULL;
-- The trigger's count of the last hour, and the list of recent messages, newest first.
CREATE INDEX emergency_message_org_created_idx
  ON public.emergency_message (org_id, created_at DESC);
-- No index on the two foreign keys into membership: membership rows are never deleted and their
-- keys never change, so nothing searches for the messages that point at one.

-- A cleared message is final (section 4: "never shown again and cannot be reopened"): no write
-- may change it again, so a clear cannot be undone or given another member or time. The API
-- never reaches this: the clear writes WHERE cleared_at IS NULL and answers 404 otherwise. A
-- later migration that updates message rows must leave cleared ones alone, or lift the guard for
-- its backfill and restore it in the same transaction.
CREATE FUNCTION public.emergency_message_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.cleared_at IS NOT NULL THEN
    RAISE EXCEPTION 'a cleared emergency message cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'emergency_message_guard';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER emergency_message_guard BEFORE UPDATE ON public.emergency_message
  FOR EACH ROW EXECUTE FUNCTION public.emergency_message_guard();

-- Trigger functions run as the writing role; nobody needs to call them directly.
REVOKE ALL ON FUNCTION public.emergency_message_guard() FROM PUBLIC;

-- -------------------------------------------------------------- 2. emergency_target

-- Rows only for scope 'screens'. Both keys carry the organisation, so a message can name only a
-- display of its own organisation. Displays are never deleted (0017 keeps the row) and no role
-- but the owner may delete a message, so neither key has a cascade.
CREATE TABLE public.emergency_target (
  emergency_id uuid NOT NULL,
  display_id   uuid NOT NULL,
  org_id       uuid NOT NULL,
  PRIMARY KEY (emergency_id, display_id),
  CONSTRAINT emergency_target_message_fk FOREIGN KEY (emergency_id, org_id)
    REFERENCES public.emergency_message (id, org_id),
  CONSTRAINT emergency_target_display_fk FOREIGN KEY (display_id, org_id)
    REFERENCES public.display (id, org_id)
);
-- No index on display_id alone: the heartbeat starts from the organisation's few active
-- messages and looks each up here by the primary key, and no display row is deleted.

-- ------------------------------------------------------------ 3. emergency_delivery

-- The primary key is "one acknowledgement per screen and message": the heartbeat inserts with
-- ON CONFLICT DO NOTHING, so first_reported_at stays the first time. "Reported showing" is the
-- player software's word, not proof of the panel (section 6).
CREATE TABLE public.emergency_delivery (
  emergency_id      uuid NOT NULL,
  display_id        uuid NOT NULL,
  org_id            uuid NOT NULL,
  first_reported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (emergency_id, display_id),
  CONSTRAINT emergency_delivery_message_fk FOREIGN KEY (emergency_id, org_id)
    REFERENCES public.emergency_message (id, org_id),
  CONSTRAINT emergency_delivery_display_fk FOREIGN KEY (display_id, org_id)
    REFERENCES public.display (id, org_id)
);

-- -------------------------------------------------------------- 4. display_delivery

-- reported_emergency_id: the message the last stored report said the player was drawing; NULL
-- for none, and for an id that does not target the display (section 6: stored as none).
-- reported_schema_version: the heartbeat schema version of the last stored report. NULL until a
-- report is stored by an API that writes it (step 4); every report stored before that was
-- version 1, the only version there was, so step 3 reads NULL with a last_heartbeat_at as
-- "player too old" too. A bound, not the list of versions, so a later heartbeat version needs no
-- migration.
ALTER TABLE public.display_delivery
  ADD COLUMN reported_emergency_id   uuid,
  ADD COLUMN reported_schema_version smallint,
  ADD CONSTRAINT display_delivery_reported_schema_version_range
    CHECK (reported_schema_version >= 1),
  -- A version 1 report cannot name a message. Written IS TRUE, so a missing version with a
  -- message is refused, not passed (0008).
  ADD CONSTRAINT display_delivery_reported_emergency_needs_v2 CHECK (
    (reported_emergency_id IS NULL OR reported_schema_version >= 2) IS TRUE
  ),
  -- With the organisation in the key: a report can name only a message of its own organisation.
  -- Writing it takes FOR KEY SHARE on the message row, which a clear (cleared_at and cleared_by,
  -- no key column) does not wait for.
  ADD CONSTRAINT display_delivery_reported_emergency_fk
    FOREIGN KEY (reported_emergency_id, org_id) REFERENCES public.emergency_message (id, org_id);

-- ------------------------------------------------------------- 5. RLS and grants

ALTER TABLE public.emergency_message ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_message FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.emergency_message
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.emergency_target ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_target FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.emergency_target
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.emergency_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_delivery FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.emergency_delivery
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

-- Each grant's statement is in the header.
GRANT SELECT ON public.emergency_message TO tinnox_app;
GRANT INSERT (org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key)
  ON public.emergency_message TO tinnox_app;
GRANT UPDATE (cleared_at, cleared_by) ON public.emergency_message TO tinnox_app;

GRANT SELECT, INSERT ON public.emergency_target TO tinnox_app;

GRANT SELECT ON public.emergency_delivery TO tinnox_app;
GRANT INSERT (emergency_id, display_id, org_id) ON public.emergency_delivery TO tinnox_app;
