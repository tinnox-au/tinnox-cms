-- 0021: play records for the playback report (CMS-16, DEC-42;
-- docs/portal-v2/stage-c-playback-report.md sections 5, 6 and 9; step 2 of its build plan).
-- Every earlier file is unchanged.
--
--   1. play_batch: one row per batch a player sent to POST /player/plays and the server stored.
--      Its key (display_id, batch_id) is what stores a batch sent twice once.
--   2. play_record: one row per play record: at most 300 seconds of one item in one zone of one
--      display, as the player's software logged it.
--   3. Row-level security and grants.
--   4. sec.play_record_purge: removal by the server's own receive time, across organisations.
--
-- No route reads or writes any of this yet: step 3 (POST /player/plays and the hourly
-- housekeeping call) and step 4 (the report and its two exports) do. A play record is the
-- device's own word, "logged by the player": never audited or verified (section 6.1). It holds
-- ids, times, counts and short codes; no name, no text, nothing about a person (section 9).
--
-- Grants, each with the statement that needs it. tinnox_app:
--   play_batch
--     SELECT: the "was this batch stored before" answer and the count of the last 24 hours for
--       the daily limit (step 3); what the report says about a screen: ever reported, records
--       lost, over the daily limit (step 4).
--     INSERT (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost,
--       over_limit): the batch, in the statement that stores its records (step 3). Not id or
--       received_at: the database gives the id and stamps the receive time, which is what the
--       daily limit counts by and the purge removes by, so neither goes by a clock or a value
--       the API or a player supplied (sections 3.6 and 6.2).
--   play_record
--     SELECT: the summary and the two exports (step 4).
--     INSERT (every column but id and received_at): the records of a batch (step 3),
--       time_uncertain among them.
--   No UPDATE and no DELETE on either: the application cannot edit or remove a record or a
--   batch. That is part of what "logged" may claim (section 5.2).
-- tinnox_definer, for sec.play_record_purge alone:
--   play_batch: SELECT (id, received_at) and DELETE. play_record: SELECT (batch) and DELETE.
--   It reads no other column, so the function cannot return or choose by anything a player sent.
-- tinnox_migrator owns both tables, as every other.
--
-- Where the design note left the choice to this step:
--   - play_record.end_reason holds the record's `end` (completed, running, cut, failed). END is
--     a reserved word in SQL, so a column of that name would need quoting in every statement.
--   - play_batch.over_limit is not in the note's sketch of section 5.1. Section 8.2 and the
--     contract of step 1 (PlaybackScreenStateSchema.overDailyLimit) need to tell a batch that
--     was refused for the daily limit from one whose records were all invalid; both store
--     records = 0, so the batch row says which.
--   - A record's key into its batch carries the organisation and the display, as its key into
--     the publication does, so a record cannot sit in a batch of another display.
--   - sec.play_record_purge bounds a call by batches, not rows: a batch holds at most 100
--     records (play_batch_size), so a call removes at most 101 rows per batch asked for. It
--     returns both counts; a caller goes on while `batches` equals what it asked for.
--   - play_record.media_id has no foreign key, against the note's sketch (section 5.1): see the
--     comment at the column.
--   - play_record.time_uncertain stores the "time uncertain" mark of section 3.6 on the record,
--     and play_record_report_idx carries the columns the summary reads. Both come from the
--     measurement of step 4 and its review on 2026-12-09: see the comments at the column and at
--     the index.
--
-- Held by the application, not here: that the item a record names is in the publication's
-- stored manifest, in the zone the record gives, and that `plays` fits the item's own duration
-- (section 2.2; read from publication.manifest in the statement that stores the batch); the
-- window of ended_at against the receive time, 8 days before to 5 minutes after (section 3.2);
-- that the registration is still the display's active one (D8), and is that display's at all:
-- play_batch_registration_fk ties a registration to the organisation, not to the batch's
-- display (as heartbeat_log's key does), so step 3 must take both display_id and
-- registration_id from the verified credential, never from the request; 400 000 records per
-- display in 24 hours (section 3.3); that play_batch.records is the number of record rows
-- stored; the half of time_uncertain that reads the batch's sent_at; that a media_id is the organisation's (it is read from the stored manifest).
--
-- Locks: no existing table is altered. SHARE ROW EXCLUSIVE on organization, display,
-- player_registration and publication from the CREATE TABLE that names each to commit, for the
-- new foreign keys: writes to those tables wait, reads do not. Both new tables are empty, so
-- nothing is validated or rewritten; on an idle system this is milliseconds. If a long
-- transaction holds one of the four, the file waits for it up to the runner's lock_timeout
-- (30 s) and then fails, and for that time publishes, screen edits and pairing completions
-- queue behind it: run it while the API is quiet. An API from before 0021 keeps working: it
-- names none of this.

-- ------------------------------------------------------------------- 1. play_batch

-- Twins in packages/contracts/src/playback.ts: PLAY_BATCH_MAX_RECORDS (100) and
-- PLAY_BATCH_MAX_LOST (the largest integer, which the column type holds).
CREATE TABLE public.play_batch (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id          uuid NOT NULL REFERENCES public.organization (id),
  display_id      uuid NOT NULL,
  -- The registration whose credential sent it, so the records of a registration later found
  -- stolen can be told apart (section 6.2).
  registration_id uuid NOT NULL,
  -- Made by the player; the same at every attempt.
  batch_id        uuid NOT NULL,
  -- The player's clock at the attempt that was stored. Kept, never trusted (section 3.6).
  sent_at         timestamptz NOT NULL,
  -- The server's clock: the start of the transaction that stored the batch.
  received_at     timestamptz NOT NULL DEFAULT now(),
  -- Record rows stored with this batch.
  records         integer NOT NULL,
  -- Records of the batch that were not stored: out of range, not this display's publication,
  -- outside the time window, or over the daily limit.
  dropped         integer NOT NULL,
  -- Records the player dropped from its own queue since its last stored batch (section 3.4).
  lost            integer NOT NULL,
  -- The display was over its daily limit when the batch arrived, so nothing of it was stored.
  over_limit      boolean NOT NULL DEFAULT false,
  -- The idempotency check of section 3.2: the same batch_id again for this display stores
  -- nothing. Another display, of this or another organisation, may use the same id.
  CONSTRAINT play_batch_once UNIQUE (display_id, batch_id),
  -- The target of play_record's key, which carries the organisation and the display.
  UNIQUE (id, org_id, display_id),
  CONSTRAINT play_batch_records_range CHECK (records >= 0),
  CONSTRAINT play_batch_dropped_range CHECK (dropped >= 0),
  CONSTRAINT play_batch_size CHECK (records + dropped <= 100),
  CONSTRAINT play_batch_lost_range CHECK (lost >= 0),
  -- Step 3 stores a batch whole or not at all against the daily limit: a batch that would pass
  -- the limit stores none of its records, never the part that still fits (section 3.2).
  CONSTRAINT play_batch_over_limit_stores_nothing CHECK (NOT over_limit OR records = 0),
  CONSTRAINT play_batch_display_fk FOREIGN KEY (display_id, org_id)
    REFERENCES public.display (id, org_id),
  CONSTRAINT play_batch_registration_fk FOREIGN KEY (registration_id, org_id)
    REFERENCES public.player_registration (id, org_id)
);
-- The daily limit: the records a display stored in the last 24 hours, summed from its batches
-- on every batch it sends. `records` is in the index, so the sum reads no table row. Also the
-- batches received in a report's range.
CREATE INDEX play_batch_display_received_idx
  ON public.play_batch (display_id, received_at) INCLUDE (records);
-- The report's "was a batch ever stored for this screen's current player" (section 8.2;
-- PlaybackScreenStateSchema.everReported), asked per screen with its active registration.
CREATE INDEX play_batch_display_registration_idx
  ON public.play_batch (display_id, registration_id);
-- The purge: the oldest batches of every organisation.
CREATE INDEX play_batch_received_idx ON public.play_batch (received_at);
-- No index for the foreign keys' own checks: registrations are never deleted (a revocation is
-- a status; tinnox_app holds no DELETE on player_registration) and a deleted screen keeps its
-- row (0017), and their keys never change.

-- ------------------------------------------------------------------ 2. play_record

-- Twins in packages/contracts/src/playback.ts (PlayRecordSchema: PLAY_RECORD_MAX_DURATION_MS,
-- PLAY_RECORD_MAX_PLAYS, PLAY_RECORD_ENDS, PLAY_RECORD_OBSCURED, PLAY_RECORD_CLOCKS,
-- PLAYBACK_EVIDENCE_TYPES) and limits.ts (ABSOLUTE.maxPlaylistItems for item_index,
-- ABSOLUTE.maxLayoutZones for zone).
CREATE TABLE public.play_record (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         uuid NOT NULL REFERENCES public.organization (id),
  display_id     uuid NOT NULL,
  -- play_batch.id, not the player's batch_id.
  batch          bigint NOT NULL,
  publication_id uuid NOT NULL,
  -- Index into the publication's flat manifest -> 'assets' list.
  item_index     integer NOT NULL,
  -- 0 without a layout.
  zone           smallint NOT NULL,
  -- What the item was, read by the server from the stored manifest, never sent by the player:
  -- a media item or an app, exactly one. Neither has a foreign key.
  --   app_id: an app row has no soft delete (0007), so a deleted app's records keep the id and
  --   the report shows "Deleted app" (section 5.1).
  --   media_id: the note's sketch has a key to media (id, org_id); it is left out. A media item
  --   that was never published is deleted for good (tinnox_app holds DELETE on media;
  --   apps/api/src/routes/media.ts), and each such delete would check the key by searching
  --   play_record, the largest table there is: a scan past the statement timeout, or an index
  --   on every record to serve it, and a lookup in media for every record stored. The key adds
  --   nothing the write does not already hold: step 3 reads the id from the manifest of a
  --   publication that play_record_publication_fk pins to this display and organisation, and
  --   a published item keeps its row (publication_asset refers to it, 0001). The report reads
  --   media under row-level security, so an id of another organisation would name nothing.
  media_id       uuid,
  app_id         uuid,
  -- When the record closed, on the player's clock. Never rewritten (section 3.6).
  ended_at       timestamptz NOT NULL,
  -- The server's clock, the same instant as its batch's: both are stored in one transaction.
  received_at    timestamptz NOT NULL DEFAULT now(),
  -- Time on screen in this record.
  duration_ms    integer NOT NULL,
  -- Completed passes inside this record.
  plays          integer NOT NULL,
  -- The record's `end` on the wire: why the item's own time ended.
  end_reason     text NOT NULL,
  obscured       text NOT NULL,
  -- Which reading the player's clock gave for ended_at.
  clock          text NOT NULL,
  -- The "time uncertain" mark of section 3.6, stored so the report never joins play_batch for
  -- it. Step 3 computes it once, in the statement that stores the record, exactly as
  -- isPlayTimeUncertain of packages/contracts/src/playback.ts defines it: true when clock is not
  -- 'server', or when the batch's sent_at and its received_at differ by more than two minutes
  -- (PLAY_TIME_UNCERTAIN_SKEW_MS), either way. It can never change afterwards: no role but the
  -- owner may update a record or a batch, so none of its three inputs can move.
  time_uncertain boolean NOT NULL,
  -- 'logged' for every row a player sends; 'sampled' is reserved for Huidu rows (M3).
  evidence_type  text NOT NULL,
  CONSTRAINT play_record_item_index_range CHECK (item_index BETWEEN 0 AND 499),
  CONSTRAINT play_record_zone_range CHECK (zone BETWEEN 0 AND 3),
  CONSTRAINT play_record_duration_range CHECK (duration_ms BETWEEN 1 AND 300000),
  CONSTRAINT play_record_plays_range CHECK (plays BETWEEN 0 AND 300000),
  CONSTRAINT play_record_end_reason_known
    CHECK (end_reason IN ('completed', 'running', 'cut', 'failed')),
  CONSTRAINT play_record_obscured_known
    CHECK (obscured IN ('none', 'emergency', 'slate', 'hidden')),
  CONSTRAINT play_record_clock_known CHECK (clock IN ('server', 'floor', 'device')),
  -- The half of the mark this row can hold by itself: a clock that was not the server's is
  -- always uncertain. The other half reads the batch (held by the application).
  CONSTRAINT play_record_time_uncertain_clock CHECK (time_uncertain OR clock = 'server'),
  CONSTRAINT play_record_evidence_type_known CHECK (evidence_type IN ('logged', 'sampled')),
  -- num_nonnulls is never NULL, so a row with neither or both is refused, not passed (0008).
  CONSTRAINT play_record_one_item CHECK (num_nonnulls(media_id, app_id) = 1),
  CONSTRAINT play_record_display_fk FOREIGN KEY (display_id, org_id)
    REFERENCES public.display (id, org_id),
  -- No cascade: sec.play_record_purge removes a batch's records before the batch, and nothing
  -- else deletes either.
  CONSTRAINT play_record_batch_fk FOREIGN KEY (batch, org_id, display_id)
    REFERENCES public.play_batch (id, org_id, display_id),
  -- With the organisation and the display in the key: a record can name only a publication of
  -- its own display (section 6.2).
  CONSTRAINT play_record_publication_fk FOREIGN KEY (publication_id, org_id, display_id)
    REFERENCES public.publication (id, org_id, display_id)
);
-- The report and the export: one display's records in a range of ended_at, paged by
-- (ended_at, id) after the last row sent (section 7.3).
--
-- It carries what the summary reads of a record, so the summary is answered from the index
-- alone: the item (media_id, app_id), the figures (duration_ms, plays), what decides whether
-- they count (obscured) and the time mark (time_uncertain, and clock, which is half of it).
-- Not end_reason, zone, item_index, publication_id or evidence_type: only the detail file
-- reads those, and it fetches the rows it sends anyway.
--
-- Measured by the review of step 4 on 2026-12-09, on 40.2 million records of 100 screens over
-- 93 days. Storing time_uncertain alone took the largest request the report allows from
-- 14.7 s, past the 15 s statement timeout, to 7.3 s. With these columns in the index as well:
-- 100 screens for 7 days from 10.8 s to about 2 s, one screen for 93 days from 1.6 s to
-- 0.12 s, and no temporary files. The cost: 4.7 GB for this index per 40 million records,
-- against 2.6 GB for the key alone. No extended statistics: measured, they made the plan worse
-- without these columns, and they can be added later without a blocking lock.
CREATE INDEX play_record_report_idx
  ON public.play_record (org_id, display_id, ended_at, id)
  INCLUDE (media_id, app_id, duration_ms, plays, obscured, clock, time_uncertain);
-- The purge, and the foreign key's own check when a batch row is deleted.
CREATE INDEX play_record_batch_idx ON public.play_record (batch);
-- No index on publication_id for its key's own check: publications are never deleted
-- (tinnox_app holds no DELETE on publication, and publication_immutable refuses a change), so
-- nothing searches for the records that point at one. The same for the display (0017). A
-- report filtered to one item reads the display's range of play_record_report_idx.

-- ------------------------------------------------------------- 3. RLS and grants

ALTER TABLE public.play_batch ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.play_batch FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.play_batch
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.play_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.play_record FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.play_record
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

-- Each grant's statement is in the header.
GRANT SELECT ON public.play_batch TO tinnox_app;
GRANT INSERT (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost,
              over_limit)
  ON public.play_batch TO tinnox_app;

GRANT SELECT ON public.play_record TO tinnox_app;
GRANT INSERT (org_id, display_id, batch, publication_id, item_index, zone, media_id, app_id,
              ended_at, duration_ms, plays, end_reason, obscured, clock, time_uncertain,
              evidence_type)
  ON public.play_record TO tinnox_app;

-- What sec.play_record_purge reads and removes; no column a player sent.
GRANT SELECT (id, received_at), DELETE ON public.play_batch TO tinnox_definer;
GRANT SELECT (batch), DELETE ON public.play_record TO tinnox_definer;

-- -------------------------------------------------------------------- 4. sec.*

SET LOCAL ROLE tinnox_definer;

-- Removes the oldest batches received more than p_older_than_seconds ago, and their records
-- with them, in every organisation: at most p_max_batches batches a call, so at most 101 rows
-- for each (play_batch_size). Chosen by received_at alone, the server's own clock, never by
-- anything a client sent. Returns how many batch rows and record rows it removed; when
-- `batches` is less than p_max_batches, nothing that old is left.
--
-- The age is at least 9 days: a record may be back-dated 8 days (section 3.2), and a replay of
-- a batch is refused by that window only once its batch row is older (section 5.5), so a
-- shorter retention would store a replayed batch twice. The same floor as
-- LIMIT_PLAY_RECORD_RETENTION_DAYS (packages/contracts/src/limits.ts).
--
-- Step 3 calls it in small rounds, each in a transaction of its own, not inside the one
-- transaction housekeeping runs its other purges in: 10 000 batches can be a million record
-- rows, deleted in one statement and held until that transaction ends.
--
-- RES-122 (docs/security/controls.json): tinnox_app may call this, as every sec.* function, so
-- a compromised runtime role can remove every organisation's play records older than nine
-- days. The floor is all that bounds it; the retention itself is the caller's argument.
CREATE FUNCTION sec.play_record_purge(p_older_than_seconds integer, p_max_batches integer)
  RETURNS TABLE (batches integer, records integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  old bigint[];
BEGIN
  IF p_older_than_seconds IS NULL OR p_older_than_seconds < 777600 THEN
    RAISE EXCEPTION 'play record retention must be at least nine days'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_max_batches IS NULL OR p_max_batches < 1 OR p_max_batches > 10000 THEN
    RAISE EXCEPTION 'a purge call removes 1 to 10000 batches'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT array_agg(o.id) INTO old
  FROM (
    SELECT b.id FROM public.play_batch b
    WHERE b.received_at < now() - make_interval(secs => p_older_than_seconds)
    ORDER BY b.received_at
    LIMIT p_max_batches
  ) o;
  batches := 0;
  records := 0;
  IF old IS NOT NULL THEN
    DELETE FROM public.play_record r WHERE r.batch = ANY (old);
    GET DIAGNOSTICS records = ROW_COUNT;
    DELETE FROM public.play_batch b WHERE b.id = ANY (old);
    GET DIAGNOSTICS batches = ROW_COUNT;
  END IF;
  RETURN NEXT;
END $$;

REVOKE ALL ON FUNCTION sec.play_record_purge(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.play_record_purge(integer, integer) TO tinnox_app;

RESET ROLE;
