-- 0034: members close paths, lifts, stairs and doors of a wayfinding map (step 5.2 of
-- docs/wayfinding-plan.md, section 6.2: "Members (map.write), from phase 5"). Every earlier file
-- is unchanged.
--
-- 0027 made wayfinding_closure with its checks, its guard, its forced tenant policy and SELECT
-- for tinnox_app, and left the writes to the routes that need them. This file brings those
-- grants and nothing else: no table, column, check, index, function or policy changes, and no
-- row does.
--
-- Grants, each with the statement that needs it (apps/api/src/routes/wayfinding-closures.ts).
-- tinnox_app:
--   wayfinding_closure
--     INSERT (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at,
--       created_by): adding a closure. Not id or created_at, which the database gives, and not
--       the clearing pair: no closure is born cleared.
--     UPDATE (cleared_at, cleared_by): ending one before its time. Nothing else of a closure
--       ever changes, so what the audit row of its making says stays true: a closure cannot be
--       widened, moved to another map or lengthened, only ended, and a new one made.
--   No DELETE: a closure keeps its row.
-- tinnox_definer: nothing, as before. No sec.* function is added or changed.
--
-- Held by the application, not here (0027 says the same): that the references name paths and
-- connectors of the published public document, that the map is not deleted, how many closures a
-- map may have open, how long and how far ahead one may be, and that a closure which cuts places
-- off was confirmed.
--
-- Locks: none that a reader or a writer of wayfinding_closure waits for. A column GRANT writes
-- the table's catalogue rows alone; the table is neither read nor rewritten. An API from before
-- 0034 keeps working: it only reads the table. So migrate, then start the new API; before the
-- migration its two closure writes would answer 500 and change nothing.

GRANT INSERT (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
  ON public.wayfinding_closure TO tinnox_app;
GRANT UPDATE (cleared_at, cleared_by) ON public.wayfinding_closure TO tinnox_app;
