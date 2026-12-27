-- 0039: each screen's sound setting (CMS-242; section 1 of docs/sound-on-screens-design.md).
-- Michael agreed to these columns and this grant on 27 December 2026. Every earlier file is
-- unchanged.
--
--   1. display.sound_muted: whether the screen's videos play without sound. True for every screen,
--      stored and new: a screen is silent until somebody turns its sound on.
--   2. display.sound_volume: 0 to 100, the level its sound has when it is on (SoundVolumeSchema of
--      packages/contracts/src/display.ts). It keeps its value while the screen is muted.
--
-- Nothing sends them to a player yet: every screen still plays without sound.
--
-- Grants: UPDATE of the two columns to tinnox_app. display is granted column by column (0005,
-- 0006); its SELECT and INSERT are table-wide, so they cover the new columns already.
--
-- Locks: ACCESS EXCLUSIVE on display until commit, while the check reads each screen once. No
-- rewrite: both defaults are constants. Reads and heartbeats of screens wait for that moment. An
-- API from before 0039 names its columns, so it keeps working; migrate, then start the new API.

ALTER TABLE public.display
  ADD COLUMN sound_muted  boolean  NOT NULL DEFAULT true,
  ADD COLUMN sound_volume smallint NOT NULL DEFAULT 50,
  ADD CONSTRAINT display_sound_volume_range CHECK (sound_volume BETWEEN 0 AND 100);

GRANT UPDATE (sound_muted, sound_volume) ON public.display TO tinnox_app;
