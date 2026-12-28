-- 0041: an event of a schedule shows a playlist or a layout (CMS-203; section 4.2 of
-- docs/portal-v2/schedule-layouts.md, "migration B"). Michael approved this file's outline on
-- 27 December 2026 ("Yes, go ahead"); its number is assigned at merge. Every earlier file is
-- unchanged.
--
--   1. schedule_event.playlist_id may be NULL, and schedule_event.layout_id is new: the layout
--      the event shows instead of a playlist.
--   2. schedule_event_one_content: exactly one of the two is set. num_nonnulls never yields NULL,
--      so the check cannot pass on one. Every existing row has a playlist and no layout.
--   3. schedule_event_layout_fk, on (layout_id, org_id) against layout's UNIQUE (id, org_id)
--      (0011): an event can only name a layout of its own organisation. PostgreSQL checks a
--      foreign key without row-level security, so a key on the id alone would tell one
--      organisation that another's id exists. It has no ON DELETE action: a layout that an event
--      names cannot be deleted. A layout is deleted for real (no deleted_at), so there is no
--      "deleted" state for a trigger to guard.
--   4. schedule_event_layout_idx: the schedules that name a given layout (its count in the
--      layouts list, the refusal of its delete, the foreign key's own check on that delete).
--
-- With the default MATCH SIMPLE a foreign key is not checked while one of its columns is NULL: an
-- event with a layout skips schedule_event_playlist_fk, one with a playlist skips the new key.
-- schedule_event_playlist_guard (0009) looks the playlist up by id and acts only when it finds a
-- deleted one, so a NULL id passes. playlist_delete_guard (0011) compares ids, so a NULL matches
-- nothing. Neither changes.
--
-- The way back is a new commit, never an older one (the runner has no down step, and it refuses
-- a bundle that lacks this file): an API from before 0041 reads an event without a playlist as
-- "no event", so a push would send the schedule without it, and a save would delete it.
--
-- Grants: none new. tinnox_app has SELECT, INSERT and DELETE on the whole table and no UPDATE
-- (0009), and the tenant policy is per row.
--
-- Locks: ACCESS EXCLUSIVE on schedule_event until commit, and SHARE ROW EXCLUSIVE on layout for
-- the new key, while the check and the key read each event once (at most 50 for each schedule).
-- No rewrite: the new column has no default. The index is built in the same transaction, on a
-- small table (CONCURRENTLY is not allowed in a migration). Reads and saves of schedules, the
-- push plan, pushes, the delete of a playlist and a save or a delete of a layout wait for that
-- moment. A read of layouts waits only in an API that counts their schedules, which this
-- release's does (a read and a row lock do not conflict with SHARE ROW EXCLUSIVE). This file
-- locks schedule_event and layout only, never schedule: the API takes schedule first, and the
-- other order in one transaction could deadlock with a running save. Migrate, then start the new
-- API; run it while the API is idle, which the release does by itself.

ALTER TABLE public.schedule_event
  ALTER COLUMN playlist_id DROP NOT NULL,
  ADD COLUMN layout_id uuid,
  ADD CONSTRAINT schedule_event_one_content CHECK (num_nonnulls(playlist_id, layout_id) = 1),
  ADD CONSTRAINT schedule_event_layout_fk FOREIGN KEY (layout_id, org_id)
    REFERENCES public.layout (id, org_id);
CREATE INDEX schedule_event_layout_idx ON public.schedule_event (layout_id)
  WHERE layout_id IS NOT NULL;
