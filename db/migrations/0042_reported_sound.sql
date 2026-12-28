-- 0042: what a screen's player says of its sound (CMS-242; section 3 of
-- docs/sound-on-screens-design.md). Michael agreed to this column on 27 December 2026. Every earlier
-- file is unchanged.
--
--   display_delivery.reported_sound: on, muted or blocked (REPORTED_SOUNDS of
--   packages/contracts/src/player.ts), from the last stored report. NULL until a player sends
--   heartbeat version 4, and again once it reports in an older version.
--
-- It is the player's word, as the rest of the row is: it does not say that anybody hears the screen.
-- The heartbeat writes it with the report, with no audit row (D3).
--
-- The check is the closed list alone, not tied to reported_schema_version. An API from before 0042
-- names its columns, so it would leave an old value here beside an older version; a check on the pair
-- would then refuse every heartbeat of that screen. The API reads the value only beside version 4 or
-- later (reportedStateOf, apps/api/src/display-state.ts).
--
-- Grants: none new. tinnox_app holds SELECT, INSERT and UPDATE on the whole table (0001), and the
-- policy of 0001 is per row, so both cover the column.
--
-- Locks: ACCESS EXCLUSIVE on display_delivery until commit, while the check reads the table once,
-- one row for each screen. Every read and write of it waits: the heartbeat, the player's manifest and
-- media routes, publishing, the alert check and the screens list among them. No rewrite: the column
-- is nullable with no default. On an idle system this is milliseconds. If a long transaction holds
-- the table, this file waits up to the runner's lock_timeout (30 s) and then fails, and everything on
-- the table queues behind it for that time: run it with the API stopped, as infra/deploy/release.sh
-- does. Migrate first, then start the API that names the column.

ALTER TABLE public.display_delivery
  ADD COLUMN reported_sound text,
  ADD CONSTRAINT display_delivery_reported_sound_known
    CHECK (reported_sound IN ('on', 'muted', 'blocked'));
