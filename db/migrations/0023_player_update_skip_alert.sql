-- 0023: the update alert may remember a skipped release (CMS-82, DEC-47;
-- docs/linux-player-update-design.md section 17.7). Every earlier file is unchanged.
--
-- A Linux player whose image lacks a feature a release needs skips that release and reports it
-- in its heartbeat's version string with the letter n ("player-device/0.5.0 r13 n14"). The alert
-- check stores the result it raised an alert for in display_update.alerted_result (0018), whose
-- CHECK took only f, d, x and e. This file adds n to it and changes nothing else: no row, no
-- column, no grant, no policy and no function.
--
-- Every value the old CHECK passed passes the new one, so no existing row can fail it. The API
-- that claims "n14" must start after this file is applied (infra/deploy/release.sh migrates
-- first): against the old CHECK its claim would fail an organisation's whole update-claim
-- transaction at every run. The other order is safe: an API that does not know n reads such a
-- version string as no result and claims nothing.
--
-- Locks: ACCESS EXCLUSIVE on display_update while the new check reads its rows: one row per
-- assigned display, no rewrite and no index built. The alert check, the player-update tool and
-- a player's request for its update pointer (apps/api/src/routes/player.ts) read or write the
-- table and wait for that moment.

ALTER TABLE public.display_update
  DROP CONSTRAINT display_update_alerted_shape,
  -- Written IS TRUE over an IS NULL test, so it is never NULL (0008), as in 0018.
  ADD CONSTRAINT display_update_alerted_shape CHECK (
    (alerted_result IS NULL OR alerted_result ~ '^[fdxen][1-9][0-9]{0,14}$') IS TRUE
  );
