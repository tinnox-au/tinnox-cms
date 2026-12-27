-- 0039: what the server remembers about the runs of a display's player, so that a copied player is
-- noticed (docs/licence-copied-players-design.md section 6.3 and item 3 of section 8, which Michael
-- approved on 18 December 2026: "Approve all"). Every earlier file is unchanged.
--
--   1. display_delivery: eight columns, all for the registration in reporting_registration_id.
--   2. One partial index, for the job that records each episode.
--
-- A player page draws a random run id when it starts and sends it in heartbeat version 3. A run that
-- comes back after another run reported is a return, and ten returns within ten minutes mean that
-- copies of one player are reporting. The rule is reduceRuns (packages/domain/src/copy-detection.ts);
-- the database holds its state and the bounds below.
--
--   recent_runs            the runs seen, newest first; a NULL element is a report without a run
--   recent_runs_at         the server's time of each run's latest report, in the same order
--   run_returns            the returns counted in the current window
--   run_returns_since      the start of that window
--   copies_first_seen_at   the start of the latest episode of copies
--   copies_last_seen_at    the latest time copies were seen in it
--   copies_recorded_for    the copies_first_seen_at of the episode the copy_episodes job recorded
--   copies_alerted_for     the copies_first_seen_at of the episode the customer was told of; nothing
--                          writes it before step 2 of the design
--
-- The heartbeat route writes them, and clears them all when another registration reports. They are
-- telemetry, as the rest of the row is: the heartbeat writes no audit row (D3), and a run is the
-- player's word, not proof.
--
-- Grants: none new. tinnox_app holds SELECT, INSERT and UPDATE on the whole table (0001), and the
-- policy of 0001 is per row, so both cover the columns.
--
-- Migrate first, then start the API that names the columns. An API from before 0039 keeps working: it
-- names its columns, so it leaves these alone. It must not run again once the new API has written:
-- when a screen is paired again it would store the new registration and keep the old one's runs.
--
-- Locks: ACCESS EXCLUSIVE on display_delivery until commit. Every read and write of it waits: the
-- heartbeat, the player's manifest and media routes, publishing, the alert check and the screens
-- list. No rewrite: seven columns are nullable with no default, and the default of run_returns is a
-- constant. The two checks are read in one pass over the table and the index in another,
-- one row for each screen, and every row passes. On an idle system this is milliseconds. If a long transaction holds
-- the table, this file waits up to the runner's lock_timeout (30 s) and then fails, and everything
-- on the table queues behind it for that time: run it while the API is quiet.

-- ------------------------------------------------------------------ 1. the columns

ALTER TABLE public.display_delivery
  ADD COLUMN recent_runs          uuid[],
  ADD COLUMN recent_runs_at       timestamptz[],
  ADD COLUMN run_returns          smallint NOT NULL DEFAULT 0,
  ADD COLUMN run_returns_since    timestamptz,
  ADD COLUMN copies_first_seen_at timestamptz,
  ADD COLUMN copies_last_seen_at  timestamptz,
  ADD COLUMN copies_recorded_for  timestamptz,
  ADD COLUMN copies_alerted_for   timestamptz,
  -- Both lists or neither, one time for each run, and at most 16 runs (RECENT_RUNS_MAX in
  -- packages/domain/src/copy-detection.ts). Written IS TRUE, so one list without the other is
  -- refused, not passed (0008).
  ADD CONSTRAINT display_delivery_recent_runs_shape CHECK (
    ((recent_runs IS NULL AND recent_runs_at IS NULL)
      OR (cardinality(recent_runs) = cardinality(recent_runs_at)
          AND cardinality(recent_runs) <= 16)) IS TRUE
  ),
  ADD CONSTRAINT display_delivery_run_returns_range CHECK (run_returns >= 0);

-- ------------------------------------------------------------------ 2. the index

-- The copy_episodes job reads one organisation's displays that have an episode, about once a
-- minute. Few rows ever have one. A heartbeat changes a column of it only when an
-- episode starts or a new registration ends one, so the index does not stop its update being
-- heap-only.
CREATE INDEX display_delivery_copies_idx ON public.display_delivery (org_id)
  WHERE copies_first_seen_at IS NOT NULL;
