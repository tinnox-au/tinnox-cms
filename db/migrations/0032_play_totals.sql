-- 0032: running totals of the play records, for the playback report (CMS-78;
-- docs/portal-v2/stage-c-playback-report.md section 5.7). Every earlier file is unchanged.
--
-- The summary of 100 screens and 31 days reads 13 million play records (0021), too many for the
-- 15 s statement timeout. Two new tenant tables hold the same figures added up:
--
--   - play_quarter: one row per screen, item and quarter of an hour of UTC.
--   - play_day: one row per screen, item and day of UTC.
--
-- A report counts days on each screen's own clock, and a site's zone can change later, so no
-- local day is stored. Every zone's midnight falls on a quarter hour of UTC, so quarters add up
-- to any zone's day exactly. A quarter alone saves nothing for a playlist longer than 15 minutes
-- (each item plays once a quarter, one row per record), so the report reads whole UTC days from
-- play_day and only the part-days at the two ends of its range from play_quarter.
--
-- Written by a trigger on play_record, sec.play_totals_add, in the statement that stores the
-- records: a record and its totals commit together or not at all, whatever code inserts it, and
-- a batch sent twice (which inserts no record) adds nothing. Nothing subtracts: no role updates a
-- record, and the only delete is the purge.
--
-- Grants. tinnox_app gets SELECT and nothing else, so the runtime role cannot write a total, as
-- it cannot change a record (0021). The trigger runs as tinnox_definer, takes the organisation
-- and the screen from the stored rows, which passed play_record's tenant policy and keys, and
-- cannot be called: PostgreSQL runs a trigger function only from a trigger, and tinnox_app can
-- make none (it owns no table and may not make a temporary one). It holds EXECUTE because every
-- sec.* function is its alone (packages/db/src/schema-invariants.ts); a trigger fires without it.
-- sec.play_total_purge removes totals by age.
--
-- Row locks. Two batches of one screen that are in flight together may add to the same total, so
-- the second waits for the first to commit. Every writer takes play_quarter's rows and then
-- play_day's, each in the order of the key, so two never wait for each other. The purge touches
-- only blocks far older than the 8 days a record may be back-dated.
--
-- Backfill: the totals of the records already stored, in this transaction, after the trigger is
-- made, so no record is missed or counted twice.
--
-- Locks: SHARE ROW EXCLUSIVE on play_record from CREATE TRIGGER to commit: players' batches wait
-- (a player keeps a batch that is not answered and sends it again), reports do not. SHARE ROW
-- EXCLUSIVE on organization and display for the new foreign keys, taken last. The backfill reads
-- play_record once: measured, the file took 195 s for 40 million records (100 screens, 93 days);
-- for a pilot's records it is seconds. Run it while the API is quiet. An API from before 0032
-- keeps working: it reads the records, and the trigger keeps the totals for it.

-- -------------------------------------------------------------------- 1. tables

-- The figures are the summary's (FIGURES of apps/api/src/routes/reports.ts before 0032): only a
-- record with obscured = 'none' counts in plays, on_screen_ms, first and last, and
-- uncertain_records; the time of the others is apart, by what was over them (decision F).
-- bigint: a false batch may claim any time and overlap itself (RES-123), and a sum that did not
-- fit would refuse the batch at every retry.
CREATE TABLE public.play_quarter (
  org_id            uuid NOT NULL,
  display_id        uuid NOT NULL,
  -- The first instant of the block. A record belongs to the block its ended_at falls in, as it
  -- belongs to the day its ended_at falls in.
  starts_at         timestamptz NOT NULL,
  -- The item, as the record names it: exactly one of the two, neither with a foreign key, for
  -- the reasons 0021 gives at play_record.
  media_id          uuid,
  app_id            uuid,
  plays             bigint NOT NULL,
  on_screen_ms      bigint NOT NULL,
  emergency_ms      bigint NOT NULL,
  slate_ms          bigint NOT NULL,
  hidden_ms         bigint NOT NULL,
  first_ended_at    timestamptz,
  last_ended_at     timestamptz,
  uncertain_records bigint NOT NULL,
  CONSTRAINT play_quarter_one_item CHECK (num_nonnulls(media_id, app_id) = 1),
  -- A whole block of UTC, so the block is one key and never two that overlap.
  CONSTRAINT play_quarter_aligned CHECK (
    starts_at = date_bin('15 minutes', starts_at, timestamptz '1970-01-01 00:00:00+00')
  ),
  CONSTRAINT play_quarter_figures CHECK (
    plays >= 0 AND on_screen_ms >= 0 AND emergency_ms >= 0 AND slate_ms >= 0
    AND hidden_ms >= 0 AND uncertain_records >= 0
    AND on_screen_ms + emergency_ms + slate_ms + hidden_ms > 0
  ),
  -- First and last are set exactly when a record counted, and nothing counts without one
  -- (PlaybackSummaryRowSchema holds a report row to the same).
  CONSTRAINT play_quarter_counted CHECK (
    (first_ended_at IS NOT NULL) = (on_screen_ms > 0)
    AND (last_ended_at IS NOT NULL) = (on_screen_ms > 0)
    AND (on_screen_ms > 0 OR (plays = 0 AND uncertain_records = 0))
  )
);

-- The same, by day of UTC: not a screen's local day.
CREATE TABLE public.play_day (
  org_id            uuid NOT NULL,
  display_id        uuid NOT NULL,
  -- The first instant of the block. A record belongs to the block its ended_at falls in, as it
  -- belongs to the day its ended_at falls in.
  starts_at         timestamptz NOT NULL,
  -- The item, as the record names it: exactly one of the two, neither with a foreign key, for
  -- the reasons 0021 gives at play_record.
  media_id          uuid,
  app_id            uuid,
  plays             bigint NOT NULL,
  on_screen_ms      bigint NOT NULL,
  emergency_ms      bigint NOT NULL,
  slate_ms          bigint NOT NULL,
  hidden_ms         bigint NOT NULL,
  first_ended_at    timestamptz,
  last_ended_at     timestamptz,
  uncertain_records bigint NOT NULL,
  CONSTRAINT play_day_one_item CHECK (num_nonnulls(media_id, app_id) = 1),
  -- A whole block of UTC, so the block is one key and never two that overlap.
  CONSTRAINT play_day_aligned CHECK (
    starts_at = date_bin('1 day', starts_at, timestamptz '1970-01-01 00:00:00+00')
  ),
  CONSTRAINT play_day_figures CHECK (
    plays >= 0 AND on_screen_ms >= 0 AND emergency_ms >= 0 AND slate_ms >= 0
    AND hidden_ms >= 0 AND uncertain_records >= 0
    AND on_screen_ms + emergency_ms + slate_ms + hidden_ms > 0
  ),
  -- First and last are set exactly when a record counted, and nothing counts without one
  -- (PlaybackSummaryRowSchema holds a report row to the same).
  CONSTRAINT play_day_counted CHECK (
    (first_ended_at IS NOT NULL) = (on_screen_ms > 0)
    AND (last_ended_at IS NOT NULL) = (on_screen_ms > 0)
    AND (on_screen_ms > 0 OR (plays = 0 AND uncertain_records = 0))
  )
);

-- ------------------------------------------------------------- 2. RLS and grants

ALTER TABLE public.play_quarter ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.play_quarter FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.play_quarter
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());
GRANT SELECT ON public.play_quarter TO tinnox_app;
GRANT SELECT, INSERT, DELETE ON public.play_quarter TO tinnox_definer;
GRANT UPDATE (plays, on_screen_ms, emergency_ms, slate_ms, hidden_ms, first_ended_at, last_ended_at,
              uncertain_records)
  ON public.play_quarter TO tinnox_definer;

ALTER TABLE public.play_day ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.play_day FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.play_day
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());
GRANT SELECT ON public.play_day TO tinnox_app;
GRANT SELECT, INSERT, DELETE ON public.play_day TO tinnox_definer;
GRANT UPDATE (plays, on_screen_ms, emergency_ms, slate_ms, hidden_ms, first_ended_at, last_ended_at,
              uncertain_records)
  ON public.play_day TO tinnox_definer;

-- -------------------------------------------------------------------- 3. sec.*

SET LOCAL ROLE tinnox_definer;

-- Adds the records a statement stored to their totals. `stored` is the statement's new rows, so
-- this reads no table but the two it writes.
CREATE FUNCTION sec.play_totals_add() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  INSERT INTO public.play_quarter AS t
    (org_id, display_id, starts_at, media_id, app_id, plays, on_screen_ms, emergency_ms, slate_ms,
    hidden_ms, first_ended_at, last_ended_at, uncertain_records)
  SELECT s.org_id, s.display_id,
         date_bin('15 minutes', s.ended_at, timestamptz '1970-01-01 00:00:00+00'),
         s.media_id, s.app_id,
         COALESCE(sum(s.plays) FILTER (WHERE s.obscured = 'none'), 0),
         COALESCE(sum(s.duration_ms) FILTER (WHERE s.obscured = 'none'), 0),
         COALESCE(sum(s.duration_ms) FILTER (WHERE s.obscured = 'emergency'), 0),
         COALESCE(sum(s.duration_ms) FILTER (WHERE s.obscured = 'slate'), 0),
         COALESCE(sum(s.duration_ms) FILTER (WHERE s.obscured = 'hidden'), 0),
         min(s.ended_at) FILTER (WHERE s.obscured = 'none'),
         max(s.ended_at) FILTER (WHERE s.obscured = 'none'),
         count(*) FILTER (WHERE s.obscured = 'none' AND s.time_uncertain)
  FROM stored s
  GROUP BY 1, 2, 3, 4, 5
  ORDER BY 1, 2, 3, 4, 5
  ON CONFLICT (org_id, display_id, starts_at, media_id, app_id) DO UPDATE SET
    plays = t.plays + EXCLUDED.plays,
    on_screen_ms = t.on_screen_ms + EXCLUDED.on_screen_ms,
    emergency_ms = t.emergency_ms + EXCLUDED.emergency_ms,
    slate_ms = t.slate_ms + EXCLUDED.slate_ms,
    hidden_ms = t.hidden_ms + EXCLUDED.hidden_ms,
    -- LEAST and GREATEST pass over a NULL, so the first counted record sets both.
    first_ended_at = LEAST(t.first_ended_at, EXCLUDED.first_ended_at),
    last_ended_at = GREATEST(t.last_ended_at, EXCLUDED.last_ended_at),
    uncertain_records = t.uncertain_records + EXCLUDED.uncertain_records;
  INSERT INTO public.play_day AS t
    (org_id, display_id, starts_at, media_id, app_id, plays, on_screen_ms, emergency_ms, slate_ms,
    hidden_ms, first_ended_at, last_ended_at, uncertain_records)
  SELECT s.org_id, s.display_id,
         date_bin('1 day', s.ended_at, timestamptz '1970-01-01 00:00:00+00'),
         s.media_id, s.app_id,
         COALESCE(sum(s.plays) FILTER (WHERE s.obscured = 'none'), 0),
         COALESCE(sum(s.duration_ms) FILTER (WHERE s.obscured = 'none'), 0),
         COALESCE(sum(s.duration_ms) FILTER (WHERE s.obscured = 'emergency'), 0),
         COALESCE(sum(s.duration_ms) FILTER (WHERE s.obscured = 'slate'), 0),
         COALESCE(sum(s.duration_ms) FILTER (WHERE s.obscured = 'hidden'), 0),
         min(s.ended_at) FILTER (WHERE s.obscured = 'none'),
         max(s.ended_at) FILTER (WHERE s.obscured = 'none'),
         count(*) FILTER (WHERE s.obscured = 'none' AND s.time_uncertain)
  FROM stored s
  GROUP BY 1, 2, 3, 4, 5
  ORDER BY 1, 2, 3, 4, 5
  ON CONFLICT (org_id, display_id, starts_at, media_id, app_id) DO UPDATE SET
    plays = t.plays + EXCLUDED.plays,
    on_screen_ms = t.on_screen_ms + EXCLUDED.on_screen_ms,
    emergency_ms = t.emergency_ms + EXCLUDED.emergency_ms,
    slate_ms = t.slate_ms + EXCLUDED.slate_ms,
    hidden_ms = t.hidden_ms + EXCLUDED.hidden_ms,
    -- LEAST and GREATEST pass over a NULL, so the first counted record sets both.
    first_ended_at = LEAST(t.first_ended_at, EXCLUDED.first_ended_at),
    last_ended_at = GREATEST(t.last_ended_at, EXCLUDED.last_ended_at),
    uncertain_records = t.uncertain_records + EXCLUDED.uncertain_records;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION sec.play_totals_add() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.play_totals_add() TO tinnox_app;
-- Until the trigger is made: the table's owner makes it, and must hold EXECUTE to.
GRANT EXECUTE ON FUNCTION sec.play_totals_add() TO tinnox_migrator;

-- Removes totals whose block started more than p_older_than_seconds ago, in every organisation:
-- at most p_max_rows of each table a call. Chosen by the block's own time, which the database
-- worked out from ended_at, at most 8 days before and 5 minutes after the receive time. Returns
-- how many rows of each it removed; when both are less than p_max_rows, nothing that old is left.
--
-- The age is at least 9 days, as sec.play_record_purge's: a record may be back-dated 8 days, and a
-- total removed while its block could still get one would start again from nothing.
--
-- RES-122 covers this function as it does sec.play_record_purge: tinnox_app may call it, so a
-- compromised runtime role can remove every organisation's totals older than nine days.
CREATE FUNCTION sec.play_total_purge(p_older_than_seconds integer, p_max_rows integer)
  RETURNS TABLE (quarters integer, days integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF p_older_than_seconds IS NULL OR p_older_than_seconds < 777600 THEN
    RAISE EXCEPTION 'play total retention must be at least nine days'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_max_rows IS NULL OR p_max_rows < 1 OR p_max_rows > 100000 THEN
    RAISE EXCEPTION 'a purge call removes 1 to 100000 rows of each table'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  DELETE FROM public.play_quarter q WHERE q.ctid = ANY (ARRAY(
    SELECT o.ctid FROM public.play_quarter o
    WHERE o.starts_at < now() - make_interval(secs => p_older_than_seconds)
    ORDER BY o.starts_at
    LIMIT p_max_rows));
  GET DIAGNOSTICS quarters = ROW_COUNT;
  DELETE FROM public.play_day d WHERE d.ctid = ANY (ARRAY(
    SELECT o.ctid FROM public.play_day o
    WHERE o.starts_at < now() - make_interval(secs => p_older_than_seconds)
    ORDER BY o.starts_at
    LIMIT p_max_rows));
  GET DIAGNOSTICS days = ROW_COUNT;
  RETURN NEXT;
END $$;

REVOKE ALL ON FUNCTION sec.play_total_purge(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.play_total_purge(integer, integer) TO tinnox_app;

RESET ROLE;

-- A statement-level trigger, so a batch is one pass whatever its size.
CREATE TRIGGER play_record_totals
  AFTER INSERT ON public.play_record
  REFERENCING NEW TABLE AS stored
  FOR EACH STATEMENT EXECUTE FUNCTION sec.play_totals_add();

SET LOCAL ROLE tinnox_definer;
REVOKE EXECUTE ON FUNCTION sec.play_totals_add() FROM tinnox_migrator;
RESET ROLE;

-- ----------------------------------------------------------------- 4. backfill

-- Every organisation's records are read as tinnox_definer (row-level security is forced for the
-- owner), with a read of these columns for this transaction only.
GRANT SELECT (org_id, display_id, media_id, app_id, ended_at, duration_ms, plays, obscured,
              time_uncertain)
  ON public.play_record TO tinnox_definer;
SET LOCAL ROLE tinnox_definer;

INSERT INTO public.play_quarter
  (org_id, display_id, starts_at, media_id, app_id, plays, on_screen_ms, emergency_ms, slate_ms,
  hidden_ms, first_ended_at, last_ended_at, uncertain_records)
SELECT r.org_id, r.display_id,
       date_bin('15 minutes', r.ended_at, timestamptz '1970-01-01 00:00:00+00'),
       r.media_id, r.app_id,
       COALESCE(sum(r.plays) FILTER (WHERE r.obscured = 'none'), 0),
       COALESCE(sum(r.duration_ms) FILTER (WHERE r.obscured = 'none'), 0),
       COALESCE(sum(r.duration_ms) FILTER (WHERE r.obscured = 'emergency'), 0),
       COALESCE(sum(r.duration_ms) FILTER (WHERE r.obscured = 'slate'), 0),
       COALESCE(sum(r.duration_ms) FILTER (WHERE r.obscured = 'hidden'), 0),
       min(r.ended_at) FILTER (WHERE r.obscured = 'none'),
       max(r.ended_at) FILTER (WHERE r.obscured = 'none'),
       count(*) FILTER (WHERE r.obscured = 'none' AND r.time_uncertain)
FROM public.play_record r
GROUP BY 1, 2, 3, 4, 5;

INSERT INTO public.play_day
  (org_id, display_id, starts_at, media_id, app_id, plays, on_screen_ms, emergency_ms, slate_ms,
  hidden_ms, first_ended_at, last_ended_at, uncertain_records)
SELECT q.org_id, q.display_id,
       date_bin('1 day', q.starts_at, timestamptz '1970-01-01 00:00:00+00'),
       q.media_id, q.app_id, sum(q.plays), sum(q.on_screen_ms), sum(q.emergency_ms),
       sum(q.slate_ms), sum(q.hidden_ms), min(q.first_ended_at), max(q.last_ended_at),
       sum(q.uncertain_records)
FROM public.play_quarter q
GROUP BY 1, 2, 3, 4, 5;

RESET ROLE;
REVOKE SELECT (org_id, display_id, media_id, app_id, ended_at, duration_ms, plays, obscured,
              time_uncertain)
  ON public.play_record FROM tinnox_definer;

-- ------------------------------------------------------- 5. indexes and foreign keys

-- After the backfill, which is far quicker into a table without them.
-- The key of the upsert and the report's own index: it carries every figure, so a report reads the
-- index alone. NULLS NOT DISTINCT because one of the two item columns is always NULL.
CREATE UNIQUE INDEX play_quarter_key
  ON public.play_quarter (org_id, display_id, starts_at, media_id, app_id)
  INCLUDE (plays, on_screen_ms, emergency_ms, slate_ms, hidden_ms, first_ended_at, last_ended_at,
           uncertain_records)
  NULLS NOT DISTINCT;
-- The purge.
CREATE INDEX play_quarter_starts_idx ON public.play_quarter (starts_at);
ALTER TABLE public.play_quarter
  ADD CONSTRAINT play_quarter_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.organization (id),
  ADD CONSTRAINT play_quarter_display_fk FOREIGN KEY (display_id, org_id)
    REFERENCES public.display (id, org_id);

-- The key of the upsert and the report's own index: it carries every figure, so a report reads the
-- index alone. NULLS NOT DISTINCT because one of the two item columns is always NULL.
CREATE UNIQUE INDEX play_day_key
  ON public.play_day (org_id, display_id, starts_at, media_id, app_id)
  INCLUDE (plays, on_screen_ms, emergency_ms, slate_ms, hidden_ms, first_ended_at, last_ended_at,
           uncertain_records)
  NULLS NOT DISTINCT;
-- The purge.
CREATE INDEX play_day_starts_idx ON public.play_day (starts_at);
ALTER TABLE public.play_day
  ADD CONSTRAINT play_day_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.organization (id),
  ADD CONSTRAINT play_day_display_fk FOREIGN KEY (display_id, org_id)
    REFERENCES public.display (id, org_id);
