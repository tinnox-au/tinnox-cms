# Layouts in schedules (CMS-203)

Status: **decided by Michael on 27 December 2026** ("Yes, go ahead", to a list that carried each decision of section 9 with its recommendation). Section 9 records what that settles. Section 10 says what an independent check changed, section 11 what four judges changed after it, section 12 what the build of the base found, section 13 what the build of the events pull request found, and section 14 what nobody has run. The base (steps 1 to 5) is being built; the switch stays off.

Today an event of a schedule names a playlist, and so does the schedule's default. This lets an event, and later the default, show a **layout** instead: the screen is split into zones for that time, and goes back to what comes next when the event ends. The screen decides by itself, also when it is offline.

**Built on:** branch `claude/schedule-event-dates-editor` at `2e868f96` (pull requests 374 and 375), which brings manifest version 8, migrations 0036 and 0037 and `MANIFEST_V8_ENABLED`. Every path and claim about code below was read there, not on `main`. The design was written without running anything; what the build has run since is in each pull request.

**Words.** A _run_ is one playlist's items as they lie in the manifest's flat `assets` list. A _scene_ is what fills the screen at one moment: one playlist, or one layout with its zones.

**Assumptions.** Each is a guess that the design leans on. If one is wrong, say so before building.

1. A layout in an event is a layout of the library, the same object a screen can have assigned. No "layout only for this event".
2. A zone keeps naming one playlist. A zone does not get a schedule of its own.
3. A yearly repeat is not part of this. The 26 December note said a later version could carry it; nobody has asked for it.
4. Production is not live, so no customer screen is hurt by the order of the steps.

## 1. What a user can do, and what plays when

In the schedule editor each event has a choice, **Playlist** or **Layout**, and then a picker for one of them. The default gets the same choice in a later step (decision 1). Everything else about an event stays: days, start, end, first day, last day, the order of the list.

**The rule, in one sentence.** Events are checked from the top; the first one that covers the moment and has something to show wins, and its playlist or its layout fills the screen; otherwise the default does.

`eventCovers` in `packages/contracts/src/schedule.ts` stays the one place that says whether an event covers a moment. It is not changed. What an event shows is not its business.

| Case | What happens |
|---|---|
| Priority | The order of the list, as today. Overlapping events are allowed |
| Days, times, past midnight | As today. 22:00 to 02:00 belongs to the day it starts |
| First and last day | As in `schedule-event-dates.md`: they name the day a run starts |
| "Has something to show", for a playlist | As today: at least one item may be shown now (its availability window), and the playlist did not just fail as a whole |
| "Has something to show", for a layout | The same test on the layout's **main zone** only. The main zone speaks for the screen. If the main zone has nothing, the event is passed over, even when a band could show something |
| Default | Plays whenever no event wins. A playlist, or with decision 1 a layout |
| The default is a layout and its main zone has nothing to show now | The default is the last resort, so it stays on: its other zones play, the main zone is empty. A layout assigned directly behaves so today |
| Working hours | Outside them the screen shows nothing. With a schedule that holds a layout, **every zone stops on the minute**. This is tighter than a layout assigned directly, where a band checks the hours only between its items |
| A clock more than five minutes behind the publication, or an unknown time zone | The default plays, as today. If the default is a layout, that layout |
| Offline | Nothing changes: every file of every scene is on the screen before the publication is used, and the screen needs no network at the change |
| An ended event | Still travels and is still checked at every push, as today. Its layout's files stay on the screen until the event is removed and pushed |
| A schedule that can only ever show one scene | Sent as that scene, as today: only the default playlist is sent as the playlist, only one layout as the plain layout. No schedule block, so the oldest manifest version that fits. **Scenes are counted, not playlists**: a default playlist P and an event with a layout whose zones all play P are two scenes |

**The change-over** (decision 7). The main zone decides the moment, for the whole screen.

- A picture, an app or a web page in the main zone ends on the minute, as it does in a schedule today. A video in the main zone is never cut, as today: the change waits for its end, at most the video's length.
- The main zone then prepares its first item of the new scene off the screen. **The screen changes when that item is shown:** in the same step the old other zones are removed, the main zone takes its new box, and then the new other zones start.
- If that first item cannot be shown, the old scene stays whole, as the last good item stays today. The loop tries the scene's next item. If the scene's main playlist fails as a whole, the scene is passed over (3.3) and the old scene was never touched.
- Something playing in another zone is cut at the change, a video too. Every other zone of the old scene is removed, also one that has the same number in the new scene.
- When the old and the new scene are the same layout, or the same playlist on the whole screen, nothing restarts. Two events in a row with the same layout play through.
- When only the main zone's playlist is the same, it carries on at its next item in its new box. The other zones start at their first item.
- A playlist that comes on starts at its first item (or a new shuffle), as today. There is no resume.
- For web pages (3.4): while the main zone prepares a web page of the new scene, a zone of the old scene that plays web pages is **held**. It keeps the page it shows, drops the one it loaded ahead and starts nothing new. So the old scene still looks whole, and at most two web pages are alive at any moment, as today.

- One more, found in the build: an app, a web page and a map are laid out in their box before they are ready, as they are today. So when the first item of the new scene is one of those, the main zone's box takes its new rectangle while the item loads, with the old item in it, and the other zones still change at the reveal. A picture or a video changes its box and the zones in one step. A change of publication behaves the same way today.

Two effects a person will see: a video in another zone is cut at the change, and a video in the main zone delays the change by up to its own length.

This is new behaviour in the player, not something it does today (section 10, finding 2).

**What a layout in an event is not.** It does not change the screen's assignment. The screen still has one schedule assigned. A layout that a schedule uses can be edited; the edit reaches a screen at the next push, like every edit.

## 2. The manifest

### 2.1 Options

| Option | For | Against |
|---|---|---|
| **A. Layouts by index in the schedule block** (recommended) | `assets` stays one flat list. A playlist used in three events and two zones is sent once. Events stay small. The parts that exist today (`schedule.playlists`, `ManifestZoneSchema`'s rectangle) keep their meaning | A new version, 9. The player learns to change the zones while a publication stays the same |
| B. Zones inside each event | Easy to read: an event holds its own zones and counts | A layout used by five events is written five times, and so are its items, which count towards the 200. `schedule.playlists` would no longer be the list of runs |
| C. One small manifest per scene inside the publication | Each scene is a whole document a player already knows | `assets` is no longer flat. The 0004 guard on `publication_asset`, the signed media links, staging and the play records all count positions in one list. All of them would change |
| D. No manifest change: the server publishes again at each edge | No player work | A screen that is offline at the edge shows the wrong thing. Publications nobody asked for. Refused for dates for the same reason |
| E. The other way round: a layout whose zones each have a schedule | Good for "the band changes at noon" | It cannot change the split itself, which is what was asked. It could be added later beside A; nothing here blocks it |

### 2.2 Version 9

Version 9 is version 8 with a wider `schedule` block. Nothing else changes: the items, `zones` at the top (a screen with a layout assigned and no schedule), the header.

```jsonc
"schedule": {
  // As in versions 4 to 8: consecutive runs of `assets`. Each playlist once, in first-use order.
  // [0] is the default's run: the default playlist, or the main zone of the default layout.
  "playlists": [ { "count": 3, "transition": "cut", "shuffle": false }, ... ],

  // New. Each layout once. Absent when the schedule block names no layout; never empty.
  "layouts": [
    { "zones": [                      // 2 to 4, [0] is the main zone
        { "rect": { "x": 0, "y": 0, "width": 1920, "height": 900 }, "playlist": 1 },
        { "rect": { "x": 0, "y": 900, "width": 1920, "height": 180 }, "playlist": 2 }
    ] }
  ],

  // New, optional. Absent: playlists[0] fills the screen when no event wins.
  "defaultLayout": 0,

  // As in version 8, but each event has exactly one of `playlist` or `layout`.
  "events": [
    { "layout": 0, "days": [...], "start": "09:00", "end": "17:00", "startDate": null, "endDate": null },
    { "playlist": 3, "days": [...], "start": "12:00", "end": "13:00", "startDate": null, "endDate": null }
  ]
}
```

What the schema checks, on top of version 8's checks:

- An event has `playlist` or `layout`, never both and never neither. Both are indexes in range.
- A zone's `playlist` is an index into `playlists`. A zone's `rect` lies inside the content rectangle, and the zones of one layout do not overlap: the checks of version 5, once for each layout. Two zones of one layout may name the same run.
- With `defaultLayout`, that layout's main zone names run 0. So "run 0 is what the screen falls back to" and "the top-level `transition` and `shuffle` are run 0's" hold as they do today.
- **Nothing unused.** Every layout is named by an event or by `defaultLayout`. Every run is run 0, or named by an event or a zone. So a screen downloads no file it can never show.
- Sizes: at most 51 layouts (50 events and the default), at most 204 runs (51 layouts of 4 zones). So version 9 has an event schema of its own: version 8's caps an event's `playlist` index at 50. The item total and the bytes keep their caps (section 5.6); a run holds at least one item, so the browser route's 200 items also mean at most 200 runs there.
- No layout id, no layout name, no zone name, no schedule id. A player reads none of them, as today.

A version 9 document still has a `schedule` or top-level `zones`, never both.

**The items of version 9 are version 8's**, the same schema object. This design adds no item kind. See 2.5 for what that means for CMS-3.

### 2.3 When the server writes it

Only when the schedule block it sends names a layout. One new line at the top of `manifestVersionFor` (`packages/domain/src/manifest.ts`): 9 when the draft's schedule has at least one layout. Everything else falls through to the rules of today.

So these still get the version they get today:

- a schedule whose events and default are all playlists (4, 6, 7 or 8);
- a screen with a layout assigned directly (5 to 8);
- a schedule that collapses to one scene (section 1): the playlist's or the plain layout's version.

### 2.4 Versions 1 to 8 stay byte for byte: the argument

1. **The schemas.** `ManifestV1Schema` to `ManifestV8Schema` are separate objects in `packages/contracts/src/manifest.ts`. Version 9 is a new object beside them. The pieces it shares are only read: the header (`manifestV2Object`), the items (`ManifestItemV8Schema`), the run (`ManifestSchedulePlaylistSchema`) and the rectangle. Its schedule block is a new schema; `ManifestScheduleV8Schema` is strict and is not edited, so a version 8 document can never carry `layouts`.
2. **The choice.** `manifestVersionFor` returns 9 only when the draft's schedule holds a layout. A draft gets one only from a stored event or default that names a layout. Before the migrations of section 4 no such row can exist. So for every draft that can be made today the function returns what it returned before.
3. **The writer.** `buildManifest` writes `layouts`, `defaultLayout` and an event's `layout` only when the version is 9. One existing line changes: the dates of an event are written "from version 8 on", not "in version 8 only" (today an exact `===` test). For version 8 that is the same output.
4. **The self-check.** `buildManifest` already parses what it built against the schema of its version and throws if it differs. A stray key in a version 4 to 8 document would fail there, in every test that builds one.
5. **The planner.** `planSchedulePublication` counts scenes where it counts playlists today (5.4). For a schedule without a layout the two counts are the same number, so its result is the same.
6. **The test that holds it.** `packages/domain/src/manifest-unchanged.test.ts` keeps SHA-256 digests of built documents of versions 1 to 7, recorded from the code before version 8. CMS-200 added the digests of seven version 8 documents (dated events, a styled text on its own, in a schedule and in zones, and both together), recorded from the code **before** this change. This change touches none of them, old or new.

The player side has the same shape of argument. `manifestPlaylists`, `manifestZones` and `playableIndexes` get new branches for version 9, and their existing branches are not edited. One trap: `manifestZones` ends with "anything that is not version 5 is one view" (`manifest.ts:873`). A version 9 document with top-level `zones` would fall into that line and play every zone's items as one full-screen list. Step 1 must give version 9 the same zones branch versions 6 to 8 have, with a test. The player's own tests of versions 1 to 8 must pass unchanged.

### 2.5 Version 9 and the weather and RSS apps (CMS-3)

A sister session designs apps that use outside data (weather, feeds). Its two app types also need a new version. One rule, the same in both documents (decision 3):

**The deciding moment** is the cut of the Linux release that reads version 9, which is the merge of the Linux pull request of step 13. That is the only moment that freezes a stored format.

**CMS-3 shares version 9 only if** its manifest part is on `main` at that moment: the contract with both app types, version 8's frozen app item, and both apps drawn in the player from fixture data. Its data fetcher is not part of the condition. Otherwise CMS-3 takes version 10, at the cost of one more Linux release under the order of decision 6 (not two). **Layouts in schedules never wait for it.**

**This design owns the base:** the version 9 schema, migration A (4.1, the only file that changes `publication_manifest_shape` for version 9) and the release switch `MANIFEST_V9_ENABLED` (5.3).

| Shared, if CMS-3 shares | Never shared |
|---|---|
| The number 9 | CMS-3's own security switches and its organisation feature |
| Migration A | CMS-3's own migration, which has no statement on `publication` |
| The release switch `MANIFEST_V9_ENABLED` | Refusal codes, save rules, the conditions in the version choice |
| The Linux stored-state level | Security reviews |

- **The release switch is never the only gate for a weather or feed item.** It says "this fleet reads version 9" and nothing more. CMS-3 adds a test that, with version 9 on and its own switch off, such an item is refused at save and at push.
- **Each feature has its own readable refusal under the switch** (5.3). With the switch off, a push that would need version 9 because of a layout answers this design's refusal; one that would need it because of a weather app answers CMS-3's. The line in `createPublication` is the backstop behind both, never what a person should see.
- **Version 8's app item must be frozen before a new app type exists.** Today version 8 uses the live app item. A new type would reach version 8 documents, and released players would call them malformed. The pull request of CMS-3 that adds a type first gives version 8 a frozen copy, as the version 8 base did for 7. CMS-200's last part made version 8 final, so that copy can be made now. This design adds no item, so it needs no freeze.
- A yearly repeat (assumption 3) is not part of version 9. If it is ever wanted, it is version 10.

## 3. The player

The Linux device runs the same page as a browser screen (`apps/player-web`), with a supervisor that keeps its state. So there is one player to change, and one stored format to release twice.

### 3.1 One rule, four parts

| Part | What it does | Where |
|---|---|---|
| **The scene rule** | A pure function: for a manifest, a moment and the scenes that just failed, it gives the scene on air (the default, an event's playlist, an event's layout, or none outside working hours), the run the main zone plays, and the indexes that may be shown. It calls `eventCovers`. `playableIndexes` becomes its answer for the main zone | `apps/player-web/src/core/time-rules.ts` |
| **The main loop** | Keeps reading the **whole** manifest, so its index stays an index in the flat list and the heartbeat needs no change. Asks the rule at every item boundary and, while a picture is held, on every minute, as today. New: it also ends a held picture when the scene changes, not only when its own playlist does | `core/playback.ts` |
| **The session** | Carries the chosen scene from the main loop to the zone set and to the main zone's presenter: the main zone's box is the scene's, not the manifest's content rectangle. It runs the change at the moment the main zone's item is shown (section 1) | `core/session.ts` |
| **The zone set** | Is told the scene. When the scene changes it removes every other zone and starts the new ones, each with a plain view of its run and the run's place in the flat list | `core/zones.ts` |

Today the zone set learns of a publication inside the main loop's read, before the loop has chosen anything, and it changes nothing while the publication id stays the same (`session.ts`, `zones.ts`). So the hand-over from the main loop's choice to the zone set is new, and it is the hard part of the build. The loops of zones 1 and up stay simple: each plays a flat view of one run in one rectangle and knows nothing of schedules.

The diagnostics overlay has a row "Schedule picks" that prints a playlist number (`apps/player-web/src/app.ts`). It reads the scene rule after this and says "layout 2" where that is the answer.

### 3.2 Which zone speaks for the screen

The main zone of the scene on air: zone 0, the session's main loop. As today it gives the heartbeat its item (`activeItemIndex`, an index in the flat list), the status, the fault slate and "this publication is on air". With a playlist on the whole screen, that playlist is zone 0.

### 3.3 Failures

- The main zone's playlist fails as a whole (every item of a round): **that scene** is passed over for five minutes, and the next event or the default plays. Today the key is the run, and run 0 is never passed over (`time-rules.ts`). With layouts the key is the scene, because an event's layout may have the default playlist as its main zone; only the default scene is never passed over. For a document without layouts the two keys name the same thing.
- Another zone's playlist fails as a whole: that zone goes empty and the rest of the layout plays on, as in a layout today.
- The default fails as a whole: the screen is cleared and says so, as today. The other zones of an event that ended, or of a replaced publication, are removed then too. If the default is a layout its other zones play on under the notice, as in a layout assigned to the screen.
- **A turn with no data to show** (one rule, shared with the CMS-3 design). A weather or feed app whose data is missing or too old hides: its turn is skipped. For the rule above, a skipped turn counts as a failed item. So a scene whose main playlist holds only such apps, all without data, is passed over for five minutes and the next event or the default plays, instead of one colour for the length of the event. The default scene is the last resort and keeps the app's own background colour. In another zone a hidden app leaves that zone's colour, as CMS-3 says. The scene side is there already: the loop counts every item that cannot be shown, and the count is kept for each scene. So CMS-3's app must report "no data" as an item that cannot be shown, not as a shown item; CMS-3 builds that, with a player test of an event that holds only a weather app without data. The portal's warning for such a scene is CMS-3's.

### 3.4 Video and memory on a Pi

- **Video.** No new rule. A layout may hold video in every zone today; the portal shows a note and the code a `shortcut` (`packages/domain/src/capability.ts`). Several videos at once on a Pi are still untested (stage B question 6, "until DEC-22 test T1"). This design shows at most one layout at a time. At a change-over the old scene stays whole while the main zone prepares one item, so for that moment there is one more decoder than a single layout has.
- **Web pages.** Per layout, at most one zone may hold web pages, as today. A web page is loaded a short time ahead of its turn. **At most two web pages are alive at any moment, as today.** Two rules hold that. The main loop does not load ahead across a change of scene that has a layout on either side; between two playlists on the whole screen it loads the next page ahead as it always did, so versions 6 to 8 behave as before. And without a rule a change-over could have three alive for the time one item takes to appear: the old zone's page, the page that zone loaded ahead, and the new main zone's first item if it is a web page. So in exactly that case (the main zone prepares a web page of the new scene and another zone of the old scene plays web pages) that zone is held: its loop stops, the page it shows stays on the screen, and the page it loaded ahead is dropped. When the main zone has shown its page, the zone goes with the old scene. When the page cannot be shown, the zone plays on from the first item of its playlist: it starts again, it does not go on where it stopped. Two things follow, both open (section 12): the zone loads its first page anew, so a zone whose own page hangs as well loses that page up to one turn earlier than it would have; and a zone that holds a web page is held whatever it shows at that moment, so a video in it can end and stand on its last frame until the main zone has shown or failed. A page that hangs takes fifteen seconds to fail, so removing the zone instead would have left its box black for the whole failing round and again at every retry, five minutes apart (the second review's finding). A held zone writes no play record for the time it is held. Three at once may be allowed later, only after a Pi was measured and Michael has seen the figures. Step 4 holds the count with a test.
- **Frame or second browser.** On the device a web page on the whole screen may use the second browser; in a layout it runs in a frame. With scenes one web item can be both, at different times. The mode is chosen for the scene the item is shown in. Step 4 holds this with a test.
- **Maps.** Per layout, at most one zone may hold a Wayfinding app, as today.

### 3.5 Staging, offline, storage

Nothing changes. The flat list names every file of every scene. The player downloads and checks all of them before it uses the publication. The storage total counts each file once. Garbage collection keeps every file of the active manifest (`core/staging.ts`), so scenes need nothing there. A screen with a schedule of many layouts stores more than one with a single layout; the limit on bytes is the existing one.

### 3.6 Emergency message, licence holding screen

- **Emergency.** The message is drawn on a layer above the stage "with all its zones" (`ui/emergency-layer.ts`), sized from the manifest's own content rectangle, which in version 9 is still the screen's. Scenes change underneath; when the message is cleared the screen shows what plays then. No change.
- **Holding screen.** While a screen is held the server sends a ready-made version 3 document that is never stored (`apps/api/src/holding.ts`). The player takes it as another publication: every zone stops and the one text item shows. After the hold the stored publication is served again. No change. A player too old for version 9 stays on the holding slate after the hold, as the dates document says for version 8.

### 3.7 Play records

A record names the publication, the flat index and the zone (0 to 3). The player keeps doing that: the index is the run's start plus the place in the run, the zone is the zone the item was shown in.

**The server's check must learn version 9.** Today `apps/api/src/player-plays.ts` works out the one zone an index may be in from the stored `zones`. In a version 9 schedule a run can be the main zone in one scene and a band in another. The rule becomes: the zone is accepted when the stored document places that run in that zone in some scene (zone 0 for a playlist on the whole screen). A record that names any other zone is still dropped and counted. Without this change every record from a band of a scheduled layout would be dropped.

The check must not get slower for each record. Today the stored `zones` are read and parsed once for every record of a batch. The schedule block is larger, so it is read once for each publication of a batch, and the table "run, allowed zones" is worked out once.

### 3.8 An older player, and the Linux device

| Player | Version 9 |
|---|---|
| A browser screen with an old page | Reports `manifest_unsupported_version`, keeps its content, retries on its backoff. Its Overview tab says the player is too old. A reload fixes it |
| A browser screen, reloaded after step 4 | Reads, stores and shows it |
| The Linux device before its reading release | Refuses it as unsupported, as the old page does (`DEVICE_STORED_MANIFEST_VERSION`, 7 today) |
| The Linux device, reading release | Still refuses it, but can read a stored record that holds it |
| The Linux device, writing release | Stores and shows it |

**Linux releases** (decision 6). `docs/linux-player-update-design.md` 7.3: a release may write only what the release before it can read. Version 8 has not had its two releases yet. That gives three orders:

| Order | Releases for 8 and 9 together | Cost |
|---|---|---|
| a. Two for version 8, then two for version 9 | 4 | The plain reading of the rule. Slowest |
| **b. The release that writes version 8 also reads version 9** (chosen) | 3 | Reads 8 → writes 8 and reads 9 → writes 9. Each step fits the rule both ways, as releases 0.10.0 and 0.11.0 did (`apps/player-supervisor/src/update/state-level.ts`). Needs version 9 complete on `main` when the second is cut. **So dates on Linux screens wait for version 9 to be complete.** If Michael wants dates there earlier, the second release is cut without reading 9 and the total is four (order a) |
| c. Wait, and read 8 and 9 in one release | 2 | Dates and text styling do not reach a Linux screen until layouts in schedules (and CMS-3, if it shares) are done |

"Complete" means the three pull requests of section 8, and CMS-3's manifest part if it shares (2.5). **The default (steps 11 and 12) lands before the reading release is cut.** Version 9 carries `defaultLayout` either way, so a release cut earlier would freeze a field no server ever wrote. If the default slips, the only other way is Michael's word in writing that the field ships untried, after a hand-made version 9 document with `defaultLayout` has gone through the browser player's end-to-end test.

The Linux pull requests that raise the level (steps 13 and 14) stay separate and last, so a release can be cut from `main` at any time without freezing anything. The total is four when dates are wanted on Linux before version 9 is complete, or when CMS-3 misses the cut and takes version 10. Michael cuts the releases and gives the numbers. This design claims none.

## 4. The database

Three small migrations, each with its own pull request. The coordinating session gives the numbers.

### 4.1 Migration A: a publication may be version 9

`publication_manifest_shape` accepts `schemaVersion` 9. DROP and ADD CONSTRAINT, as 0036: ACCESS EXCLUSIVE on `publication` until commit, each row read once, no rewrite, no grant. It comes with the base pull request of this design and is the only file that changes that constraint for version 9. If CMS-3 shares version 9 it uses this file and adds none on `publication` (2.5). It must be applied before any API runs with the switch on, which the normal deploy does by itself (migrations before start).

### 4.2 Migration B: an event names a playlist or a layout

Outline, not a file:

```sql
ALTER TABLE public.schedule_event
  ALTER COLUMN playlist_id DROP NOT NULL,
  ADD COLUMN layout_id uuid,
  ADD CONSTRAINT schedule_event_one_content CHECK (num_nonnulls(playlist_id, layout_id) = 1),
  ADD CONSTRAINT schedule_event_layout_fk FOREIGN KEY (layout_id, org_id)
    REFERENCES public.layout (id, org_id);
CREATE INDEX schedule_event_layout_idx ON public.schedule_event (layout_id)
  WHERE layout_id IS NOT NULL;
```

No grant: `tinnox_app` has SELECT, INSERT and DELETE on the whole of `schedule_event` and no UPDATE (0009).

### 4.3 Migration C: the default may be a layout (only with decision 1)

```sql
ALTER TABLE public.schedule
  ALTER COLUMN default_playlist_id DROP NOT NULL,
  ADD COLUMN default_layout_id uuid,
  ADD CONSTRAINT schedule_one_default CHECK (num_nonnulls(default_playlist_id, default_layout_id) = 1),
  ADD CONSTRAINT schedule_default_layout_fk FOREIGN KEY (default_layout_id, org_id)
    REFERENCES public.layout (id, org_id);
CREATE INDEX schedule_default_layout_idx ON public.schedule (default_layout_id)
  WHERE default_layout_id IS NOT NULL;
GRANT UPDATE (default_layout_id) ON public.schedule TO tinnox_app;
```

`schedule` is updated column by column, so this needs **one new grant**. It shows as one line in `packages/db/test/catalogue/grants.json`. Nothing for `tinnox_definer`. No `sec.*` function.

### 4.4 What holds, for B and C alike

**Exactly one.** `num_nonnulls(...) = 1` is a CHECK on one row, so the database holds it whatever the API does. Every existing row has a playlist and no layout, so every row passes.

**The same organisation.** The new foreign keys are on `(layout_id, org_id)` against `layout (id, org_id)`, which is already UNIQUE (`0011:23`). A row can only point at a layout of its own organisation. This matters more than it looks: PostgreSQL checks a foreign key without row-level security, so a key on the id alone would tell an organisation that another's id exists. The existing keys to `playlist` are of the same form and stay.

**A null column.** With the default MATCH SIMPLE a foreign key is not checked when one of its columns is null. So an event with a layout skips the playlist key and the other way round. The guard trigger `schedule_playlist_guard` (0009) looks the playlist up by id; with a null id it finds no row and lets the row through. `playlist_delete_guard` compares ids, so a null matches nothing. Neither needs a change.

**What stops a layout in use from being deleted.** A layout is deleted for real, not marked (`apps/api/src/routes/layouts.ts`). The new foreign keys have no ON DELETE action, so the database refuses to delete a layout that an event or a default names (23503). The API checks first and answers 409 `layout_in_use` with the names of up to five schedules, as it does for screens; the foreign key is the last line behind that check. No trigger is needed, because there is no "deleted" state to guard.

**A playlist in use.** Unchanged. A playlist that a zone uses cannot be deleted, whoever uses the layout.

**`publication.playlist_id`.** Stays NOT NULL and keeps its meaning: the default playlist of the schedule, or with a default layout the playlist of its main zone, which is what a layout's publication holds today. No column for the layout: a layout can be deleted and a publication cannot. The audit row carries the schedule's id, as today.

**Row-level security.** No new table. `schedule` and `schedule_event` keep forced row-level security and their tenant policy; a policy is per row, so new columns are covered. The catalogue test pins it.

**The registers a new constraint must be in.** The checks of this repository fail until each is done, and two of them decide behaviour:

- `packages/db/src/constraints.ts` (or `packages/db/test/catalogue/never-mapped.ts` with a reason): a foreign key that is not registered answers 500. The two new keys must be registered for the 409 answers of 5.2 to exist, and the layout delete's own map of answers must name them (today it names only `display_assigned_layout_fk`).
- `tests/integration/twins-registers.ts` and `packages/db/test/catalogue/null-passing-checks.ts`: the new CHECKs, as `display_one_assignment` is there.
- `db/upgrade-tests.json`: an entry with a test that existing events and defaults keep their playlists.

**Locks.** ACCESS EXCLUSIVE on the altered table until commit; SHARE ROW EXCLUSIVE on `layout` for the new key. The CHECK reads each row once. No rewrite: the new column has no default. The index is built in the same transaction on a small table (`CONCURRENTLY` is not allowed in a migration). Reads and saves of schedules and layouts, the push plan and pushes wait for that moment; a wait past the runner's 30 seconds fails the migration and changes nothing. Run each while the API is idle, and say so on its `-- Locks:` line. B and C are separate files, so no file locks `schedule_event` and then `schedule`: the API takes `schedule` first, and the other order in one transaction could deadlock with a running save.

**Order, and the way back.** Migrate, then start the new API. An older API must not run once a layout is stored, because of what it would do:

- After B, with an event that names a layout: the old API reads "no event" from a null `playlist_id` (`loadScheduleDrafts`), so a push sends the schedule without that event. It joins `playlist` to list a schedule's events (`loadScheduleDto`), so the event vanishes from the editor and the next save deletes it.
- After C, with a default that is a layout: the old API's push plan and overview call a string method on the null id (`loadPlaylistDrafts`, fed by `assessDisplays`) and answer 500 for the whole organisation. The schedule itself vanishes from its list, and a screen that has it shows "nothing assigned".

**The normal deploy already refuses an older commit.** `infra/deploy/release.sh` stops the API and runs the migration runner of the release it was given. The runner refuses a database that holds a migration its bundle lacks (`packages/db/src/migrate.ts`, "missing from"; tested in `packages/db/test/migrate.integration.test.ts`), and the API then stays stopped until a newer release succeeds. So releasing an older commit after B or C ends with the API stopped, not with events lost. What is left is a container started by hand outside `release.sh`. The way back is the switch and a new commit, never an older one, as 0037 says for the dates.

The other SQL reader of the two columns, the playlist delete's "used by a schedule" check (`apps/api/src/routes/playlists.ts`), compares ids, so a null matches nothing and it needs no change.

**Lock order in the API.** Every path takes rows in one order: screen, schedule, layout, playlist, media and apps.

| Path | Takes |
|---|---|
| Push | the screen; its schedule FOR SHARE; **the layouts that schedule names** and an assigned layout FOR SHARE; their playlists FOR SHARE; media, apps |
| Direct publish of a playlist | the screen; the playlist; media, apps |
| Save a schedule | the schedule FOR UPDATE; the layouts it names FOR SHARE; the playlists it names FOR SHARE |
| Delete a schedule | the schedule FOR UPDATE; then it reads the screens that use it |
| Save a layout | the layout FOR UPDATE; its playlists FOR SHARE |
| Delete a layout | the layout FOR UPDATE; then it reads who uses it |
| Assign content to a screen | the screen; then the one playlist, schedule or layout it names FOR SHARE. One request names one kind |
| Delete a playlist | the playlist; its guard reads schedules, events and zones without a lock |

No path takes them the other way, so no ring was found on paper. The line in bold is new and easy to forget: without it a push could read a layout half-way through an edit.

## 5. API and push plan

### 5.1 Contracts

No new route. `ROUTE_PERMISSIONS` and the roles do not change.

**With migration B (events):**

- **An event in a request** (`ScheduleEventInputSchema`): `playlistId` and `layoutId`, **both always named**, one of them null. Exactly one is an id. The schedule is replaced as a whole, so a client that does not know `layoutId` is refused instead of turning the event into something else. The dates were done the same way.
- **An event in an answer** (`ScheduleEventDtoSchema`): `playlist` and `layout`, each a reference (id and name) or null.
- **A layout in an answer** (`LayoutDtoSchema`): one new number, how many schedules use it, so the layouts list and the delete dialog can say so.
- **The push plan row** keeps its shape.
- The API's reads of events stop joining `playlist` as a must: `loadScheduleDto` and `loadScheduleDrafts` tell an event from "no event" by its position, not by its playlist.
- One portal reader breaks with this step, not only with the default's: `features/displays/detail/WebPageOnScreenNote.tsx` reads every event's `playlist.id`. It is changed in step 8: it also reads the zones' playlists of every layout the schedule names, and treats a web page in such a zone as one that runs in a frame on the Linux device (RES-129). Without that the note would say nothing about such a page.

**With migration C (the default).** The default playlist is read as "always there" in more places than the schedule routes. All of these change together, and a test must show that a screen whose schedule defaults to a layout still shows that schedule:

- `ScheduleInputSchema`, `ScheduleDtoSchema`, `ScheduleSummaryDtoSchema`: `defaultPlaylistId` and `defaultLayoutId` (both named, one null), `defaultPlaylist` and `defaultLayout`.
- `AssignedScheduleSchema` (`packages/contracts/src/display.ts`): its `defaultPlaylist` is not nullable today.
- `apps/api/src/routes/schedules.ts`: `SCHEDULE_FROM` joins the default playlist as a must. With a null default the schedule would vanish from the list, its GET would answer 404, and a save would roll back.
- `apps/api/src/routes/displays.ts`: the screen's row joins the schedule's default playlist, and `toDisplayDto` answers "no schedule assigned" when it is null.
- `apps/api/src/publishing.ts`: `assessDisplays` (`contentOf`, the list of playlists to load), and the push plan row's `playlist`, which becomes the main zone's playlist of the default layout.
- The audit detail of `schedule.create` and `schedule.update` (`packages/contracts/src/audit.ts`): `defaultPlaylistId` becomes nullable and `defaultLayoutId` is added. Ids only.
- Portal readers of a schedule's default playlist: `lib/assignedContent.ts` ("Remove content" would send nothing), `ContentCard.tsx`, `AssignedPreview.tsx`, `useAssignedPlaylist.ts`, `WebPageOnScreenNote.tsx` (its default part), `SchedulePickerDialog.tsx`, the schedules list, and `lib/auditView.ts`, which reads `defaultPlaylistId` from the audit detail and must also know `defaultLayoutId`.

Open portal tabs are reloaded once after each release, as for every changed strict answer (residual EAX-10).

### 5.2 Refusals

| Case | Answer |
|---|---|
| An event or the default names a layout that this organisation cannot see: never issued, another organisation's, or deleted | 400 `validation_failed`, path `events.3.layoutId` or `defaultLayoutId`, "The layout was not found." One answer for all three |
| Both or neither of playlist and layout | 400 from the schema |
| The switch is off and the save adds a layout to a schedule that holds none | 400 `validation_failed`, each such field named. A schedule that already holds one saves as before, so it can be cleared |
| The schedule was saved meanwhile | 409 `stale`, as today |
| Delete a layout that a schedule uses | 409 `layout_in_use` with up to five schedule names |
| Delete another organisation's layout | 404 before anything about its use is read, as today |
| A layout named in the save was deleted between the check and the write | Cannot happen while the share lock is held. Behind it the foreign key answers 409 `conflict`, "deleted meanwhile" |

None of these is a 403, and none is decided by a lookup that only an existing row could answer differently.

### 5.3 The switch

`MANIFEST_V9_ENABLED`, `true` or `false`, off by default (decision 5). It works as `MANIFEST_V8_ENABLED` does, and for the same reason: nobody may send version 9 to a fleet before its players read it. It is a release switch, not a security control: it says "this fleet reads version 9". It is shared by everything that needs version 9, and it is never a feature's only gate (2.5).

- **It needs the version 8 switch.** Version 9 carries dates and the text settings too. The API refuses to start with version 9 on and version 8 off, and `infra/deploy/release.sh` checks the same. So there are three states, not four.
- **Off:** the editor offers no layout in a schedule that has none. The save rule is in 5.2. The push plan and the push refuse a schedule whose publication would need version 9, with one reason for each event (or the default) that names a layout, `schedule_layouts_not_enabled`.
- **The order of the two refusals.** First the layouts (version 9 off), alone. Then the dates (version 8 off), alone, as today. Then the content. Both are asked only when the schedule block would be sent, which is when the schedule has more than one **scene** (today the dates test counts playlists; it must count scenes, or a schedule of one playlist used by a default and by a layout would skip it).
- **Each feature has its own readable refusal under the switch.** This design's is `schedule_layouts_not_enabled`. A later feature that needs version 9 adds its own code in its own planner, so a person always reads why. Without one, its push would hit the backstop below and answer 500.
- **One more line, at the one place a publication is written.** Every publication is inserted by `createPublication` (`apps/api/src/publishing.ts`; it holds the only `INSERT INTO publication` of the product). After it builds the manifest it refuses to store version 9 while the switch is off. That is a programming error, answered 500 with nothing written. The planner's refusal is what a person sees; this line is what makes "by any route" true (section 7, S3). Since CMS-200 it refuses version 8 in the same way while `MANIFEST_V8_ENABLED` is off.
- **A check keeps "the one place" true.** A source scan in CI refuses `INSERT INTO publication` in product code and scripts anywhere but `apps/api/src/publishing.ts`, as `tinnox/no-raw-audit-insert` does for audit rows. Without it a later second writer would skip the line and the size check, and nothing would fail.
- **On, and off again:** as for version 8. Off again: screens keep what they show; a push of a schedule with a layout is refused until the event is removed or changed to a playlist.
- The portal learns of it from the session. The end-to-end stack and the cross-organisation test have it on.

### 5.4 The push plan and the push

`assessDisplays` stays the one path. It already loads schedules, then layouts, then playlists.

- **Loading.** The layouts to load are the assigned ones **and those the loaded schedules name**. The playlists to load include those layouts' zones. Still a fixed number of round trips, whatever the number of screens.
- **Planning** (`planSchedulePublication`). It collects every distinct playlist: the default's, the events', and each zone's of each layout. Each is planned once. A playlist used in two zones, or in an event and a zone, is one run. Then, for each distinct layout, it runs the checks a layout has today on its own: the zone count and overlap as stored, each zone's size in pixels **on this screen**, at most one zone with web pages, at most one with maps. Those checks move out of `planLayoutPublication` into two small functions that both planners call; a layout assigned directly keeps its behaviour, held by its tests.
- **Scenes, not playlists.** The planner decides "send a schedule block or not" by the number of distinct scenes, and so does the dates refusal (5.3).
- **Issue paths.** As today for playlists (`default.items[2]`, `events[4].playlist`). For a layout: `events[4].zones[1]`, `events[4].zones[1].playlist`, `events[4].zones[1].items[2]`, with `default` in place of `events[n]`. The event is the first that uses the layout.
- **A layout that is gone between two reads.** The push plan reads without locks, so an edit can land between its reads. A missing default, or a default layout without its main playlist, answers "nothing assigned" for that one answer, as today. A missing layout of an event is one issue at `events[n].layout`, with a new code `layout_missing`, as a missing playlist of an event is an issue today. Inside a push neither can happen: the foreign key and the share lock hold the layout.
- **The regions a route can show.** `regionCount` (`packages/domain/src/capability.ts`) reads only `draft.zones` today. It must take the most zones of any layout in the schedule. Otherwise a route that shows one region would accept a four-zone layout through a schedule.
- **The comparison** (`firstDraftManifestDifference`, `packages/domain/src/push.ts`). `sameSchedule` must also compare each layout's zones (rectangle and run), the default layout, and each event's layout. If it did not, an edit to a layout would not show as "changes to push", and the screen would silently keep the old split. A test changes every field the builder writes, one at a time, and expects a difference.
- **Direct publish** (`POST /api/playlists/:id/publish`) sends one playlist and takes the schedule off the screen. It cannot carry a schedule, so nothing of this design makes it version 9. If CMS-3 shares the version, a playlist with a weather app published directly is version 9: CMS-3's own refusal in the per-playlist planner covers that route, and the line in `createPublication` is behind it.

### 5.5 Web pages and maps, across zones and across events

| Where | Rule |
|---|---|
| Inside one layout | At most one zone holds web pages; at most one holds Wayfinding apps. Today's rules (`web_in_more_than_one_zone`, `wayfinding_in_two_zones`), once for each layout of the schedule |
| Across events | Allowed. Only one scene is on the screen at a time, so web pages in two events never show together. What may be alive unseen at a change is in 3.4 |
| Anywhere in one publication | A Wayfinding app with touch on, together with any web page, is refused (`wayfinding_touch_with_web`). This is already judged over the whole flat list of a schedule and stays so |
| The organisation's and the environment's switches for web pages, maps and directories | Judged for each playlist, as today. A layout in an event is no way round them: its items are planned by the same function |

### 5.6 Size limits

| Limit | Value | Where it is held |
|---|---|---|
| Events in a schedule | 50 | contract, database (unchanged) |
| Zones in a layout | 4 | contract, database (unchanged) |
| Layouts in one schedule block | 51 | version 9 schema; follows from 50 events and a default |
| Runs in one schedule block | 204 | version 9 schema; 51 layouts of 4 zones. Versions 4 to 8 keep 51 |
| Items in one publication | the route's limit, 200 on the browser route; 500 on the wire | Counted over the distinct playlists before any is **planned** (`planSources`): over the limit is the one issue and nothing is planned |
| Bytes of a manifest | 1 MiB as the database measures it | the push plan and `createPublication` (unchanged) |

No new limit is invented. But one cost would grow, and the item limit does not hold it: the rows are **loaded** before they are counted. `assessDisplays` reads every item of every playlist a schedule names, then their media and apps, and only then plans. Today one schedule can name 51 playlists, about 10,200 item rows at 200 items each. With layouts it can name 204, about 40,800. The push plan and the overview do this on a read that every member may make, and every open portal tab polls it.

**So the server counts first and refuses** (step 6; Michael was told so). It applies to every schedule and every layout with more than one playlist, not only to schedules with layouts, so the worst case ends lower than today's.

- `loadPlaylistDrafts` reads the playlists (under the share lock in a push), then **counts** their item rows (`SELECT playlist_id, count(*) ... GROUP BY playlist_id`), and only then reads items.
- `assessDisplays` sums the counts over the distinct playlists of each schedule and of each layout. Content whose sum is over the item limit of the route of every screen that has it is not loaded: its playlists' items are left out unless other content that fits also uses them. `loadCurrentPublications` leaves out manifests the same way.
- For such content on a screen the planner still gives the answer, from the row counts and with nothing to plan: `too_many_items` at `schedule` or `layout`, in the push plan and in the push alike.
- **The count is rows; the planner counts a document once for each page it plays** (`expandedItemCount`). So the row count is never above the planner's number: count-first refuses only what the planner would refuse, and anything it lets through is still judged by the planner as today. The number in the sentence may then be lower than the planner's would have been, so with a document among the counted rows the sentence says "at least N items": the count statement also says whether a playlist holds a document, at no extra statement. Without a document the number is exact. The review of the events pull request found the earlier sentence untrue there: it gave the row count beside "a document counts once per page", and someone who removed the stated excess was refused again with a higher number.
- **The order of the refusals does not change.** The first build of this answered `too_many_items` before the planner was asked, which hid what the planner says first: a switch that is off, a layout that does not fit the screen, a playlist that is gone. The second review of this pull request found it. Now the planner is always asked, so for content over the limit the answers come as for content that fits: the switch for layouts, the switch for dates, each layout on the screen, a playlist that is gone, and then the total. Tests hold the switch and the layout before the total; that a playlist that is gone is told before the total is the planner's own rule and its own test.

What count-first leaves: PostgreSQL still reads the counted rows, because the tenant policy needs `org_id` and the index is on `(playlist_id, position)` only; what is saved is the transfer, the media and app reads and the memory. And the push plan still assesses up to 10,000 screens. Both go to Michael with the statement-count test's result before step 6 is merged (decision 8).

## 6. The portal

**The rule Michael set: look and logic are clearly separate.** The interface will be redesigned, so a new design must be able to replace the components and keep the rules.

| Layer | Holds | Files |
|---|---|---|
| Rules, pure | The draft of an event's content (`kind`, the chosen playlist, the chosen layout), what is sent, validation, "is it dirty", the mapping of API errors to fields, whether layouts are offered (`offersEventLayouts`: the switch, or a stored schedule that already has one), every sentence the editor says | `apps/portal/src/lib/schedules.ts` |
| Hook | One event's content: the current choice, the two lists, the callbacks, the error, the link target. No markup | `features/schedules/useEventContent.ts`, beside the existing `useEventDates.ts` |
| Display | Draws what the hook returns. No rule, no fetch, no API type | `ScheduleEventRow.tsx` and a small `EventContentField.tsx` |

**Held by a check, not by a sentence.** `eslint.config.js` already refuses a component or a stylesheet import in the layout editor's hooks and rules (CMS-187). Step 7 widens that rule's file list to `features/schedules/use*.ts` and `lib/schedule*.ts`. One existing file does not pass it yet: `useEventDates.ts` takes `useNow` from `features/shared/index.ts`, which the rule refuses because that entry exports components. Step 7 first gives `useNow` an import path the rule allows.

**The editor.**

- Each event gets a group "Shows" with two radio buttons, Playlist and Layout, in a fieldset with a legend, then one picker. The picker for layouts is the existing library picker. The default gets the same group with migration C.
- Switching the choice does not lose the other pick: the draft remembers both and sends one. Nothing is cleared by a click.
- Under a layout: a link "Open layout", and one sentence, "The layout fills the whole screen for this event."
- Errors sit at their field and in the summary at the top, as today ("Event 3: Choose a layout.").
- With the switch off, a schedule without a layout shows no choice at all, so the editor looks as it does today.
- A Viewer sees the choice read-only.
- It must work with the keyboard alone and at phone width, and the page must not jump when the choice changes. `.agents/skills/web-design-guidelines` applies to the review; the dialog, page and axe scans of AGENTS.md section 5 must cover the new group.

**Elsewhere.**

- Schedules list: the summary line names the default, a playlist or a layout.
- Layouts list and the layout's delete dialog: "Used by 2 schedules", and the refusal names them.
- The layout editor: it works out the least size of a zone from the screens that have the layout assigned. Screens that get it through a schedule are not in that list. The push still judges every zone in pixels on each screen and refuses one that is too small. The editor says so from the new count: "Used by 2 schedules. Their screens are not listed here; zone sizes on them are checked at the push.", beginning "Also used by" only beside a screen that has the layout assigned. What is left of this goes to Michael before step 8 is merged (decision 8).
- Push dialog and the screen's Content card: the new issue paths and the new code get their words in the one mapping that holds the others.
- The screen page's preview of what is assigned: with a default layout it previews the layout, as it does for a layout assigned directly.

## 7. Security review

Scale as in AGENTS.md. Nothing here was run: every row is "unverified pending runtime" until its test exists and passes. "Left" is what remains after the control.

| # | Threat | Control | Test that proves it | Left |
|---|---|---|---|---|
| S1 | **Another organisation's layout or playlist is named in an event or as the default.** High if it worked: one organisation would show, or learn of, another's content | Three layers. (1) The save looks the ids up under row-level security with `org_id = app_org_id()`; an id it cannot see answers 400 "not found", the same for an id never issued. (2) The foreign keys are on `(layout_id, org_id)`, so the database refuses a foreign layout even if the API were wrong. (3) The push loads layouts and playlists under row-level security again | `tests/integration/cross-org.test.ts`: POST and PUT with A's layout id in an event and as the default, compared byte for byte (but the request id) with an id never issued; the snapshot of both organisations is unchanged; DELETE of A's layout answers the 404 of an unknown id whether or not a schedule of A uses it. A database test inserts an event with another organisation's layout id as `tinnox_app` and expects the refusal | Nothing known. The 400 is given before any lock is taken on a row the caller cannot see, so timing says nothing. The independent check tried the schedule routes, the layout delete and the push, and found no oracle |
| S2 | **A signed link reaches a file outside the publication** | Version 9 keeps the flat list. `publication_asset` rows (media, fallback images) and `publication_map_asset` rows (maps) are written only by `createPublication`, one for each file at its position, and their guards (0004, 0025, 0030) check each against the stored manifest. The file routes read those rows. None of this code changes | The existing link tests, run once more against a version 9 publication that holds an image, a web page with a fallback image and a map: a file of the same organisation that is not in the publication, and a file of another screen's publication, are refused. The guards' database tests with a version 9 manifest | Nothing new. RES-33 stays as it is |
| S3 | **The switch is bypassed** and version 9 reaches screens that cannot read it. Medium: screens keep old content, and later urgent changes do not arrive | The routes, one by one. POST and PUT of a schedule: the save rule. Push plan and push: the planner's refusal. Direct publish: sends one playlist, cannot carry a schedule (a later feature that makes a playlist need version 9 brings its own refusal, 5.3). Emergency: a layer over the heartbeat, writes no publication. Licence hold: a version 3 document that is never stored. Assigning a schedule to a screen, editing a layout a schedule uses: write no publication; the push is the gate. A repeated push with an old key: returns the publication made then, writes nothing. There is no duplicate route for schedules. Behind all of them: `createPublication`, the only writer, refuses version 9 while the switch is off, and a source scan in CI refuses a second `INSERT INTO publication` in product code or scripts. The API does not start with version 9 on and version 8 off | One integration test for each route with the switch off, each asserting that no version 9 row exists afterwards. A unit test of the line in `createPublication`. A config test of the two switches. The scan's own test: a second writer in a fixture fails it | The switch is trusted configuration. A screen paired after it was turned on with an old page still needs a reload; its Overview tab says so. No offline tool writes a publication or a schedule's events today, and the scan covers `scripts/` |
| S4 | **Denial of service by a large combination**: 50 events, each another four-zone layout, each zone another playlist of 200 items | The caps of 5.6. **The server counts item rows first and does not load content that is over the limit** (5.6), for every schedule and layout. The item total is judged before anything is planned. The number of round trips does not grow with events or zones. The manifest's bytes are bounded and measured. The push route keeps 30 a minute | A domain test with the largest schedule the contract allows: it ends with `too_many_items` and plans nothing. A contract test refuses 52 layouts and 205 runs. An API test counts the statements of a push plan for a full schedule and asserts that no item row of over-limit content is read into the API. Tests of both refusal orders (5.6) | PostgreSQL still reads the rows it counts, and the push plan still assesses up to 10,000 screens. Not accepted here: both go to Michael with the test's figures before step 6 is merged |
| S5 | **Audit: a change without its row, or content in a row** | No new kind of change. `schedule.create` and `schedule.update` return their row with the change, as today (`changeAsOperator`). The detail is a closed type of ids and a count: with migration C `defaultPlaylistId` becomes nullable and `defaultLayoutId` is added. A refused push writes `publication.create` with the reason codes only. A 400, 409 `stale` or 409 `layout_in_use` writes none, by D3 | The route-audit statement test; `scripts/lib/audit-row-scan.ts` over the integration tests' rows; a test that the detail of a schedule with layouts holds ids and a count and nothing else | The detail does not list each event's layout, as it does not list each event's playlist today |
| S6 | **A layout is deleted while a schedule that names it is being saved** (or the other way round) | The save takes a share lock on every layout it names and holds it to commit. The delete takes the layout FOR UPDATE and only then reads who uses it. One waits for the other and then sees its result: the save answers "not found", or the delete answers `layout_in_use`. The foreign key is the last line, and it is registered so that it answers 409 and not 500 | An integration test with two connections, both orders, as the playlist tests do it. A second test: a push and a layout save at once; the publication holds the old layout whole or the new one whole | The lock order of 4.4 is an argument on paper |
| S7 | **A stale save drops data** | The version check (`expectedUpdatedAt`, D24). Both of `playlistId` and `layoutId` must be named, so an old client is refused. An API older than migration B cannot be released once B is applied (4.4) | PUT from an old version answers 409 and changes nothing. PUT without the `layoutId` key answers 400. A save that only renames a schedule keeps every event's layout | RES-58 (two saves in one millisecond). An older API is held off by the normal deploy (4.4): the runner refuses and the API stays stopped. A container started by hand outside `release.sh` is what is left; it goes to Michael before step 6 is merged |
| S8 | **A player receives a document it cannot read** | A version it does not know: `manifest_unsupported_version`, content kept, as with every new version. A version 9 document that breaks a rule (an index out of range, overlapping zones, an unused run or layout, a default layout whose main zone is not run 0): the strict schema calls it malformed, content kept. The Linux device stores version 9 only from its writing release on. The switch keeps version 9 from old fleets | `parseManifest` with a highest version of 8 answers unsupported. Contract tests for each new check. A test that a version 9 document with top-level zones gives one view for each zone (2.4). The stored-state fingerprint test pins the new level | A browser page opened before step 4 must be reloaded. A held screen with an old player stays on the holding slate after the hold |
| S9 | **The route's region limit is passed** through a schedule | `regionCount` takes the most zones of any layout in the draft | A domain test with a route of one region and a schedule with a layout | Every route today shows four regions, so this matters when a second route ships |
| S10 | **False play records for a zone** (threat T20), or a batch that costs the server more | The server's zone check stays exact: a record is kept only when the stored document places that run in that zone in some scene. The schedule block is read once for each publication of a batch, not once for each record | Unit tests of the check with version 9 documents, both ways. A test that a batch of 100 records reads the block once | RES-123: a play record is the player's own word. A run that is in two zones cannot be told apart by the server |
| S11 | **Names reach a screen** | Version 9 holds no id or name of a schedule, a layout or a zone. The schema is strict | A builder test: the document of a schedule with named layouts and zones contains none of the names | None |
| S12 | **New access for a database role** | One column grant for `tinnox_app`, with migration C. Nothing for `tinnox_definer`, no `sec.*` function, no new table, no role switch in a migration | The catalogue test and its grants snapshot | None |

Not new, and not changed: the third-party page in a frame on the Linux device (RES-129), what a web page learns of a screen (RES-131), a member pointing a screen at any site (RES-135).

**Skills and reviews for the build.** Each step: `tdd` and `ponytail`. When something fails: `diagnosing-bugs`. Before each pull request: `.claude/commands/review-change.md`, `security-review` on the finished diff, and `code-review` at high. Database steps also `.agents/skills/postgres-best-practices`; portal steps also `.agents/skills/web-design-guidelines`. The project's rules win over a skill.

## 8. Build steps

Each step is small enough for one review. A pull request starts only when the one before it is merged. Fable 5.2 builds what is hard or security-critical, Opus 5.6 ordinary work, Sonnet mechanical work, and nobody reviews work of their own model. Every step is built test first. The third pull request lands before the Linux reading release is cut (3.8).

**First pull request: the base. It changes nothing on a screen.**

| Step | What | Model |
|---|---|---|
| 1 | Contract: the version 9 schema with its checks; `manifestPlaylists` and `manifestZones` for version 9, top-level zones included; the digest test extended with version 8 (2.4). Version 8's digests came with CMS-200's last part, the last change to version 8 | Fable 5.2 |
| 2 | Domain: the two shared layout checks; `planSchedulePublication` with layouts, counting scenes; version choice; builder; push comparison; `regionCount`; the tests of 5.4 and 5.6 | Fable 5.2 |
| 3 | Migration A; the setting `MANIFEST_V9_ENABLED` in the API's config (refused without version 8), the session, `release.sh`; the line in `createPublication`; the source scan that refuses a second `INSERT INTO publication` (5.3); the decision's row in `docs/decisions-2026-11.md` | Opus 5.6 |
| 4 | Browser player: the scene rule, the main loop's edge, the hand-over in the session, the zone set's change at the reveal, the skip by scene (a skipped turn counts as failed, 3.3), no loading ahead across scenes, at most two web pages alive (3.4), frame or second browser by scene, the diagnostics row | Fable 5.2 |
| 5 | Server: the play-record zone check for version 9, read once for each publication | Opus 5.6 |

**Second pull request: events.**

| Step | What | Model |
|---|---|---|
| 6 | Count first (5.6), for every schedule and layout, with its tests; migration B and its registers (4.4); the schedule routes (save, read, list), the layout delete with its count and its constraint answers, the loaders and their locks; the cross-organisation, race and switch tests of section 7 | Fable 5.2 |
| 7 | Portal rules and hook (`lib/schedules.ts`, `useEventContent.ts`); `useNow` moved; the lint rule widened | Opus 5.6 |
| 8 | Portal display: the event row, lists, dialogs, issue words; `WebPageOnScreenNote.tsx` for events and for layouts a schedule names (5.1); the layout editor's sentence about schedules; the accessibility scans | Opus 5.6 |
| 9 | An end-to-end test on a browser screen: a schedule that goes from a playlist to a layout and back | Opus 5.6 |
| 10 | Documents: `player-protocol-v1.md` (manifest v9, when it is written), the threat model's section, the control matrix, the operations checklist for the switch, the manual test plan | Sonnet, read by the builder of step 6 |

**Third pull request: the default (decision 1).**

| Step | What | Model |
|---|---|---|
| 11 | Migration C with its grant and registers; every reader of the default playlist listed in 5.1, API and contracts; the audit detail; the test that a screen with such a schedule still shows it | Fable 5.2 |
| 12 | Portal: the default's choice, the readers listed in 5.1 (`lib/auditView.ts` among them), the preview | Opus 5.6 |

**Later, small, each its own pull request.**

| Step | What | Model |
|---|---|---|
| 13 | Linux: the release that reads version 9 (the stored versions, the pins of the new level) | Opus 5.6 |
| 14 | Linux: the release that writes it, once the reading release was built from `main` | Sonnet |

## 9. Decisions, as Michael answered them

On 27 December 2026 the coordinating session put one list to Michael, with a recommendation on each point, and asked whether to start building. His answer: **"Yes, go ahead"**. The technical points (2, 5, 6, 7) were put to him as settled by the recommendation. What follows is what that answer settles; the options he was shown are kept, so the cost of changing later stays on record.

1. **The default of a schedule may be a layout too. Yes, as the third pull request.**
   - It lands before the Linux release that reads version 9 is cut (3.8).
   - Costs: migration C, **one new grant** (`UPDATE (default_layout_id)` on `schedule` for `tinnox_app`), `schedule.default_playlist_id` stops being NOT NULL (a rule from 0009), the screen's and the schedule's answers change shape, the audit detail of a schedule changes. An older commit cannot be released after it (4.4).
   - The other choice was events only. To change later it would have cost the same work, but no new manifest version.

2. **The shape of version 9: layouts by index in the schedule block (option A of 2.1). Settled.**
   - To change later: free until the Linux release that reads version 9 is cut. After that a change is version 10 and one more Linux release.

3. **Version 9 and the weather and feed apps (CMS-3): the rule of 2.5.** Shared only if CMS-3's manifest part is on `main`, with both apps drawn from fixture data, before the Linux release that reads version 9 is cut. Layouts in schedules never wait. This design owns the version 9 base, migration A and `MANIFEST_V9_ENABLED`.
   - To change later: only before that reading release is cut.

4. **Migrations A, B and C, as outlined in section 4, and the one grant of C. Yes.** The numbers are the next free ones at each merge. No existing data changes. **Any other migration, grant or permission is a new question for Michael:** the build stops and asks.

5. **The setting `MANIFEST_V9_ENABLED`. Settled:** off until the screens read version 9, and it can only be on when `MANIFEST_V8_ENABLED` is on.
   - To change later: taking it out is planned anyway, once every screen reads version 9.

6. **The order of the Linux releases: b, three in all** (3.8). Dates on Linux screens wait for version 9 to be complete; four if Michael wants them earlier.
   - To change later: decided anew each time a release is cut.

7. **The change-over: the main zone decides. Settled.** A picture ends on the minute; the screen changes when the main zone's next item is shown; a video in the main zone finishes first; anything in another zone is cut. Outside working hours every zone of a scheduled layout stops on the minute.
   - To change later: player only, no new version, any release.

8. **No residual is accepted here.** Each leftover risk is closed in the build, or goes to Michael with its test result before the part that causes it is merged.

   | What the design had asked to accept | What happens instead |
   |---|---|
   | The push plan loads up to four times as many item rows for one schedule | Closed: the server counts first and refuses (5.6, step 6). What count-first leaves (PostgreSQL reads the rows it counts; up to 10,000 screens in one plan) goes to Michael with the test's figures before step 6 is merged |
   | The layout editor's least zone size ignores screens that get the layout through a schedule | The editor says so in a sentence, and the push judges every zone on every screen. Goes to Michael before step 8 is merged |
   | An older API must not run again once a layout is stored | Held by the normal deploy, not by procedure (4.4). A container started by hand is what is left; goes to Michael before step 6 is merged |
   | Three web pages alive for a moment at a change-over | Closed: at most two, as today (3.4, step 4). Three only after a Pi was measured and Michael has seen the figures |
   | Several videos at once on a Pi are untested | Open already (stage B question 6, DEC-22 test T1). This design adds one decoder for a moment at a change-over; goes to Michael with the browser test's result before the base is merged |
   | Offline tools are not gated by the switch | Not a residual: no offline tool writes a publication. The source scan of 5.3 keeps it so |

Not asked, because nothing changes: no new dependency, no new route, no new role or permission, no `sec.*` function, no change to an earlier decision other than those named in 1 and 4.

## 10. What the independent check changed

One fresh Opus 5.6 agent that had not seen the design being written was told to disprove its claims about the code and to find a way around each control. It read the code on the same branch and ran nothing. It found no Critical fault, no way to tell another organisation's layout from an id never issued, and no route around the switch, and it confirmed the byte-for-byte argument for versions 1 to 8. Seventeen findings changed this document. The main ones were then read again in the code by the author.

| # | Severity | What was wrong | What changed |
|---|---|---|---|
| 1 | High | A default that is a layout breaks reads the design did not name: the screen's row and its contract, the schedule routes' join, five portal readers. A screen would show "nothing assigned" | The default became its own pull request and its own migration C (decision 1, steps 11 and 12); 5.1 lists every reader |
| 2 | Medium | "The whole screen changes at once, as `ZoneSet.adopt` already orders it" was false: the zone set runs before the main loop chooses, ignores a change inside one publication, and keeps a zone with the same number | Section 1 and 3.1 now say when the change happens (at the reveal), that a failed scene leaves the old one whole, that every other zone is removed, and that this is new; the session is a part of its own |
| 3 | Medium | No rule for the other zones when the main zone has nothing; "outside working hours, as today in every zone" was only true between items | Two rows in the table of section 1 |
| 4 | Medium | The damage of an older API after the default migration was understated: 500 for a whole organisation's push plan and overview | 4.4 "the way back", S7, decision 1 |
| 5 | Medium | The version 8 and version 9 switches were not reconciled; the dates test and the collapse count playlists, so one playlist used by a default and by a layout would skip the dates refusal and drop the layout | Scenes are counted (sections 1, 2.4, 5.3, 5.4); version 9 needs version 8; the refusals have an order |
| 6 | Medium | "At most 200 items of work for a screen" was wrong: items are loaded before they are counted, about 40,800 rows for one schedule | 5.6 and S4 say the real figure; decision 8 |
| 7 | Medium | The play-record check would read the larger schedule block once for every record | 3.7, S10, step 5 |
| 8 | Medium | The outlined migration locked `schedule_event` and then `schedule` in one file, the reverse of the API | B and C are separate files; 4.4 "Locks" |
| 9 | Low | The registers a new constraint needs were missing; an unregistered foreign key answers 500, not 409 | 4.4 "The registers" |
| 10 | Low | "`useEventDates.ts` was written for it" was false: it imports from an entry the lint rule refuses | Section 6 and step 7 |
| 11 | Low | The pass-over rule did not hold for a layout whose main zone is run 0 | 3.3: the key is the scene |
| 12 | Low | `manifestZones` would treat a version 9 document with top-level zones as one full-screen list; unused runs and layouts and an empty `layouts` passed the checks | 2.2 "Nothing unused", 2.4, step 1, S8 |
| 13 | Low | No answer for an event's layout that is gone between two unlocked reads of the push plan | 5.4, a new code `layout_missing` |
| 14 | Low | The audit detail's `defaultPlaylistId` must become nullable, not only gain a sibling | 5.1, S5 |
| 15 | Observation | The lock table left out four paths | 4.4, the table |
| 16 | Observation | S2 left out maps (`publication_map_asset`) | S2 |
| 17 | Observation | The player's diagnostics row would mislead for layouts | 3.1, step 4 |

## 11. What the four judges changed

After Michael's answer, four fresh Fable 5.2 readers judged this design and the CMS-3 design against the code, one of them for how the two fit. Their report is not an instruction: each claim taken below was read again in the code by the author. They found no hole in the tenant rules and no way round the switch.

| # | What they found | What changed |
|---|---|---|
| J1 | "An older API must never run again, held by procedure" was wrong: the normal deploy stops the API, the release's own runner refuses a database with a migration it lacks, and the API stays stopped | 4.4, S7, decisions 1 and 8 |
| J2 | Two readers were misplaced or missing: `WebPageOnScreenNote.tsx` reads every event's playlist, so it breaks with events; `lib/auditView.ts` reads `defaultPlaylistId` | 5.1, steps 8 and 12 |
| J3 | The two designs did not say the same thing about what version 9 shares, nor when sharing is decided. And the saving is one Linux release under order b, not two | 2.5 rewritten as one rule; 3.8 |
| J4 | "`createPublication` is the only writer" was true only by reading | The source scan, 5.3, S3, step 3 |
| J5 | The four-times loading should be closed, not accepted, and for every schedule and layout. The read is open to every member and polled by every tab | 5.6 "counts first and refuses", S4, step 6; the changed order of two refusals is said and tested |
| J6 | Three web pages at a change-over should be closed now, with the design's own fallback | 3.4, section 1, step 4 |
| J7 | "No feature waits for another" under release order b was wrong: dates on Linux wait for version 9 | 3.8, decision 6 |
| J8 | Version 9 could freeze with a default-layout field no server ever wrote | 3.8: the default lands before the reading release is cut |
| J9 | With a shared version, "a direct publish cannot make version 9" stops being true, and a weather push with the switch off would answer 500 | 5.3 "its own readable refusal", 5.4, S3 |
| J10 | A scene whose only content is an app without data would hold the screen in one colour: the two designs had different rules | 3.3, one shared rule |
| J11 | The screen page's web-page note would say nothing for a layout inside a schedule | 5.1, step 8 |
| J12 | Version 8's event schema caps the playlist index at 50; 204 runs can never be reached on the browser route | 2.2 |
| J13 | "Offline tools are not gated" was not a real residual; the layout editor's zone size deserves a sentence in the editor | Decision 8, section 6 |

**Where the judges did not agree with each other, or with the code as it will be built:**

- One judge puts count-first in step 2, another in step 6. Step 2 is the pure planner; the count is a statement in `apps/api/src/publishing.ts`. It is in step 6, first in the events pull request, where the larger load would begin.
- The judges describe the count as a statement inside `loadPlaylistDrafts` and the sum in `assessDisplays`. The sum needs to know which content uses which playlist, which `loadPlaylistDrafts` does not know. The split between the two functions is decided when step 6 is built; the rule of 5.6 holds either way.
- The judges' order of work puts the copied-players branch before any player or player-route work. The base (steps 4 and 5) is built now on the coordinating session's word; both branches change `apps/player-web/src/app.ts`, so whichever merges second merges the other in.

## 12. What the build of the base found

Steps 1 to 5, built test first on 27 December 2026. Fable 5.2 built steps 1, 2 and 4; Opus 5.6 built steps 3 and 5.

- **The main zone's box and an item that lays out early** (section 1). The presenter lays an app, a web page and a map out in their box before they are ready. Changing that is a change to the presenter that this card does not need. It is said in section 1 and goes to Michael with the base.
- **The scene has a number, not a new type.** A playlist on the whole screen is its run's number, as before; a layout is a number below zero. So the loop's skip list and every test of versions 4 to 8 kept their values.
- **The other zones of a scheduled layout outlive their publication** until the main zone has shown an item of the next one. Without that a push to a screen in a scheduled layout would empty its other zones for the time one item takes to load.
- **The play-record check** reads the schedule block on one row for each publication of a batch, in the one statement there was. Only a schedule with `layouts` sends it; every other manifest is judged as before.
- **The source scan** reads text. It does not see a table name built at run time, a comment between the words, `COPY`, a write through a view or a renamed table, or a file type other than TypeScript, JavaScript, SQL and shell. These are the limits of the scan for the screen's pointer (RES-49). No residual was added for them; whether one is wanted is Michael's call. A quoted schema and spaces around the dot are read since the second review, by both scans.
- **Version 8's digests are recorded** (step 1), by CMS-200's own pull request, which made version 8 final. They were taken from the code without version 9 and are the same with it, as are those of versions 1 to 7.
- **The player was planted with seven faults by hand**, one at a time (no web rule, the hold ignoring the scene, loading ahead across scenes, the scene dropped at the read, the zones told before the reveal, the main zone keeping the screen's box, a zone kept by its number). The new tests caught each.

**The independent review of the base.** One fresh Opus 5.6 agent reviewed steps 1, 2 and 4, which Fable 5.2 built; Fable 5.2 reviewed steps 3 and 5, which Opus 5.6 built. The Opus review compared old and new code over 20,000 random schedules without layouts (same version, same document, same refusals), 64,480 moments of versions 1 to 8 against the old rule, and 200,000 hostile version 9 documents against the schema, and planted 18 faults. It found nothing Critical, High or Medium. Three Low findings, all corrected with a test each:

| # | What was wrong | What changed |
|---|---|---|
| R1 | When the default failed as a whole, the other zones of the scene before it played on under the fault notice, and a default layout's other zones never started | The zone set is told the scene at `all_failed` too (3.3) |
| R2 | "Nothing is loaded ahead across a change of scene" also held between two playlists on the whole screen, which changed the timing of web pages in schedules of versions 6 to 8 | Only when a layout is on either side (3.4) |
| R3 | A new publication woke the old scene's other zones, which then showed one more old item before they were removed | A scene's zones are not woken for another publication |

**The second review, of the finished base** (five Opus 5.6 reviewers, checked by Fable 5.2). Again nothing Critical, High or Medium. One Low and two notes, all settled:

| # | What was wrong | What changed |
|---|---|---|
| R4 | An event whose web pages hang took the web zone of the layout under it off the screen for the whole failing round (about 15.5 seconds a page), and again at every retry | The zone is held, not removed (3.4); a test with three hanging pages and a retry |
| R5 | The scan for a second writer of `publication` missed a quoted schema and spaces around the dot | The shared pattern reads both, for both scans |
| R6 | The protocol document and the player's README still said the browser player reads up to version 8 | Both corrected |

It also named seven planted faults that no test caught and four stated behaviours without a test. Each has a test now; the faults were planted again and are caught. Its note for step 6: the loader must hand the planner the layouts of a schedule, or the planner throws.

**The check of R4 to R6** (one fresh Opus 5.6 agent on Fable 5.2's commit, by reading). Nothing Critical, High or Medium; it found no path on which a held zone stays held, and none with three pages alive. Two Low findings and two notes:

| # | What was wrong | What changed |
|---|---|---|
| R7 | One more sentence of the player's README said version 9 is refused | Corrected |
| R8 | After a hold the zone starts its playlist again, so a zone whose own page hangs loses it up to one turn earlier; a video in a held zone can stand on its last frame | Not changed: said in 3.4 and open below |
| R9 | The retry half of the test did not show that the zone was held again, and the real presenter's `dropAhead` had no test | Both tested; a `dropAhead` that does nothing is caught |
| R10 | The scan's list of spellings it cannot see left four out | Listed in the scan's header and below |

**The merge with pull request 387** (CMS-240: a push no longer cuts the first item of its own playlist; `wake` now takes the id of the publication just activated, and the session no longer wakes the zones for one). The two changes met in `playback.ts`, `session.ts` and `app.ts` without a conflict in the text. One fresh Opus 5.6 agent read the merged code for a sequence in which the two together go wrong, and found none: a scene's zones never depended on that wake. The scene tests now pass the id as the player does, one keeps the wake without an id, and one more covers 387's case with a scene on the stage (a wake that ignores the id is caught). It found two Low behaviours of this change alone, both from a wake without an id (a repair, or the end of an emergency message) at a change-over:

| # | What happens | What changed |
|---|---|---|
| R11 | The wake comes while the main zone prepares the first item of a new scene: the new scene's other zones are woken at the next read, and each cuts its first item right after showing it. A zone started again by `release` is cut the same way | Not changed: open below |
| R12 | The wake comes after a new publication is adopted and before its first item is shown: the old scene's zones are woken and each cuts its item for another old one. The reveal corrects it | Not changed: open below |

**The coordinating session's review of that merge** (two Fable 5.2 reviewers, one Opus 5.6 agent trying to refute them) found no fault either, with version 9 off and on. One Observation, R13: when an emergency message ends while a push is pending, a web page in another zone that the message withheld stays empty until the change-over. Behind a video in the main zone that is `main`'s own behaviour, for up to the rest of the video; new, through R3's guard, is only the short time between the storing of the publication and the main zone's next read. Not changed: open below.

**Open, to be settled before `MANIFEST_V9_ENABLED` goes on anywhere.** None of these is accepted; each is with Michael.

- The main zone's box takes its new shape while a web page, an app or a map of the next scene loads (section 1).
- The spellings the scan for a second writer of `publication` cannot see: a table name built at run time, a comment between the words, `COPY`, a view or a renamed table, another file type, quotes escaped with a backslash inside a string, a quoted name with no space before it, a database name before the schema, and `U&"..."`.
- Several videos at once on a Pi are not measured, nor is its memory at a change-over (3.4, section 14).
- What a hold costs the held zone (R8): it starts its playlist again, and a video in it can stand still for up to fifteen seconds a page.
- A repair or the end of an emergency message at a change-over can cut a zone's item short (R11, R12). No test shows either yet.
- A web page that an emergency message withheld stays empty until the change-over when the message ends while a push is pending (R13).
- S2's test is narrower than section 7 names it: against a version 9 publication it asks for an image of the same organisation that is not in it, and is refused (`apps/api/test/schedule-layouts.integration.test.ts`). A map, a web page's fallback image and a file of another screen's publication are not asked for against version 9. The routes and the guards are unchanged.
- Version 8's digests are recorded by CMS-200's own pull request, after this one: both switches are off, no Linux release reads version 8 or 9, and version 9 takes its items from version 8's schema, the look of a text app included.

## 13. What the build of the events pull request found

Steps 6 to 10, built test first on 27 December 2026, on a branch cut from the base. Fable 5.2 built step 6 (the count, the migration, the routes, the loaders and the tenant tests); Opus 5.6 agents built the registers and database tests of the migration, the race and statement-count tests, the portal (steps 7 and 8) and the end-to-end test (step 9); a Sonnet agent wrote the documents (step 10), read by the builder of step 6.

- **Count first, as built** (5.6). `loadPlaylistDrafts` takes one more argument: a function that is given the item rows of each playlist and says whose items to load. `assessDisplays` gives it the sum for each screen's content. So the loader stays the one place that reads playlists, and the rule stays where the screens are known. One more statement for a push plan, whatever the number of screens.
- **A schedule without a layout sends one statement fewer** than one with layouts: the layouts read is skipped when there is none to ask for. With layouts the list of statements is the same for one layout and for twelve.
- **Answers of the save.** A layout that cannot be seen is told first and alone, then a playlist: the save takes its locks in the order schedule, layout, playlist. With the switch off the refusal comes before any lookup, so a layout that does not exist gets the same answer as one that does.
- **The foreign key was compared field by field** as `tinnox_app`: an event that names another organisation's layout and one that names an id never issued give the same error, in every field, and neither message holds the id.
- **Migration 0037's test was changed.** It compared the whole of `schedule_event` after upgrading to the newest file, so 0041 would have broken it. It now takes its facts after 0037 alone. No assertion about 0037 was dropped.
- **Six races were run**, each with the waiting proven on the server: a save and a delete of its layout, in both orders; an edit of a layout and a push, in both orders; and a save before a push twice, one that changes an event's layout and one that empties a zone's playlist. A push before a save of the schedule has no test. The save that changes an event's layout was added in the build: the push learns which layouts to lock from the schedule's events, so it must read them after the save it waited for. No fault was found. Each test fails when its lock is taken away.
- **The independent review of the server side** (Opus 5.6 on Fable 5.2's step 6) found nothing Critical, High or Medium, and no way for one organisation to learn of, name or read another's layout. Three Low findings, all settled: the count answered before the switch's own refusal (now the planner decides the order, 5.6); a test the design claimed and did not have (the sentence is corrected, and the order is tested); and the two foreign key answers were never exercised (each has a test now). It also asked for a sixth race, a playlist edited while a push reaches it through a zone, which proves the count is taken after the lock; and for proof that a request of another organisation never waits on a layout's lock.

## 14. Unverified

The design was written without running anything. Marked "unverified pending runtime" until the step that builds it reports otherwise:

- every test named in section 7 that belongs to steps 6 to 12; those of the base exist and pass (the contract, the planner, the switch, the scan, the play-record check, the player's change of scene);
- that the lock order of 4.4 holds under load without a deadlock; the check found no ring on paper;
- the change-over on real hardware: a Pi going from a full-screen video to a layout with a video band and back, and its memory while it does;
- memory on a Pi at a change-over with two web pages alive (3.4);
- a web page that is on the whole screen in one event and in a zone in the next, on the Linux device;
- the time and the locks of migrations B and C on a database of real size;
- the push plan's cost for a schedule with 51 layouts on many screens (5.6);
- whether the stored-state level can hold versions 8 and 9 in the order of decision 6 b: read from the rule in `docs/linux-player-update-design.md` 7.3, not from the launcher's code;
- the portal readers of a schedule's default playlist (5.1) were listed by the independent check; the author read the API and contract ones again, not each portal file.
