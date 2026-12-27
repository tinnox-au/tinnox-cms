-- 0037: an event of a schedule may have a first and a last day (CMS-199; section 5 of
-- docs/portal-v2/schedule-event-dates.md). Michael approved this file's outline on
-- 26 December 2026. Every earlier file is unchanged.
--
--   1. schedule_event: start_date and end_date, days on the wall calendar of each screen's site,
--      both included, NULL for no limit on that side. They name the day an event starts, as days
--      does (ScheduleEventInputSchema of packages/contracts/src/schedule.ts).
--   2. schedule_event_dates_order: the last day is not before the first.
--   3. schedule_event_dates_year: the years 1000 to 9999, which LocalDateSchema and every reader
--      (to_char ... 'YYYY', the manifest) take; 'infinity' is outside them.
--
-- A NULL passes both checks, as meant. The second judges each column by itself, so it refuses a
-- wrong year beside a NULL too: NULL AND false is false.
--
-- The way back is a new commit, never an older one (the runner has no down step), and that commit
-- must know these columns while any event has a date: without them the next push sends the event
-- as a weekly one, and a save of its schedule, which replaces every event, deletes the dates.
--
-- Grants: none new. tinnox_app has SELECT, INSERT and DELETE on the whole table and no UPDATE
-- (0009), and the tenant policy is per row.
--
-- Locks: ACCESS EXCLUSIVE on schedule_event until commit, while the checks read each event once
-- (at most 50 for each schedule). No rewrite and no index: the columns have no default. Reads and
-- saves of schedules, the push plan, pushes and the delete of a playlist wait for that moment. An
-- API from before 0037 names its columns, so it keeps working; migrate, then start the new API.

ALTER TABLE public.schedule_event
  ADD COLUMN start_date date,
  ADD COLUMN end_date date,
  ADD CONSTRAINT schedule_event_dates_order CHECK (start_date <= end_date),
  ADD CONSTRAINT schedule_event_dates_year CHECK (
    start_date BETWEEN '1000-01-01' AND '9999-12-31'
    AND end_date BETWEEN '1000-01-01' AND '9999-12-31'
  );
