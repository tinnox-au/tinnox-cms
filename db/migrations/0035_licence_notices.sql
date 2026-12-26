-- 0035: licence notices and licence contacts (licences, the e-mail phase, slice E2;
-- docs/licence-email-phase-design.md sections 3, 5 and 9, items 19 to 23, which Michael approved
-- on 18 December 2026: "Approve all"). Every earlier file is unchanged.
--
--   1. licence_contact: the work addresses, at most five, that TINNOX staff record for an
--      organisation's licence matters, each confirmed by its owner from a link before it receives
--      a notice.
--   2. licence_notice: one row per notice the notice job has tried: its first and last attempt and
--      their number, when our mail provider took it, and, for a parked screen, when the job saw it
--      no longer parked.
--   3. Row-level security and the grants.
--   4. sec.licence_contact_by_token_hash: the contact a confirmation link names.
--
-- What uses it, each use built in this phase (design section 13): the staff tool and the
-- confirmation route, for contacts; the notice job, for both tables; the hold and the screens'
-- status view, for notices; and the session, for its hold day and the Licence page's contacts and
-- notices sent.
--
-- Why the notice rows are guarded. A screen is held only when 30 full days have passed since its
-- organisation's 'ended' notice, or its own 'parked' notice, was handed over for a confirmed
-- contact (design section 6.1). The day of the hold is read from licence_notice (sent_at, and
-- closed_at for a parked screen), so those facts must stand still once written, whoever writes:
-- a fault in the API must not be able to move a hold earlier by rewriting them. Privileges keep
-- tinnox_app's updates to five columns, and licence_notice_guard holds the rest for every role,
-- the table's owner included (design section 5.1):
--   - kind, display_id, about, org_id and first_attempt_at never change;
--   - attempts only grows;
--   - last_attempt_at only moves forward;
--   - sent_at, recipients and closed_at are set once.
-- The order of the times is three CHECKs, so it holds for an inserted row too: last_attempt_at
-- and sent_at are never before first_attempt_at, and closed_at is never before sent_at or
-- first_attempt_at. So a send or a close written later cannot be dated before the row's own
-- first attempt. The table holds no address and no text.
--
-- A notice's times are trusted as every licence time is: the job writes the time of each attempt,
-- send and close from the API host's clock (design section 4.1), and nothing here bounds them by
-- the database's clock. So a fault that marks an unsent 'ended' or 'parked' notice as sent long
-- enough ago that its hold day has come holds its screens from the next poll, if the rest of the
-- hold's rule is met (design section 6.1). A send is never before the first attempt, but a fault
-- can also insert a notice whose first attempt is in the past. The guard holds what is written; the
-- job's tests (slice E5) hold what it writes.
--
-- Why a contact's confirmation is guarded. A notice goes only to a confirmed contact (design
-- section 3.2). A forged confirmation would send notices to someone who did not agree to them;
-- the hold itself reads only licence_notice (design section 6.1). licence_contact_guard holds,
-- for every role, the table's owner included:
--   - id, org_id and the address never change, so a new address is a new, unconfirmed row;
--   - confirmed_at is set once, and only while an unexpired link is out: the row has a link's
--     hash, and the confirmation's own time is before that link's expiry;
--   - a link (confirm_token_hash and confirm_expires_at) changes in two ways only: as a new
--     link, with a new hash and confirm_links one higher in the same statement, or to no link
--     in the statement that confirms the contact, with confirm_links as it was. So a stored
--     link never changes: its expiry is not moved, and the hash the row has is not a new link;
--   - confirm_links changes only with a new link, by one. So every stored link is counted.
-- The guard compares the old row with the new one and never reads the database's clock. It
-- does not judge an insert: the staff tool adds a contact unconfirmed, with no link (slice E3).
-- A confirmation is still trusted as every licence time is: the API's role writes both the link
-- and the confirmation, so the database cannot show that a person opened a link.
--
-- Who writes. licence_contact rows are added and removed only by TINNOX's offline staff tool, as
-- tinnox_migrator inside the organisation and under row-level security, as it writes
-- licence_grant (0026); the API writes a contact's confirmation columns and nothing else of it.
-- licence_notice rows are written only by the notice job, as tinnox_app; they are never deleted
-- by it.
--
-- Grants, each with the statement that needs it (design section 9.1). tinnox_app:
--   licence_notice
--     SELECT: the job, for what it has already tried; the manifest and heartbeat routes and the
--       screens' status view, for the notice a hold rests on; and the session, for its hold day and
--       the notices sent (design sections 5.2 and 6.4 to 6.6).
--     INSERT (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts):
--       the job's claim of a due notice, before it sends (design section 5.2, step 2). Those
--       seven columns and no others: a claim is never sent or closed, so the API cannot insert
--       sent_at, recipients or closed_at, and a notice is marked sent only by the later UPDATE.
--     UPDATE (last_attempt_at, attempts): a further attempt at an unsent notice.
--     UPDATE (sent_at, recipients): the job's record that the provider took the message.
--     UPDATE (closed_at): the job's close of a parked screen's row.
--     No DELETE, no INSERT or UPDATE of any other column.
--   licence_contact
--     SELECT: the job, for whom to send to and which links are out; the confirmation route, to
--       match its link; and the session, for the Licence page's list for Owners and Admins (design
--       sections 3.1, 3.2, 5.2 and 6.6).
--     UPDATE (confirmed_at, confirm_token_hash, confirm_expires_at, confirm_links): the job
--       storing a new link's hash and expiry with confirm_links + 1, in one statement, and the
--       confirmation route's one conditional statement (design section 3.2).
--     No INSERT or DELETE, and no UPDATE of the address: only the staff tool adds or removes a
--       contact.
--   sec.licence_contact_by_token_hash(bytea)
--     EXECUTE: the confirmation route, which has no session.
-- tinnox_definer:
--   licence_contact
--     SELECT (id, org_id, confirm_token_hash, confirm_expires_at): what
--       sec.licence_contact_by_token_hash reads. Never the address.
--
-- The new sec.* function (AGENTS.md section 1). sec.licence_contact_by_token_hash is a read
-- across organisations, justified as sec.alert_recipient_by_token_hash is (0014): a confirmation
-- link is opened by someone with no session, so the organisation is unknown until the token is
-- found. It takes the SHA-256 of the token and returns the organisation and contact id of an
-- unconfirmed contact whose link has not expired, and nothing else. Unknown, used and expired
-- tokens all return no row.
--
-- Held by the application, not here: that an organisation has at most five contacts, and at
-- least one when a licence is created, unless the last was removed on request (the staff tool
-- counts them, design section 3.1); that a link lasts 14 days and a new one is issued only
-- when the last has expired (the job's clock); that a link is mailed to its contact, which is
-- API code after the commit; when a notice is due and that an unsent one is tried at most once
-- a day (a rule over several rows and a clock). No CHECK or guard here reads a clock.
--
-- Locks: SHARE ROW EXCLUSIVE on organization and display from the two CREATE TABLEs to commit, for
-- the new foreign keys: writes to either wait, reads do not. Writes to display (a screen added,
-- edited or deleted, or a playlist published to one) wait for the migration's few milliseconds;
-- only the staff tools write organization. No existing table is altered, rewritten or scanned: both
-- tables are new and empty, and creating the functions locks only their own catalogue rows. An API
-- from before 0035 keeps working: it names none of this. So migrate, then start the new API.

-- ---------------------------------------------------------------- 1. licence_contact

-- An address receives no notice until its owner confirms it from a link (design section 3.2).
-- The staff tool lower-cases it. A contact starts unconfirmed with no link; the notice job then
-- stores the hash and expiry of each link it sends, and the confirmation sets confirmed_at and
-- clears the link. On a row, once inserted, at most three links are stored: licence_contact_guard
-- counts each one in confirm_links, and licence_contact_links_range stops the count at three. An
-- address removed and recorded again is a new row, with a count of its own.
-- Twins in packages/contracts/src/licence.ts (LICENCE_CONFIRM_LINKS_MAX).
CREATE TABLE public.licence_contact (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES public.organization (id),
  email              text NOT NULL,
  confirmed_at       timestamptz,
  -- SHA-256 of the token in the last link stored; NULL before the first link and once confirmed.
  confirm_token_hash bytea,
  confirm_expires_at timestamptz,
  -- How many links have been stored for this contact (each is mailed after its commit).
  confirm_links      integer NOT NULL DEFAULT 0,
  CONSTRAINT licence_contact_org_email_key UNIQUE (org_id, email),
  CONSTRAINT licence_contact_email_length CHECK (char_length(email) BETWEEN 3 AND 254),
  -- As alert_recipient's (0014): no RFC 5322 name, group, list or quoted forms, which the mailer
  -- would deliver to another mailbox than the stored string.
  CONSTRAINT licence_contact_email_shape CHECK (
    email LIKE '%_@_%' AND email = lower(email) AND email !~ '[][<>()\\,;:"[:space:]]'
  ),
  -- Each CHECK over a column that may be NULL is written IS TRUE, so none is ever NULL (0008).
  CONSTRAINT licence_contact_token_length CHECK (
    (confirm_token_hash IS NULL OR octet_length(confirm_token_hash) = 32) IS TRUE
  ),
  -- A link is a hash with its expiry, and a confirmed contact has none.
  CONSTRAINT licence_contact_confirmation CHECK (
    ((confirm_token_hash IS NULL) = (confirm_expires_at IS NULL)
     AND (confirmed_at IS NULL OR confirm_token_hash IS NULL)) IS TRUE
  ),
  CONSTRAINT licence_contact_links_range CHECK (confirm_links BETWEEN 0 AND 3)
);
-- The confirmation link's lookup; a hash names one contact or none.
CREATE UNIQUE INDEX licence_contact_token_key ON public.licence_contact (confirm_token_hash)
  WHERE confirm_token_hash IS NOT NULL;

-- A confirmation cannot be forged or moved to another address, and a link cannot be changed
-- or left uncounted (the header says why). Neither writer reaches this: the confirmation
-- route's one statement sets confirmed_at, from the API host's clock, on an unconfirmed row
-- whose link has not expired, and clears the link; the job's one statement stores a new link's
-- hash and expiry and adds one to confirm_links.
-- A hash always has its expiry (licence_contact_confirmation), so the comparison of the times
-- is never NULL for a row with a link; IS NOT TRUE refuses it if it ever were. The branches run
-- in this order: the link branch's "confirmed_at changed" is a confirmation the branch before
-- it has already allowed.
CREATE FUNCTION public.licence_contact_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'the id, organisation and address of a licence contact cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'licence_contact_guard';
  END IF;
  IF NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
     AND (OLD.confirmed_at IS NOT NULL
          OR OLD.confirm_token_hash IS NULL
          OR (NEW.confirmed_at < OLD.confirm_expires_at) IS NOT TRUE) THEN
    RAISE EXCEPTION 'a licence contact is confirmed once, and only before its link expires'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'licence_contact_guard';
  END IF;
  IF NEW.confirm_token_hash IS DISTINCT FROM OLD.confirm_token_hash
     OR NEW.confirm_expires_at IS DISTINCT FROM OLD.confirm_expires_at THEN
    -- A new link, counted; or no link, at the confirmation.
    IF NOT ((NEW.confirm_token_hash IS NOT NULL
             AND NEW.confirm_token_hash IS DISTINCT FROM OLD.confirm_token_hash
             AND NEW.confirm_links = OLD.confirm_links + 1)
            OR (NEW.confirm_token_hash IS NULL
                AND NEW.confirm_expires_at IS NULL
                AND NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
                AND NEW.confirm_links = OLD.confirm_links)) THEN
      RAISE EXCEPTION 'a licence contact''s link changes only as a new, counted link or when it confirms'
        USING ERRCODE = 'restrict_violation', CONSTRAINT = 'licence_contact_guard';
    END IF;
  ELSIF NEW.confirm_links <> OLD.confirm_links THEN
    RAISE EXCEPTION 'the links sent to a licence contact are counted only with a new link'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'licence_contact_guard';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER licence_contact_guard BEFORE UPDATE ON public.licence_contact
  FOR EACH ROW EXECUTE FUNCTION public.licence_contact_guard();

-- Trigger functions run as the writing role; nobody needs to call them directly.
REVOKE ALL ON FUNCTION public.licence_contact_guard() FROM PUBLIC;

-- ----------------------------------------------------------------- 2. licence_notice

-- Twin of the kind list in packages/contracts/src/licence.ts (LICENCE_NOTICE_KINDS). Every time
-- here is the notice job's clock, so none has a default.
CREATE TABLE public.licence_notice (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES public.organization (id),
  kind             text NOT NULL,
  -- Set only for 'parked': the screen. Displays are never deleted (0017 marks them), so the
  -- foreign key needs no cascade and nothing searches for the notices of one.
  display_id       uuid,
  -- The instant the notice is about (design sections 4.2 and 5.1): the end of cover, the drop,
  -- the lock, for 'parked' when the job first saw the screen parked, and for the kinds sent
  -- once a day, 00:00 Sydney of the day.
  about            timestamptz NOT NULL,
  -- Each attempt is recorded before it is sent.
  first_attempt_at timestamptz NOT NULL,
  last_attempt_at  timestamptz NOT NULL,
  attempts         integer NOT NULL,
  -- When our mail provider took the message for the first confirmed contact (for the staff-only
  -- kinds, the first staff address), and how many addresses it took it for. NULL until then.
  sent_at          timestamptz,
  recipients       integer,
  -- Set only for 'parked': when the job saw the screen no longer parked.
  closed_at        timestamptz,
  -- One row per notice: a second claim of the same notice is refused. NULLS NOT DISTINCT,
  -- because display_id is NULL for every kind but 'parked'.
  CONSTRAINT licence_notice_once UNIQUE NULLS NOT DISTINCT (org_id, kind, about, display_id),
  CONSTRAINT licence_notice_display_fk FOREIGN KEY (display_id, org_id)
    REFERENCES public.display (id, org_id),
  CONSTRAINT licence_notice_kind_known CHECK (kind IN (
    'ending_60', 'ending_14', 'ending_7', 'ending_3', 'ending_1', 'drop', 'ended', 'hold_7',
    'hold_1', 'held', 'renewed', 'parked', 'parked_hold_7', 'parked_held', 'unreachable'
  )),
  CONSTRAINT licence_notice_attempts_range CHECK (attempts >= 1),
  -- Each CHECK over a column that may be NULL is written IS TRUE, so none is ever NULL (0008).
  CONSTRAINT licence_notice_display_parked CHECK (
    ((kind = 'parked') = (display_id IS NOT NULL)) IS TRUE
  ),
  CONSTRAINT licence_notice_sent CHECK (((sent_at IS NULL) = (recipients IS NULL)) IS TRUE),
  CONSTRAINT licence_notice_recipients_range CHECK (
    (recipients IS NULL OR recipients >= 1) IS TRUE
  ),
  CONSTRAINT licence_notice_closed_parked CHECK ((closed_at IS NULL OR kind = 'parked') IS TRUE),
  -- The order of the times: no attempt, send or close is before the first attempt.
  CONSTRAINT licence_notice_attempt_order CHECK (last_attempt_at >= first_attempt_at),
  CONSTRAINT licence_notice_sent_order CHECK (
    (sent_at IS NULL OR sent_at >= first_attempt_at) IS TRUE
  ),
  CONSTRAINT licence_notice_closed_order CHECK (
    (closed_at IS NULL
     OR (closed_at >= first_attempt_at AND (sent_at IS NULL OR closed_at >= sent_at))) IS TRUE
  )
);
-- One open 'parked' row per screen: a screen parked again while its row is open keeps that row
-- and its date (design section 6.10). Only 'parked' rows have a display. The organisation
-- leads the key, so a row of another organisation never decides the answer; the foreign key
-- ties the screen to the organisation, so it is still one open row per screen.
CREATE UNIQUE INDEX licence_notice_open_parked ON public.licence_notice (org_id, display_id)
  WHERE kind = 'parked' AND closed_at IS NULL;

-- The facts a hold rests on stand still (the header says why). The job never reaches this: it
-- adds an attempt to an unsent row at a later time, sets sent_at and recipients WHERE sent_at
-- IS NULL and closed_at WHERE closed_at IS NULL. A later migration that updates notice rows
-- must lift the guard for its backfill and restore it in the same transaction.
CREATE FUNCTION public.licence_notice_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.display_id IS DISTINCT FROM OLD.display_id
     OR NEW.about IS DISTINCT FROM OLD.about
     OR NEW.first_attempt_at IS DISTINCT FROM OLD.first_attempt_at THEN
    RAISE EXCEPTION 'what a licence notice is about, and its first attempt, cannot be changed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'licence_notice_guard';
  END IF;
  IF NEW.attempts < OLD.attempts THEN
    RAISE EXCEPTION 'the attempts of a licence notice only grow'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'licence_notice_guard';
  END IF;
  IF NEW.last_attempt_at < OLD.last_attempt_at THEN
    RAISE EXCEPTION 'the last attempt of a licence notice only moves forward'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'licence_notice_guard';
  END IF;
  IF (OLD.sent_at IS NOT NULL AND NEW.sent_at IS DISTINCT FROM OLD.sent_at)
     OR (OLD.recipients IS NOT NULL AND NEW.recipients IS DISTINCT FROM OLD.recipients)
     OR (OLD.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at) THEN
    RAISE EXCEPTION 'when a licence notice was sent, to how many and when it closed are set once'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'licence_notice_guard';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER licence_notice_guard BEFORE UPDATE ON public.licence_notice
  FOR EACH ROW EXECUTE FUNCTION public.licence_notice_guard();

-- Trigger functions run as the writing role; nobody needs to call them directly.
REVOKE ALL ON FUNCTION public.licence_notice_guard() FROM PUBLIC;

-- ------------------------------------------------------------- 3. RLS and grants

ALTER TABLE public.licence_contact ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.licence_contact FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.licence_contact
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.licence_notice ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.licence_notice FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.licence_notice
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

-- Each grant's statement is in the header. No other right on either table goes to anyone.
GRANT SELECT ON public.licence_notice TO tinnox_app;
-- A claim, never a row already sent or closed: no plain INSERT.
GRANT INSERT (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts)
  ON public.licence_notice TO tinnox_app;
GRANT UPDATE (last_attempt_at, attempts, sent_at, recipients, closed_at)
  ON public.licence_notice TO tinnox_app;

GRANT SELECT ON public.licence_contact TO tinnox_app;
GRANT UPDATE (confirmed_at, confirm_token_hash, confirm_expires_at, confirm_links)
  ON public.licence_contact TO tinnox_app;

-- What sec.licence_contact_by_token_hash reads; never the address.
GRANT SELECT (id, org_id, confirm_token_hash, confirm_expires_at)
  ON public.licence_contact TO tinnox_definer;

-- -------------------------------------------------------------------- 4. sec.*

SET LOCAL ROLE tinnox_definer;

-- The organisation and id of the unconfirmed contact whose unexpired link carries this token.
-- A confirmed contact has no hash (licence_contact_confirmation), so it is never found, and
-- confirmed_at need not be read. The hash is unique, so one row or none.
CREATE FUNCTION sec.licence_contact_by_token_hash(p_hash bytea)
  RETURNS TABLE (org_id uuid, contact_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT c.org_id, c.id
  FROM public.licence_contact c
  WHERE c.confirm_token_hash = p_hash AND c.confirm_expires_at > now()
$$;

REVOKE ALL ON FUNCTION sec.licence_contact_by_token_hash(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.licence_contact_by_token_hash(bytea) TO tinnox_app;

RESET ROLE;
