# Portal v2, stage C: playback report (CMS-16 design)

Date: 2026-12-08. Status: **DECIDED**, 2026-12-09 (DEC-42, `../decisions-2026-11.md`): option a for every lettered question of section 12. Built so far: the contracts (step 1), the migration (step 2) and the device route with the purge (step 3); sections 5.1 ("As built") and 5.6 say where the build differs from the text. Step 7, the end-to-end journey, ran on 9 December 2026: section 11.1 says what it verified, what it measured and what stays unverified. Still open: the five questions for the Linux team in section 4. Card CMS-16. Every claim about existing code or documents was read at `origin/main` `c20552e`; nothing was run, and every figure in section 10 is derived, not measured. Written by Fable; reviewed against the code by Opus, whose confirmed findings are folded in.

Sources: `docs/tinnox-mvp-spec.md:154-157` (section 6.11), `:285` (times in UTC, shown in the site's local time), `:442` (retention per plan) and `:465` (evidence per route); backlog item G6 (`docs/implementation-backlog.md:99`); acceptance tests MON-06, E2E-03 and HUI-05 (`docs/acceptance-tests.md:149`, `:160`, `:207`); closed question Y4 (`docs/open-questions.md:83`); the reserved permission row (`docs/portal-v2/stage-c-roles-decision.md:136`; `docs/portal-v2/stage-c.md:52`); gap 7 of `docs/yodeck-gap-analysis-2026-11-28.md:113`, with `:400` and `:425-428`. Scope rule, as for CMS-14: the generic core now; advertising reports, invoicing and "audited" proof later.

**What it delivers.** Each player notes what it put on the screen and for how long, and sends those notes to the server about once a minute. A member opens "Playback report", picks a date range and screens, and sees per screen and item how many times it played and for how long. Two CSV files can be downloaded: a summary (per screen, item and day) and the detail (one row per record, with the Y4 columns). The report says the records were "logged by the player". It never says "audited" or "verified".

**Model in six sentences.** A play record is at most 300 seconds of one item in one zone, written by the player when the item leaves the screen or the 300 seconds are up. Records wait in a queue in the player's memory and go to the server in batches on a new route, `POST /player/plays`; the heartbeat is not touched and no heartbeat version is used. A batch has an id the player makes up, so a batch sent twice is stored once. The server stores each record as one row, works out the media or app from the publication itself, and stamps its own receive time beside the player's play time. Rows are kept for 93 days and then removed by the hourly housekeeping. The operator side only reads: nothing in this feature changes a screen, and nothing writes an audit row.

**Not in this build** (named, with the seam each one keeps): records that survive a restart of the device (section 3.5, decision E); rows for Huidu cards, which are "sampled" and come with backlog item M3 (the `evidence_type` column is there from the start); report files made on a timetable and an archive of them (gap analysis `:425-426`); retention per plan (N3, decision C); totals kept longer than the records (sections 5.4 and 5.7); reports per advertiser, share of voice and invoicing (spec `:244`, deferred R6); the report in a public API (J1); play records for the emergency message itself, whose delivery is already recorded (`emergency_delivery`, DEC-40).

---

## 1. What exists today

- **The heartbeat names one item, now.** A report carries `activePublicationId` and `activeItemIndex` (`packages/contracts/src/player.ts:124-126`): what the main zone shows at the moment of sending. Zones 1 and up are not reported at all: they "only play and report failures" (`apps/player-web/src/app.ts:609-612`; the shortcut at `:754`).
- **The history of heartbeats is not a play log.** `heartbeat_log` keeps at most one accepted report per display per 10 seconds for 24 hours (`HEARTBEAT_LOG_SAMPLE_SECONDS`, `apps/api/src/routes/player.ts:104`, `:880-896`; `heartbeatLogRetentionHours`, `packages/contracts/src/limits.ts:67`). It is diagnostic, and one reader uses it for the player's version (`apps/api/src/alerts.ts:344`). It misses every item shorter than the sample gap and every zone but the main one.
- **The player has no queue.** "While offline, reports are simply not sent" (`apps/player-web/src/core/heartbeat.ts:166-168`).
- **The play loop knows when an item starts, not when it ends.** `PlaybackLoop` emits `item_started` after the presenter has made the item visible (`apps/player-web/src/core/playback.ts:349-350`) and then holds it (`#hold`, `:433`). There is no "ended" event (`PlaybackEvent`, `:172`).
- **Nothing on the operator side.** No report route, no page, no CSV anywhere in `apps/api` or `apps/portal`. The permission key is reserved and not listed (`packages/contracts/src/session.ts:11-12`).

So this card is new work at every layer: the player, a device route, two tables, two operator routes and a page.

## 2. What a play record is

### 2.1 The rule

A play record says: this player's software had this item on a visible page, in this zone, for this long, ending at this time.

One record covers **one item, in one zone, for at most 300 seconds**. The player opens a record when the presenter has revealed an item (the point where `item_started` is emitted today). A record closes **when the item leaves the screen**: at the reveal of the next item, or at a clear. It does not close at the end of the hold, because the old item stays visible while the next one is prepared, for up to 15 seconds for a video (`READY_TIMEOUT_MS`, `apps/player-web/src/ui/presenter.ts:18`), and longer when the next item fails. `end` says why the item's own time ended; `durationMs` is the whole time it was visible. The record closes, and the next opens when the item is still on screen, when any of these happens:

| Event | The record closes with |
|---|---|
| The item's hold ran its full time, or the video ended by itself, and the next item is revealed | `end: 'completed'`, `plays: 1` |
| The same item follows itself (an item shown alone: "a one-item playlist repeats", `playback.ts:65`) | Nothing closes. The record goes on, and `plays` counts each completed pass |
| The record has run 300 seconds | `end: 'running'`; a new record opens for the same item at once |
| The item is taken off early: a new version was activated (a wake ends a still's hold, `playback.ts:272-281`), a schedule edge (`:453-462`), the zone is removed, working hours end | `end: 'cut'` |
| A video breaks or its watchdog fires (`videoWatchdogMs`, `playback.ts:138`) | `end: 'failed'`, closed when the next item is revealed or the stage is cleared |
| The stage is cleared: nothing is due (`no_content`), or a whole round failed (`all_failed`) (`playback.ts:315-328`, `:389-394`) | `end` as the item's own time ended, closed at the clear |
| The page becomes hidden or visible, an emergency message goes up or comes down, or a slate goes up or comes down | `end: 'running'`; the new record carries the new `obscured` value (2.3) |
| The loop stops with no event (a zone removed, the session ended, revoked, reset, page unload; `playback.ts:355`) | `end: 'cut'`, written by the recorder when its loop's signal fires; best effort on unload |

This is Y4's rule made general. Yodeck logs an item shown alone every 300 seconds; here every record is at most 300 seconds, so a still held for an hour gives twelve records and a ten-second image in a loop of five gives one record per showing. Sums stay exact: total time is the sum of `durationMs`, and the number of plays is the sum of `plays` (a record that ended `running`, `cut` or `failed` adds the passes that completed inside it, often 0).

**A departure from MON-06's wording.** MON-06 says the log "records each item start" (`docs/acceptance-tests.md:149`). Here an item that follows itself is one record with a count, not one record per start. Every start is still counted, and the test's own check ("counts match expected loop count within 1%") is met. Step 7 rewords the test row to "counts each item start"; if one row per start is wanted, that is a different record rule, and it costs up to 300 times the rows for a short item shown alone.

The player keeps two bounds itself, so one odd record cannot spoil a batch: a record that would be 0 ms is not written, and a record whose timer fired late is cut at 300 000 ms (a hidden tab may delay timers; unverified pending runtime).

An item that never became visible writes no record. A failure in `presenter.show` leaves the previous item on screen (`playback.ts:159-161` of the `Presenter` contract) and is reported as an error, as today; the previous item's record simply goes on.

### 2.2 Fields on the wire

| Field | Rule |
|---|---|
| `publicationId` | The publication the item belongs to. |
| `itemIndex` | Index into the manifest's flat `assets` list. For a zone of a layout this is the zone's offset plus the index in its view, because a zone plays a version 3 view of its own run (`manifestZones`, `packages/contracts/src/manifest.ts:436-460`). |
| `zone` | 0 to 3 (`maxLayoutZones`, `packages/contracts/src/limits.ts:107`); 0 without a layout. |
| `endedAt` | When the record closed, UTC, on the player's clock (3.6). Y4's "Playback Date (time play ended)". |
| `durationMs` | Time on screen in this record, 1 to 300 000, measured on the clock the wall clock cannot move (`monotonicClock`, `apps/player-web/src/core/timing.ts:10`). |
| `plays` | Completed passes inside this record, 0 or more. The server drops a record that claims more passes than fit: more than `durationMs` divided by the item's own duration in the manifest, plus one. |
| `end` | `completed`, `running`, `cut` or `failed`. |
| `obscured` | `none`, `emergency`, `slate` or `hidden` (2.3). |
| `clock` | `server`, `floor` or `device`: which reading the player's clock gave (`ClockSource`, `apps/player-web/src/core/clock.ts:103`). |

**No media id, no name, no display id.** The server reads the item from the publication it stored (`publication.manifest`, immutable for every role, `db/migrations/0001_schema.sql:309-317`), so a player cannot claim that a publication held something else. The display is the credential's. A media item gives its `assetId`; an app item gives its `appId` (it has no `assetId`, `manifest.ts:165-176`).

### 2.3 What "played" means

- **Played** means the player software showed the item on a page that was visible, with nothing of ours drawn over it. It does not mean the panel was lit, the cable was in, or a person saw it. The player cannot know any of those.
- **Outside working hours** the loop clears the stage (`not_now`, `playback.ts:323-328`). Nothing is shown, so nothing is recorded.
- **Nothing published, or everything failed:** a slate is on screen and the main zone shows nothing. No record for the main zone.
- **Under a slate.** The slate layer is opaque, fills the window and sits above the stage (`apps/player-web/index.html:21-22`, `apps/player-web/src/styles.css:123-132`). Zones 1 and up keep playing underneath it: when the main zone has failed as a whole (`apps/player-web/src/app.ts:782-786`), and for a moment at the start of a session before the main zone's first item. Their records carry `obscured: 'slate'`. Step 5 also settles whether the diagnostics panel, which a person at the screen opens, counts as a slate.
- **Page hidden** (a browser tab in the background, a minimised window): the loop keeps running, but nothing is visible. The record carries `obscured: 'hidden'`. On the Linux device the kiosk page is always visible, so this is a browser-player case.
- **Under an emergency message** playback carries on underneath by design (`docs/portal-v2/stage-c-emergency.md:31`). The record carries `obscured: 'emergency'`.
- Records that are not `none` are stored and exported, and **left out of the totals** (decision F). They explain a gap; they are not plays.
- **No record is not proof of no play.** A player that was off, offline past its queue, restarted, or too old leaves a gap. The report shows gaps as nothing; it cannot tell "did not play" from "did not report". Section 8.2 says how the page words this.

### 2.4 Zones, bands and apps

- Every zone records for itself. Zones 1 and up run their own `PlaybackLoop` (`apps/player-web/src/core/zones.ts:75-82`), so a band's ticker gets its own records with its own `zone`.
- An app is recorded like a still: its `durationMs` is its hold time. What the app drew (the time, the ticker text) is not recorded.
- A video is recorded for the time it was on screen. A video that stalled and was skipped by the watchdog ends `failed`, with the time it sat there.

## 3. How records reach the server

### 3.1 A route of its own (decision D)

`POST /player/plays`, behind the device token, in player protocol version 1, as `GET /player/update` was added (`docs/player-protocol-v1.md:519-523`).

Why not in the heartbeat:

- **Versions.** Both heartbeat schemas are strict, so a new field is a new version (`HeartbeatV2Schema`, `packages/contracts/src/player.ts:193-200`; `docs/portal-v2/stage-c-emergency.md:84`), version 2 is emergency messages and version 3 is reserved for the Linux team's telemetry (`player.ts:69-70`). A route of its own takes no version.
- **Size.** A heartbeat body is at most 16 KiB (`maxHeartbeatBodyBytes`, `packages/contracts/src/limits.ts:125`). A backlog after an outage does not fit.
- **Meaning.** A heartbeat is the state at one moment and is never queued. Play records are a queue. A heartbeat that is refused gets no reply, and a player with no reply loses its publication hint and keeps an emergency message (`docs/portal-v2/stage-c-emergency.md:71`). A bad play record must never cost that.
- **Locks.** The heartbeat holds the display's `display_delivery` row lock (`apps/api/src/routes/player.ts:765-775`). An insert of records does not take that lock (its foreign keys take only shared key locks on the rows they name).

### 3.2 The request and the reply

Request (sketch; the schema is step 1):

```json
{ "schemaVersion": 1, "batchId": "uuid made by the player", "sentAt": "2026-12-08T03:10:00.000Z",
  "lost": 0,
  "records": [ { "publicationId": "uuid", "itemIndex": 3, "zone": 0, "endedAt": "2026-12-08T03:09:41.000Z",
                 "durationMs": 10000, "plays": 1, "end": "completed", "obscured": "none", "clock": "server" } ] }
```

- 1 to 100 records; body limit 32 KiB (a record is about 200 bytes of JSON; derived).
- `sentAt` is read from the player's clock (`PlayerClock`, 3.6) and stamped again at every attempt; the `batchId` and the records stay the same.
- `lost` is how many records this player dropped from its queue, because it was full or they were older than 7 days, since its last stored batch (3.4).
- The envelope is strict. Each record is then checked on its own, so a record with a value out of range is dropped and counted, and the others are stored.

Reply `200`: `{ "stored": 98, "dropped": 2, "duplicate": false }`.

**The route never answers in a way that makes a player keep a batch for ever.** The rules:

| Case | Answer | Player |
|---|---|---|
| Stored | `200`, counts | Forgets the batch |
| Same `batchId` again for this display | `200`, `duplicate: true`, nothing stored | Forgets the batch |
| A record names a publication that is not this display's, or an index past the end of its list, or a `zone` that is not the run its index lies in (0 for a manifest before version 5; `manifestPlaylists`, `packages/contracts/src/manifest.ts:412-427`), or a value out of range | That record is dropped and counted; the rest is stored | Forgets the batch |
| `endedAt` more than 8 days before the server's receive time, or more than 5 minutes after it | Dropped and counted | Forgets the batch |
| The registration was revoked after the credential was accepted (D8) | `200`, `stored: 0`; nothing is written | Forgets the batch; its next request gets `401` |
| The display is over its daily limit (3.3) | `200`, `stored: 0` | Forgets the batch |
| The envelope breaks the schema | `400 validation_failed` | Drops the batch and notes a local error; it is a bug (`docs/player-protocol-v1.md:483`). A later `schemaVersion` that an older server refuses falls back a version, as the heartbeat does |
| `413` | | Halves the batch and sends again |
| `401 device_revoked` | | Clears everything, as today |
| `404` (an API without the route) | | Keeps recording; tries again in an hour, as heartbeat version 2 does (`V2_RETRY_MS`, `apps/player-web/src/core/heartbeat.ts:110`). Unverified pending runtime: the API's default `404` may carry no CORS header, and the browser player would then see a network error and retry on its ordinary backoff. So the release order of section 11 is a rule, not a preference |
| `429`, `5xx`, timeout, offline | | Keeps the batch, same `batchId`, retries with backoff and `Retry-After` |

An unknown publication is deliberately **not** `409` as it is in the heartbeat (`docs/player-protocol-v1.md:413`). Dropping per record gives a never-issued id, another display's and another organisation's the same answer, and one bad record does not cost the other 99.

### 3.3 Batching, sizes and limits

| | Value | Why |
|---|---|---|
| When the player sends | 50 records waiting, or the oldest has waited 60 s | A minute of loss at most on a restart (3.5) |
| Records per batch | at most 100 | 32 KiB body |
| Catching up after an outage | one batch every 5 s | 1 200 records a minute; a typical day's backlog (4 320, section 10) clears in under 4 minutes |
| Route limit | 30 a minute per credential (`credentialLimit`, `apps/api/src/routes/player.ts:230-232`) | Normal use is 1 a minute |
| Daily limit per display | 400 000 records per 24 hours, counted from the batch rows | Bounds a stolen credential (section 6); above the most an honest screen can make (345 600, section 5.3) |

### 3.4 What the player keeps while offline

- The queue holds at most **20 000 records** (3 to 6 MB of memory; derived, not measured) and nothing older than **7 days**. When it is full the oldest go first, and the number dropped, for either reason, is sent as `lost` with the next batch, so the report can say records are missing.
- 20 000 is about four and a half days of a typical screen, fourteen hours of a busy one, and under an hour and a half of the extreme case of one-second items in four zones (section 5.3). The server accepts records up to 8 days old, a day more than the player keeps.

### 3.5 What is lost on a restart (decision E)

In this build the queue is **in memory only**. A restart of the page loses:

- the open records, at most 300 seconds per zone;
- the queue: at most about a minute of records when online, and the whole outage when offline.

Before a stop it can see (`pagehide`, where the player already saves its clock, `apps/player-web/src/app.ts:249-251`), the player closes the open records and sends one last batch with `fetch` and `keepalive: true`. That is best effort: a killed browser or a power cut sends nothing. Unverified pending runtime: whether the device's nightly browser restart gives the page time for it, and whether Chromium sends a `keepalive` request that needs a CORS preflight (this one does: another origin, with an `Authorization` header).

Why not store the queue now:

- In the browser player, IndexedDB would work, but that player is for development, demonstrations and supervised pilots (DEC-36).
- On the Linux device the browser profile is deleted at every start (`docs/linux-player-build-plan.md:72`, `:154`), so anything durable must go through the supervisor's state store, which is a closed table of routes (`packages/player-state/src/state-routes.ts:57`) owned by the Linux team. That is section 4, question 2.

The recorder is built behind a small store interface, so a durable store is one new implementation and no change to the wire.

### 3.6 Clocks

- **Duration** is measured on the monotonic clock. A step of the wall clock cannot stretch or shrink it.
- **`endedAt`** is read from the player's own clock, `PlayerClock`, which follows the server's time once two heartbeat replies agree, and before that never reads below the last known good time (`apps/player-web/src/core/clock.ts:1-56`). Online, it is within a round trip of the server. `clock` says which reading it was: `server`, or `floor` or `device` before any server time was accepted in this run.
- **The server stamps `received_at`** itself and keeps the batch's `sentAt`. It never rewrites `endedAt`. A row is marked "time uncertain" in the report when `clock` is not `server`, or when the batch's `sentAt` and the receive time differ by more than 2 minutes.
- Both dates are kept and shown, as the spec asks: the playback date and the reported date (`docs/tinnox-mvp-spec.md:157`).
- Known limit: a device with no clock battery that restarts offline reads a floor that lags by its downtime (`clock.ts:40-42`). In this build such a device also has an empty queue after the restart, so the case arises only for records made after the restart and before the network returns. They are marked `floor`; and when the lag is more than 8 days (a device that was off for longer and restarts offline), they fall outside the window of 3.2 and are dropped and counted, not stored with a wrong date.

### 3.7 Ordering

None is needed. Each record carries its own time and each batch is independent, so a late batch is simply stored. There is no sequence number, which also means nothing new is stored on the device.

## 4. The Linux device and heartbeat version 3

Read, not edited: `docs/linux-player-build-plan.md`, `docs/linux-player-update-design.md`, `apps/player-supervisor`, `packages/player-state`, `infra/player-image`.

**The dependency, and how this design avoids it.** The Linux plan holds heartbeat version 3 for device telemetry: platform, version, temperature, throttling, and a device route with its migration (`docs/linux-player-build-plan.md:175`). Had play records gone into the heartbeat, they would need version 3 or 4, and the two teams would have to agree an order and ship in it. With a route of its own, **this card takes no heartbeat version and changes no file of theirs**. Version 3 stays theirs, whenever it lands, in either order.

**What works on the device with no change by them** (our reading of their documents, to be confirmed by them):

- The page calls the API itself, from the device's loopback origin, which `/player` accepts (`docs/linux-player-build-plan.md:100`); a new call to the same API origin goes the same way. The page's `connect-src` already allows it (`apps/player-web/index.html:12`).
- No new player phase and no new state record, so the alive reports and the watchdog are untouched (the lesson of `docs/portal-v2/stage-c-emergency.md:183`).
- A device gets the recorder only inside a signed release (U3). Until then it sends no records, and the report shows nothing for it.

**Questions for the Linux team** (asked, not assumed; none blocks steps 1 to 7):

1. **Confirm the split:** play records use `POST /player/plays` and no heartbeat version; version 3 stays device telemetry. Does anything in the version 3 plan expect play data in the heartbeat?
2. **A durable queue on the device.** Would you add a small append-only spool to the supervisor's state store for up to 20 000 records of about 200 bytes, read and trimmed by the page? The state file is rewritten whole on every change (`docs/linux-player-build-plan.md:94`), so the queue should not live in it: at one write a minute it would be 1 440 rewrites a day against about 150 today (about two an hour for the heartbeat sequence and four for the clock, `apps/player-web/src/core/clock.ts:65-67`). What write rate does the card bear, and which state level would this be under the update design?
3. **Planned restarts.** Does the nightly browser restart, or a restart by the watchdog, give the page a `pagehide` and about a second for one last request? If not, could the supervisor tell the page a restart is coming?
4. **The device route.** Version 3 plans a route id of its own for devices. A play row's `evidence_type` is set from the display's `route` when the row is stored (only `browser` exists today, and it gives `logged`). A new player route needs one line in that mapping. Is that the shape you expect?
5. **The device clock.** Records made before the first server time of a run are marked by `clock`. Is there anything in step 16's clock record we should read beyond what `PlayerClock` already does?

## 5. Storage

### 5.1 Tables (sketch; the migration is step 2)

`play_batch`: `id` bigint identity, `org_id`, `display_id`, `registration_id`, `batch_id` uuid, `sent_at`, `received_at` default `now()`, `records` (stored), `dropped`, `lost`. Unique `(display_id, batch_id)`. Indexes `(display_id, received_at)` for the daily limit and `(received_at)` for the purge.

`play_record`: `id` bigint identity, `org_id`, `display_id`, `batch` → `play_batch`, `publication_id`, `item_index`, `zone`, `media_id` or `app_id` (exactly one), `ended_at`, `received_at`, `duration_ms`, `plays`, `end`, `obscured`, `clock`, `evidence_type` (`logged`; `sampled` is reserved for Huidu rows). Indexes `(org_id, display_id, ended_at, id)` for the report and the export, and `(batch)` for the purge.

- Composite foreign keys that include `org_id`: to `display`, to `player_registration`, to `publication` on `(id, org_id, display_id)` (the unique key exists, `db/migrations/0001_schema.sql:277`), to `media` (soft-deleted, so the row and its name stay, `0001_schema.sql:214`). `app_id` has no foreign key: an app row has no soft delete (`db/migrations/0007_stage_b_apps.sql:14-26`), so a deleted app's records keep the id and the report shows "Deleted app".
- CHECKs twin the contract: `duration_ms` 1 to 300 000, `zone` 0 to 3, `plays` 0 to 300 000 (the bound against the item's own duration is the server's, 2.2), the three enums.
- Forced row-level security and the tenant policy on both.

**As built** (step 2, `db/migrations/0021_play_records.sql`; its header gives the reasons). Eight things differ from the sketch above:

- `play_record.end_reason` holds the record's `end`: `END` is a reserved word in SQL.
- `play_batch.over_limit` (boolean) is new. A batch that arrived over the daily limit and one whose records were all invalid both store `records = 0`; 8.2 needs to tell them apart.
- A record's key into its batch is `(batch, org_id, display_id)`, so a record cannot sit in a batch of another display.
- `play_record.media_id` has no foreign key. A media item that was never published is deleted for good, and each such delete would have to search `play_record` for records that name it. The id is read from the manifest of a publication the record's own key pins to its display, and a published item keeps its row, so the key added nothing.
- `play_batch` has a third index, `(display_id, registration_id)`, for 8.2's "has this screen's current player ever reported", and the daily-limit index carries `records` so the sum reads no table row.
- `play_record.time_uncertain` (boolean) stores the "time uncertain" mark of 3.6 on the record. Step 3 computes it once at insert, as `isPlayTimeUncertain` defines it; it can never change, because no record or batch can be updated. The report then never joins `play_batch` for it.
- `play_record_report_idx` is `(org_id, display_id, ended_at, id) INCLUDE (media_id, app_id, duration_ms, plays, obscured, clock, time_uncertain)`, so the summary is answered from the index alone. Measured by the review of step 4 on 2026-12-09 (40.2 million records, 100 screens, 93 days): the largest allowed request went from 14.7 s to 7.3 s with the stored mark alone; with the wider index, 100 screens for 7 days from 10.8 s to about 2 s and one screen for 93 days from 1.6 s to 0.12 s. The index is 4.7 GB per 40 million records against 2.6 GB, so the sizes of 5.3 are about a fifth higher.
- The runtime role's `INSERT` is granted column by column, on every column but `id` and `received_at`: the database stamps the receive time. The purge is `sec.play_record_purge(older_than_seconds, max_batches)`, bounded by batches (at most 100 records each) and at least nine days; it returns `(batches, records)`.

### 5.2 Who writes

- **`tinnox_app`**, on the device's own organisation handle, through `changeAsDevice` (`apps/api/src/auth/device.ts:75`), as the heartbeat does. Grants: `SELECT, INSERT` on both tables. **No `UPDATE` and no `DELETE`**: the application cannot edit or remove a record. That is part of what "logged" may claim.
- The write happens only while the credential's registration is still the active one, by the same condition inside the statement as the heartbeat's (`apps/api/src/routes/player.ts:837-846`; D8).
- One transaction per batch, and one statement for the write: a common table expression joins the records to `publication` under row-level security and `display_id` and reads each item from `manifest -> 'assets' -> item_index`; the batch row is inserted with its counts already known (the unique key is the idempotency check), and the matching records with it. A record with no match inserts nothing and is counted. Nothing is updated afterwards, which is why no `UPDATE` grant is needed.
- **Removal** is a new narrow function, `sec.play_record_purge(older_than_seconds, max_rows)`, owned by `tinnox_definer`, on the pattern of `sec.heartbeat_log_purge` (`db/migrations/0004_review_hardening.sql:61-80`): it deletes batches by `received_at` only, and their records with them, across organisations, never by anything a client sent, at most `max_rows` a call, and returns a count. `sec.heartbeat_log_purge` has no such bound because its table is a day long; this one is not. It is a new cross-organisation function, so its reason goes in the `sec.*` register (AGENTS.md, section 1). The hourly housekeeping calls it in bounded rounds (`apps/api/src/housekeeping.ts:31-39`).
- **Audit.** Play records are telemetry, as heartbeats are (D3). The route's statement is `noAudit('telemetry')` in `OTHER_ROUTE_AUDIT` (`apps/api/src/route-audit.ts:158` is the heartbeat's), both tables get an entry in `EXEMPT_TABLES` and the purge in `EXEMPT_FUNCTIONS` (`packages/db/src/audit-debt-guard.ts:92-127`). Each is a reviewer's call in step 2.

### 5.3 Volume (derived, not measured)

A row is about 175 bytes, and about 270 bytes with its three indexes (the primary key, the report index and the batch index).

| Screen | Records a day | Bytes a day | Rows at 93 days | Bytes at 93 days |
|---|---|---|---|---|
| One item shown alone, around the clock | 288 | 78 KB | 27 000 | 7 MB |
| **Typical:** one zone, 10 s items, 12 working hours | 4 320 | 1.2 MB | 402 000 | 108 MB |
| Busy: four zones, 10 s items, around the clock | 34 560 | 9.3 MB | 3.2 million | 870 MB |
| Extreme, the most the limits allow: four zones of 1 s images (`minImageItemDurationMs`, `packages/contracts/src/limits.ts:54`), around the clock | 345 600 | 93 MB | 32 million | 8.7 GB |

The extreme case is allowed and is not expected: a one-second item is a slideshow nobody can read. It is why the daily limit is 400 000 and not lower. If such screens turn out to be real, the cheaper record for them is one row per item per minute, which the wire already allows (`plays` and `durationMs` on one record); that would be a change to the player's rule and to the one-item rule of 2.1, not to the tables.

| Fleet of typical screens | Rows at 93 days | Size | Storage a month |
|---|---|---|---|
| 20 (a pilot) | 8 million | 2.2 GB | about US$0.30 |
| 100 | 40 million | 10.8 GB | about US$1.50 |
| 1 000 | 402 million | 108 GB | about US$15 |

Storage price: RDS gp3 Single-AZ at US$0.138 per GB-month, twice that for Multi-AZ (`docs/deployment-cost-comparison-2026-11-15.md:322`); backups are extra.

### 5.4 Partitioning and roll-up: not in the first build

The roll-up is built since, in another form than the one proposed here (blocks of UTC, not local days): section 5.7. Partitioning is not.

- **Why not partition now.** `tinnox_app` owns nothing and cannot create a partition, and `tinnox_migrator` runs only from a controlled host (AGENTS.md, section 1). Every partition is a table to the catalogue test: forced row-level security, the policy and the grants, each pinned. Partitions would have to be made years ahead by migrations and dropped by an offline tool. At 100 screens the purge deletes about 18 000 rows an hour, which an ordinary `DELETE` with autovacuum handles.
- **Why not roll up now.** A daily total per screen and item makes the summary fast at any size, but it is a second table to keep exactly in step with the first. At pilot size the summary can be computed from the records (decision B).
- **The gate.** Step 4 measures the summary and the purge on a seeded table of 40 million rows, at the largest request 7.3 allows (100 screens, 31 days) and against the pool's 15-second statement timeout (`packages/db/src/pool.ts:70`). If that summary takes more than 5 seconds, or when the table passes 100 million rows, the next step is `play_day` (display, day in the site's zone, item, plays, milliseconds), written in the same transaction as the batch. That table is also the seam for retention per plan: daily totals for 13 or 25 months, records for 93 days.

**As measured** (step 4, 9 December 2026; PR 139). **The gate is tripped at about 100 typical screens.** The seeded table: 40.2 million records, 100 typical screens over 93 days, 6.7 million batches, on local Docker PostgreSQL 17 (128 MB `shared_buffers`, 4 MB `work_mem`, two parallel workers):

| Request | Records joined to batches for "time uncertain" (step 4 as first built; rows grouped by screen) | Reviewer, rows interleaved by time | Stored flag and covering index (step 2 as rebased; re-seeded here with rows interleaved by time) |
|---|---|---|---|
| Summary, 100 screens, 31 days (the largest request) | 14.3 to 17.3 s; through the API, the 15 s statement timeout in every run | 14.7 s and 15.6 s | 8.5 s (reviewer); here 12.6 s in SQL (a parallel scan of the whole table, which the planner prefers to the 8.5 GB index for a third of the rows); through the API, refused with `422` at the 15 s timeout in every run |
| Summary, 100 screens, 7 days | 9.9 s | | about 2 s (reviewer); here 3.9 s (11.2 s the first time, read from disk) |
| Summary, 1 screen, 93 days | 1.3 s | | 0.12 s (reviewer); here 1.1 s (3.8 s the first time) |
| Summary, 1 screen, 31 days | 0.3 to 0.6 s | | here 0.29 s |

Even with the stored flag and the covering index, the largest request takes more than 5 s, so **daily totals (`play_day`, step 9) are needed before a fleet of that size**. They are built (CMS-78): section 5.7. A request the database cannot finish within the statement timeout is answered `422 report_too_large`, asking for fewer screens or a shorter period, before any byte is sent; it is never a 500. Each member may have at most 2 report requests in flight per route (a third gets `429` with a short `Retry-After`), so one member holds at most 2 of the pool's 15 connections per route at any moment. That limit is per API process. A rate of 30 requests a minute per member and route is a backstop. Limits of this build, recorded rather than fixed:

- SQLSTATE 57014 also follows an administrator's cancel of a statement, and such a cancel is then answered as "too large".
- The two-connection bound covers the report's own statements, not the short session and permission lookups that run before a slot is taken.
- A site zone given as an abbreviation (`AEST`) or in POSIX form (`UTC+10`) is not a zone name PostgreSQL lists, so that screen's days are counted in UTC and the report says so.
- The summary file reads its screens one after another, so it is not one point in time: a record stored while it streams may count for a screen read later. Record ids are given at insert, not at commit, so no bound by id would make it one. The detail file keeps the highest id of its bounded count, which only this organisation's rows decide, as a bound for its pages.
- The first screen of the summary file is read before any byte is sent, so a summary too large to make is refused with the 422. `play_day` has a question of its own for step 9: a stored local day cannot follow a site's later change of zone, which section 7.5 promises (past records shown in the new zone). Step 9 settles it: rebuild the day totals when a site's zone changes, keep them in UTC hours and add the hours up per zone when the report is read, or narrow that promise. Settled by CMS-78: totals in quarter hours of UTC, and the promise stands (section 5.7); for days older than 93 days DEC-55 G narrows it (7.5).

### 5.5 Retention (decision C)

Two sources disagree. Y4 records what Yodeck does: "data kept for up to 3 months". The spec's plan table says 31 days, 13 months and 25 months by plan (`docs/tinnox-mvp-spec.md:442`), and G6 says "retention per plan (N3)". Plans and entitlements are not built (N3).

Decided (DEC-42), as recommended: one figure for every organisation now, **93 days**, as a server limit (`LIMIT_PLAY_RECORD_RETENTION_DAYS`, beside the heartbeat log's, `packages/contracts/src/limits.ts:92`), counted from `received_at`. E2E-03 asks for a month; 93 days covers any three whole calendar months. Per-plan retention comes with N3, and the longer figures need `play_day` first (built since: 5.7). Changed on 2026-12-26 (DEC-55 G): play totals are to be kept 25 months for every organisation, one per screen, item and day on the screen's own clock; the records and the totals of 5.7 stay at 93 days (CMS-194, not built).

Batch rows are purged with their records. A replay of a batch older than that is refused by the 8-day rule of 3.2, so the unique key does not need to outlive the rows.

### 5.6 The device route as built (step 3)

`apps/api/src/player-plays.ts`, `apps/api/src/routes/player.ts` and `apps/api/src/housekeeping.ts`. Where sections 3, 5.2 and 6 left the choice to the step:

- **Two reads, then one write**, not one statement for all of it. The first read gives the database's clock (the receive time the batch row is stamped with), whether the batch was stored before, the display's route and the day's sum. The second reads each item the records name from the stored manifest, once per item. The records are then judged in the API, with the contract's own helpers and unit tests at the exact edges, and one statement writes the batch row with its counts and its records. Nothing is updated afterwards.
- **The window of `endedAt` is judged on the database's clock**, the same instant as `received_at`, not on the API host's.
- **A version 4 manifest (a schedule) is zone 0 for every index.** Its playlists are runs of the list (`manifestPlaylists`), but they all play in the one main zone; only a version 5 manifest has zones. Section 3.2's "the run its index lies in" is read as the zone's run.
- **`dropped` counts every record of a batch that was not stored**, also for a registration revoked in the window and for a display over its daily limit: `stored: 0, dropped: n`. For the revoked case nothing is written, not even the batch row.
- **The daily limit is whole or nothing and read without a lock** (the runtime role may not lock these rows): a batch that would pass 400 000 stores none of its records, and batches of one display that are in flight together can each pass it. The route's limit of 30 batches a minute is a fixed window per API process, so a credential can have two windows' worth in flight across a window edge: the limit can be passed by at most 60 batches, 6 000 records, per API process (times the number of processes), and again each time the rolling 24 hours falls back under the limit. A test sends two such batches and holds that bound. A batch with no record to store is never marked `over_limit`.
- **Records that overlap are stored and logged, not dropped** (6.2, the cloned player): more than one second shared in one zone, counted inside the batch and against what the display already stored. A player's clock may be moved while it plays, so an honest player can produce a small overlap; a hundred identical records in one batch are stored as a hundred rows and logged as a hundred overlaps. The check against stored records reads at most 20 rows around each new record.
- **The purge runs 500 batches a round, at most 1 000 rounds an hour**, each round one statement that commits by itself. It is a function of its own (`purgePlayRecords`), called beside housekeeping's other purges and logged on its own line, so a failure of either does not skip the other or lose its counts. The line says why the run stopped: `short_round` (a round removed fewer batches than it asked for: nothing that old was left when it ran, or another API instance was removing the same batches, so it is not a claim that nothing old remains), `round_bound` (old batches remain) or `failed` (with the counts of the rounds before it). The next hour goes on in every case.
- **Each publication's manifest is read once a batch**, into a materialized value the item reads then index, not once per item and field: a 500-item manifest is stored compressed and would otherwise be decompressed up to 300 times for one batch. A plan test with a 500-item publication holds it.
- **The "time uncertain" mark is written once, at insert** (`play_record.time_uncertain`): true when the record's `clock` is not `server`, or when the batch's `sentAt` and the receive instant differ by more than 2 minutes either way. The batch's half is asked of the contract's own `isPlayTimeUncertain`, with the receive instant the transaction's `now()` in whole milliseconds, so there is one definition; the runtime role cannot change the mark afterwards.
- **The overlap check's time range is worked out in the API and compared as plain values.** Written as arithmetic on a column inside the statement, the range was kept out of the index condition by row-level security (the operator is not leakproof), and every probe read all of the display's records. A plan test holds the index condition.
- **Log lines**: one at `info` when a batch dropped records (ids, counts and the count per reason), one at `warn` for overlaps, one at `error` when a stored manifest could not be read. A batch stored whole logs nothing.
- **The daily sum is not read from the index alone.** `play_batch_display_received_idx` carries `records`, but the tenant policy filters on `org_id`, which it does not carry, so each batch row of the day is read from the table. Measured on a laptop: under 1 ms for a display's ordinary day (1 440 batches), about 15 ms for the most a credential can send in a day (43 200). Adding `org_id` to the index's `INCLUDE` would make it index-only; that is a new migration and not needed at these figures.
- **The `404` of 3.2 is confirmed unreadable from a browser.** An unknown path under `/player` is answered by the API's general not-found handler, outside the scope that adds the CORS headers: the preflight is allowed (`204`), and the `404` itself carries no `Access-Control-Allow-Origin`. A browser player against an API without the route therefore sees a network error and retries on its ordinary backoff, never the hourly `404` rule. Read at integration against this API with a path it does not serve; step 5 should not rely on the `404` rule, and the release order of section 11 stays a rule. The replies of the route itself (`200`, `400`, `401`, `413`, `429`) all carry the header (held by test).

### 5.7 Running totals (CMS-78, step 9)

`db/migrations/0032_play_totals.sql`, `apps/api/src/playback-sql.ts`. The summary and its file are added up from two tables of totals; the detail file still reads the records.

**What is stored.** `play_quarter` has one row per screen, item and quarter of an hour of UTC; `play_day` one per screen, item and **day of UTC**, which is not a screen's local day. Both hold the summary's figures: plays, time on screen, the three obscured times apart, first and last, and the uncertain count.

**Why quarters.** Decided: totals are kept in 15-minute blocks of UTC, not in local days. Every zone's midnight falls on a quarter hour of UTC (a test asks PostgreSQL for all of its zones), so the blocks add up to any zone's day exactly, and a site whose zone is changed shows its past in the new zone at once, as 7.5 promises. Nothing is rebuilt.

**Why days as well.** The speed test said so. A playlist longer than 15 minutes plays each item at most once a block, so it has as many blocks as records and blocks alone save nothing. So a figure over a whole range reads the whole UTC days inside it from `play_day` and only the part-days at its two ends from `play_quarter`. A figure per local day (the summary file, `groupBy=day`) is added up from `play_quarter`.

**Measured** on 23 December 2026: 40.2 million records, 100 screens in four zones, 93 days, 12 hours a day, 10 s items, half the screens on a 10-item playlist and half on one of 120 items (20 minutes); PostgreSQL 17 in Docker at its default memory settings on a 4-core cloud machine. Through the API, on the same data; every answer was byte for byte the same before and after.

| Request | Before | After |
|---|---|---|
| Summary, 100 screens, 31 days, by screen and item | 10.0 s on a quiet machine; `422` at the 15 s timeout, three times of three, on a busy one | 0.7 to 1.1 s |
| The same, by item | 8.2 to 14.5 s | 0.8 to 1.3 s |
| Summary, 100 screens, 7 days | 2.1 to 2.6 s | 0.8 to 0.9 s |
| Summary, 1 screen, 93 days | 0.4 to 0.5 s | under 0.1 s |
| Summary file, 100 screens, 31 days (46 MB) | 18.7 to 21.5 s | 12.1 to 13.2 s |
| Summary file, 1 screen, 93 days | 0.6 to 0.8 s | 0.6 to 0.8 s |
| `groupBy=day`, 100 screens, 31 days | 9.2 to 10.6 s | 7.2 to 8.0 s on a quiet machine, 9.4 to 15.1 s on a busy one |

**The gate of 5.4 is met for the page and both files.** `groupBy=day` over many screens is only about a quarter faster and can still be refused as too large; the page does not ask for it (it groups by screen and item, or by item).

**What it costs.** Storing a batch of 6 records took 0.9 ms longer (0.9 to 1.8 ms, four clients adding to the same totals as fast as they could); 100 typical screens send about 1.7 batches a second. On disk, `play_day` is 0.2 GB for these 100 screens. `play_quarter` with its indexes is 6.9 GB: about 1.4 GB for 100 screens on the 10-item playlist, and about 12 GB on the 120-item one, as much again as the records themselves (about US$1.70 a month at 5.3's price). The migration's backfill took 195 s on the 40 million records, in which players' batches wait; on a database of pilot size it is seconds.

**Kept in step by the database.** A trigger on `play_record` (`sec.play_totals_add`) adds what a statement stored to the totals in that same statement, so a record and its totals commit together, whatever code stored it, and a repeated batch adds nothing. `tinnox_app` can read the totals and cannot write them. Two batches of one screen in flight together wait for each other where they meet the same total, in one order, so they cannot deadlock.

**Retention.** The same 93 days, by the block's own time and with one day more, because a UTC day starts before the records in it (`sec.play_total_purge`, run hourly after the records' purge). Two edges, both for days more than 93 days ago, which the report does not promise: a record that arrived late leaves the summary up to 8 days before it leaves the detail file, and a total can outlive its records by a day. A day's row leaves `play_day` up to a day before its last quarters leave `play_quarter`, so for that one day `groupBy=day` can show what the other groupings no longer do. Totals cannot be rebuilt once their records are gone, and a false record found later (RES-123) can be told apart by its registration only while the record is kept.

The page accepts a valid period of any age. It reads `limits.playRecordRetentionDays` from the session and counts back that many days, including the browser's local date when the page opened. If the period starts before the first of those days, the page warns that playback may be missing (8.2, CMS-280). The request, table and both downloads still cover the chosen period. Raising the limit alone cannot keep totals for 25 months because it also governs the records and stops at 366 days. CMS-194 (keep daily totals for 25 months) stays open and will change the wording.

## 6. Trust

### 6.1 What the report may claim

A play record is the device's own word. The protocol already says a report is "evidence of what the player software believes, not proof of what a physical panel shows" (`packages/contracts/src/player.ts:177-178`; `docs/player-protocol-v1.md:5`).

- The evidence type is **`logged`**, in words "Logged by the player". The spec's two types are `logged` and `sampled` (`docs/tinnox-mvp-spec.md:155`, `:465`).
- **Never "audited", "verified", "certified" or "guaranteed"**, on the page, in the CSV, in help text or in a tender answer. HUI-05 forbids "audited" and "logged" for Huidu rows and speaks of an "audited proof-of-play figure" that leaves Huidu out (`docs/acceptance-tests.md:207`). This build has no audited figure at all. An audited one would need evidence the player cannot forge alone, which is the deferred advertising work (spec `:244`).
- The page is called **"Playback report"** (decision H). "Proof of play" stays the name of the backlog topic, not a word in the product.
- Play records are **not audit rows**. They are in their own tables, and the audit log does not mention them.
- The same honesty as DEC-33 and as "reported showing" in DEC-40: say what was reported, by whom.

### 6.2 Threats and controls

| Threat | What it can do | Control |
|---|---|---|
| **Forged records** from a stolen device token (T8, `docs/security/threat-model.md:88`) or a changed player | Claim any plays for its own display, of items that were really published to that display. | It cannot name another display, another organisation, or an item the publication does not hold: the display is the credential's, the publication is looked up under row-level security and `display_id`, and the item is read from the stored manifest. Back-dating is bounded to 8 days and forward-dating to 5 minutes. Revoking the player ends it. Each batch keeps its `registration_id`, so the records of a registration later found stolen can be told apart. The wording of 6.1 is the last control: the report never claims more than "the player said so". |
| **A cloned player** (T7, `docs/security/threat-model.md:87`): a copied browser profile running in two places with one token | Both copies record honestly, with different batch ids, and every count for that screen doubles. | Not prevented. The heartbeat's sequence rule makes the two copies fight, which shows as a screen whose reports are ignored as stale. Overlapping records in one zone of one screen are the sign; step 3 adds a check that counts them per batch and logs it. A residual, with T8's. |
| **Inflated counts** in one record | Claim millions of plays in 300 seconds. | `plays` is bounded by the item's own duration in the manifest (2.2). |
| **Replay** of a captured batch (T4) | Double the counts. | TLS; the unique `(display_id, batch_id)`; the 8-day window once the batch row is purged. |
| **A flood** | Fill the database. | Body limit 32 KiB, 100 records a batch, 30 batches a minute per credential, 400 000 records per display per 24 hours counted in the database, and removal by the server's own `received_at`. One stolen credential can therefore add at most about 108 MB a day (derived), until it is revoked. |
| **Another organisation's ids** in a batch | Probe whether an id exists. | A never-issued id, another display's and another organisation's get the same answer: the record is dropped and counted (3.2). |
| **A lying clock** | Put plays at the wrong time. | The server's `received_at` is beside every `ended_at`; the window; the "time uncertain" mark (3.6). |
| **A revoked player** still sending | Add records after revocation. | `401` at the credential lookup; a request already past it writes only while the registration is active (D8). |
| **Operator side: another organisation's id** in a filter | Learn that it exists. | A screen id that is not a screen of the session's organisation answers `404`, as an id never issued does (DEC-35). An item id that matches nothing gives an empty report, the same for every id. `tests/integration/cross-org.test.ts` needs a case per new route and table, `roles-matrix.test.ts` a row per route. |
| **Formula injection through the CSV** | A media or screen name such as `=HYPERLINK(...)` runs in the reader's spreadsheet. | Every text cell is quoted, and a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with a single quote. Held by a test with hostile names. |
| **A heavy report** | Tie up the database. | The limits of 7.3, the screen limit above all; the read-only transaction and the pool's statement timeout; the operator rate limit. |

What stays open, to be written as a threat-model row and a residual in step 3: a holder of a device token can write a false history for that one screen, and nothing in the system can tell it from a true one.

## 7. The operator side

### 7.1 Permission (decision A)

A new key, **`report.read`**, held by **all four roles**. The roles record reserved exactly that: Owner, Admin, Editor and Viewer, "default only" (`docs/portal-v2/stage-c-roles-decision.md:136`). A Viewer already sees every screen, all content and each screen's reported status (`:25`); the report adds how often, not what. The key joins `PERMISSION_KEYS` and the `VIEWER` list of `ROLE_PERMISSIONS` (`packages/domain/src/permissions.ts:11`).

Why a key of its own and not `org.read`: Yodeck has a "report viewer" group (gap analysis `:428`), and a customer may one day want the report kept from Viewers. With its own key that is one line in the role table.

### 7.2 Routes

| Route | Key | Returns |
|---|---|---|
| `GET /api/reports/playback` | `report.read` | The summary: one row per screen and item (or per item, or per day), with plays, seconds on screen, first and last time, and the obscured seconds apart. JSON. |
| `GET /api/reports/playback/export?kind=summary` | `report.read` | CSV: one row per screen, item and local day. E2E-03's "per-item counts". |
| `GET /api/reports/playback/export?kind=detail` | `report.read` | CSV: one row per record, the Y4 columns. |

All three are reads: `noAudit('read_only')` in `ROUTE_PERMISSIONS`, no CSRF token, nothing written (decision I).

Query: `from` and `to` as local dates, `displayId` (repeatable, up to 100; none means every screen, and is refused when the organisation has more than 100), `mediaId` or `appId`, `groupBy`.

**Deleted screens stay in the report.** A screen is soft-deleted and its row stays (`db/migrations/0017_display_delete.sql:3-8`), so its records are shown, with "(deleted)" after the name, until they run out of retention. A report for a month must not lose a sign that was taken down in that month.

### 7.3 Limits

| | Limit | If over |
|---|---|---|
| Range | 93 days for one screen; 31 days for more than one | `400`, with the reason |
| Screens | 100 in one request | `400`, with the reason |
| Summary groups | 1 000 rows returned, with a "more" flag | Narrow the filter |
| Detail CSV | 250 000 rows (about 90 MB at about 370 bytes a row; derived) | `422` before any byte is sent, from a bounded count; the message says how to narrow |
| Rate | 10 exports a minute per client address (`perMinute`, `apps/api/src/context.ts:33`) | `429` |

The export is **streamed in pages by key** (per screen, `(ended_at, id)` after the last row sent, on the report index; 5 000 rows a page), each page in its own short read transaction. One long transaction would hold a pooled connection for as long as a slow download lasts. Records are only ever added, and the export fixes the highest `id` at its start, so the pages are consistent. Each page is a read through the session's own organisation handle; the permission is checked once, at the start of the request, as for any request. Headers: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment`, `Cache-Control: no-store`. If the database fails part-way, the status is already `200`: the server then breaks the connection instead of ending the body cleanly, so the browser reports a failed download and not a short file (unverified pending runtime; step 4 tests it). This is the first CSV in the API (media bodies are already streamed, `apps/api/src/media/serve.ts`), so step 4 sets the pattern.

### 7.4 The detail CSV, column by column

UTF-8 with a byte-order mark (so Excel reads the names), CRLF line ends, a header row.

| Column | From | Y4 |
|---|---|---|
| `reported_at_utc` | `received_at` | Reported Date |
| `screen_id` | `display.id` | Screen ID and Screen UUID (we have one id) |
| `screen_name` | `display.name` as it is at export | Screen Name |
| `screen_tags` | The screen's tags at export, joined with `;` | Screen Tags |
| `item_type` | `image`, `video`, `document` or `app` | A document's pages are added together under the document in the summary file (CMS-17 section 6.1); the detail file names each record's page, an `image` |
| `item_id` | `media_id` or `app_id` | Media ID |
| `item_name` | The media's or app's name at export; "Deleted app" when gone | Media Name |
| `item_tags` | The media's tags at export | Media Tags |
| `played_until_utc` | `ended_at` | Playback Date (time play ended) |
| `played_until_local`, `time_zone` | `ended_at` in the site's zone, and the zone's name | |
| `duration_ms` | `duration_ms` | Media Duration (ms) |
| `plays` | `plays` | |
| `zone` | 0 for the main zone | |
| `publication_id` | The "publication version" of spec 6.11 and MON-06's "version id" | |
| `end` | `completed`, `running`, `cut`, `failed` | |
| `obscured` | `none`, `emergency`, `slate`, `hidden` | |
| `time_source` | `clock`, and `uncertain` when 3.6 marks it | |
| `evidence_type` | `logged` | |

Names and tags are **as they are when the file is made**, not as they were when the item played; the ids are what is fixed. The page says so beside the download button; the file itself holds only the header row and data, so it stays machine-readable.

One difference from Y4 to note: Yodeck's "Media Duration" is the media's length. Ours is the time on screen in this record, which is what a count of seconds needs.

### 7.5 Time zones (decision G)

- Stored in UTC; shown in the site's local time (`docs/tinnox-mvp-spec.md:155`, `:285`). A screen's zone is its site's (`site.timezone`, `db/migrations/0001_schema.sql:70`).
- **A date range means days on each screen's own clock.** "1 to 30 November" for a screen in Perth and one in Sydney covers each sign's own November. The summary's days are local days too.
- The CSV carries both the UTC and the local time, and the zone's name, so nothing depends on the reader's spreadsheet.
- A day with a daylight-saving change is 23 or 25 hours long; totals for that day are what they are.
- If a site's zone is changed, past records are shown in the new zone (the totals are kept in UTC, 5.7). The UTC columns do not move. Once CMS-194 is built, a day older than 93 days keeps the zone it was counted in (DEC-55 G, 2026-12-27).

## 8. The portal

### 8.1 The page

A new entry "Reports" in the navigation, with one page, `/reports/playback`, shown to holders of `report.read`.

- **Filters:** range (Yesterday, Last 7 days, Last 30 days, Last month, or two dates; default the last 7 days), screens (all, or the picker with its search and tag filters, as the emergency panel uses), an item search.
- **The table:** grouped by screen, then item: name with its thumbnail or app icon, plays, time on screen, last played. A switch groups by item across screens instead. Sorted by time on screen.
- **Above the table:** "Logged by the player. Each player reports what its software showed. It cannot see whether the panel was on." and the two download buttons.
- **On a screen's page:** a link "Playback report" that opens the page filtered to that screen.

### 8.2 Honest states

| State | Wording |
|---|---|
| Valid period starting before the first kept day (5.7), with or without rows | A notice between the downloads and the table. For example, on 1 January 2027, "TINNOX keeps playback for 93 days. Playback before 1 October 2026 may be missing from this report and its files." |
| No rows, with that notice | "No playback is kept for this period." |
| No rows, without that notice | "No playback was logged in this period." If none of the listed players has reported, only their notes appear. |
| No batch was ever stored for the screen's current player | "This player has not reported playback." With a hint to reload a browser player or update a device. (A version test is not used: the version is kept only in the 24-hour heartbeat history, and a device's version string needs parsing.) |
| A batch received inside the range said `lost > 0`, or hit the daily limit | "Some records for this screen are missing: the player was offline for too long." or "...this screen reported more than the daily limit." The note goes by the day the batch arrived; the lost records were older. |
| Rows marked uncertain | A note on the row: "Time uncertain: the player's clock was not set." |
| Obscured time exists | A second, smaller figure: "Also 12 min under an emergency message (not counted)." The same for time under a slate or on a hidden page. |

When Refresh finds no rows, the page announces the empty heading it shows. If Refresh still has focus when the toolbar disappears, focus moves to Filter screens. If the person has moved focus elsewhere, it stays there.

Status is a word, never colour alone; the page and its dialog join the route manifest and the axe scans (AGENTS.md, section 5).

## 9. Privacy and where the data is

- **What a record holds:** ids, times, counts and four short codes. No name, no address, no text, no image, nothing about a person who looked at the screen. The player has no camera or sensor in this protocol.
- **Personal information:** none is collected by this feature. The export adds screen, media and tag names, which are the customer's own words and are already in the portal. A customer could put a person's name in a media name; that is the same exposure as the media list, to the same members.
- **Where it is stored:** in the same PostgreSQL database as everything else, in AWS Sydney (DEC-13). No new store, no new provider, no new region.
- **Where it travels:** from the player to the API over HTTPS, and from the API to the member's browser. A CSV is made on request and streamed; **no report file is written to S3 or to disk, and none is e-mailed**, so nothing is left behind to expire and no mail provider sees a report. After the download the file is the customer's.
- **On the device:** the queue is in memory. If question 2 of section 4 leads to a spool on the data partition, it would hold ids and times in clear, as the state file does (RES-104); no content.
- **Logs and audit:** log lines carry ids and counts only. No audit row is written, so no audit detail can carry a name.
- **Retention:** 93 days, removed by the server's clock (5.5). Deleting an organisation is not built (`org.delete` is reserved); when it is, these tables go with the rest through their `org_id`.
- **Later, if a kiosk becomes interactive** (touch, a QR scan counted per person), that is a different kind of data and needs its own review. Nothing here prepares for it.

## 10. Latency and cost (all derived, none measured)

| | Estimate | From |
|---|---|---|
| An item leaves the screen → its row is in the database | 0 to 60 s, about 30 s on average; at most about 65 s online | The 60 s batch wait plus a round trip |
| An item shown alone → its first row | Up to about 6 minutes | The 300 s record, then the batch wait |
| After an outage → caught up | Under 4 minutes for a day of a typical screen; about 17 minutes for a full queue | 1 200 records a minute (3.3) |
| Extra requests | 1 a minute per screen while it plays, against 4 heartbeats a minute today: a quarter more calls on the player API | `heartbeatIntervalSeconds` 15 (`packages/contracts/src/limits.ts:65`) |
| Extra upload per screen | About 1.5 MB a day for a typical screen, 3 MB for one that plays around the clock | 720 or 1 440 small requests with their headers |
| Rows written | About 10 a second for 100 typical screens during their working hours, in about 1.7 transactions a second | 5.3 |
| Storage | 108 MB per typical screen at 93 days; US$1.50 a month per 100 screens | 5.3 |
| Summary, one screen, 31 days | About 134 000 rows from one index range; expected well under a second | Not measured |
| Summary, 100 screens, 31 days (the largest allowed) | About 13 million rows; expected seconds, possibly more than 5, and it must stay under the 15 s timeout | Not measured; this is the gate of 5.4. Measured since: about 1 s from the totals (5.7) |
| Detail CSV, one typical screen, 31 days | About 134 000 rows, about 50 MB | About 370 bytes a row |
| Player memory | 3 to 6 MB for a full queue; nothing on disk | 3.4 |

Step 7 measures the first three rows; step 4 measures the summary and the purge on a seeded table. What step 7 measured is in section 11.1: the first row held (65 s); the second (an item shown alone) and the third (a backlog draining after an outage) were not run.

## 11. Build plan

Models: Sonnet for routine, Opus for ordinary, Fable for hard or security-critical; the reviewer is never the builder's model. The migration takes the next free number at the time (0020 is the newest on main).

| # | Step | Needs | Touches the player | Security-critical | Build / review |
|---|---|---|---|---|---|
| 1 | Contracts: the record, the batch and its reply; the route name; report query and DTOs; `report.read` in `PERMISSION_KEYS` and the role table; the limits; a "Play records" section in `docs/player-protocol-v1.md` | - | No (shared schemas) | Yes (wire contract) | Opus / Fable |
| 2 | Migration: `play_batch`, `play_record`, row-level security, grants, `sec.play_record_purge`, the catalogue snapshot and `sec.*` register, the `EXEMPT_TABLES` and `EXEMPT_FUNCTIONS` entries, `db/upgrade-tests.json` | 1 | No | Yes | Fable / Opus |
| 3 | API, device side: `POST /player/plays` with the rules of 3.2; the daily limit; the housekeeping call; `OTHER_ROUTE_AUDIT`; cases for a repeat, a revoked registration, another display's and another organisation's publication, the time window, the limits; the threat-model row and the residual of 6.2 | 1, 2 | No | Yes (untrusted input) | Fable / Opus |
| 4 | API, operator side: the summary and the two exports; `ROUTE_PERMISSIONS` rows; cross-org and roles-matrix cases; the CSV writer with its injection test; paging by key; the measurement on a seeded table (5.4) | 1, 2 | No | Yes (tenant reads, export) | Opus / Fable |
| 5 | Player 0.7.0: an end event from `PlaybackLoop` in every zone; the recorder (the table of 2.1, `obscured`, the 300 s rule); the queue and its limits; the sender with its backoff, the `404` rule and the last batch on `pagehide`. Only `apps/player-web`; no supervisor or image file | 1 | **Yes** | No | Opus / Fable |
| 6 | Portal: the page, filters, downloads, states of 8.2, navigation, the route manifest, a11y scans | 1; 4 to integrate | No | No | Opus / Opus (frontend round), Sonnet for wording and fixtures |
| 7 | End to end: MON-06 on the simulator (counts within 1 %, upload after an outage), E2E-03 (a month's CSV with per-item counts), zones, an emergency overlay, an old player, the adversarial cases; the measured latency; the points marked unverified pending runtime (the `404` and CORS, the last batch on `pagehide`, timers on a hidden page); the acceptance-test rows, with MON-06 reworded (2.1) | 3 to 6 | Runs it | Yes (it is the proof) | Opus / Fable |
| 8 | A durable queue on the device | The Linux team's answer to question 2 | **Yes**, and their files | No | With that team |
| 9 | Running totals (`play_quarter`, `play_day`): built as CMS-78, section 5.7. Longer retention: DEC-55 G, CMS-194 | The gate of 5.4, or N3 | No | Yes (migration) | CMS-78 |

In parallel: after 1, steps 2 and 5 start together; after 2, steps 3 and 4 run side by side (different route files) with 6 against mocked contracts; 7 is last. Steps 5 and 8 are the only ones that touch a player; step 5 reaches Linux devices in their next signed release, with no work by that team.

Order of release, a rule: the API with the route (step 3) is deployed before player 0.7.0 is served or released. The `404` rule of 3.2 is the fall-back for a rolled-back API, and it is not yet shown to work from a browser.

Later cards, not steps: Huidu "sampled" rows (M3); report files on a timetable; reports per advertiser; the report in the public API (J1).

### 11.1 Step 7 as built: what the journey verified, and what it did not

`tests/e2e/21-playback-report-journey.spec.ts` with `tests/e2e/support/playback.ts`, run on 9 December 2026 against the real stack on a development machine (Keycloak sign-in, the API process, the production builds of player 0.7.0 and the portal, Chromium). No route is answered by the test, with one exception named in its header: one screen's `POST /player/plays` is dropped at the network edge.

**What the comparison rests on.** What a screen showed is read from the player's own DOM: each change of the main zone's revealed layer is stamped by a MutationObserver, on the same clock as the test. That measure is independent of the recorder, the queue, the sender, the server and the page, but not of the play loop, which decides what is revealed; and it shows what was in the DOM, not that pixels were painted.

**How it stays short.** The player sends when 50 records wait or the oldest has waited 60 s. The journey waits for that once. Every other comparison navigates the player page away (`about:blank`): its `pagehide` closes the open records and sends one last batch with `keepalive` (3.5), and the page stays away until the screen is needed again. Before navigating, the test waits for any ordinary batch in flight to be answered; after, it waits until every batch of that load is stored, by its batch id, and one more whose id the page had not sent before (Playwright does not report a `keepalive` request sent as the page goes), so an ordinary batch that lands near the navigation is never taken for the last one. No switch was added to the product.

**Asserted, on the simulator (a browser player):**

- **The journey (MON-06).** An Admin pushes a playlist of two 5-second images from the portal; the paired player plays it; its batches are stored; the "Playback report" page shows the screen and both items, with the API's figures in words. For each item, the report's time on screen is within 250 ms plus 20 ms per showing, and within 1 %, of the time the DOM showed it outside any emergency message. Its plays equal the passes the DOM showed completed with nothing over the content; one more is allowed only for the item on screen at a navigation away that had been up for its whole hold, and one either way for a pass that ended within 1 s of an emergency message's edge. In the runs the time differed by under 10 ms an item and the plays were exact.
- **The last batch when the page is navigated away** (unverified pending runtime until now): a `keepalive` request that needs a CORS preflight is sent by Chromium as the page goes, and was stored 15 to 166 ms after the navigation every time. A browser closed or killed is a different case and was not run.
- **A failed batch sent again.** A player started with no network plays from its own stores; its first batch fails; when the network is back the batch with the same id is answered and stored. Every record that ended before the server first answered that load is marked "time uncertain" (3.6; its clock had no server reading), and the page says so on each row; the queue lost nothing, so the screen has no "missing" note.
- **Decision F.** An emergency message sent while content plays, then cleared: the time under it is apart, left out of plays and time on screen, and shown on the row as "Also … while an emergency message was showing (not counted)." The time apart is within 250 ms of the overlay's time on screen (measured within 10 ms, overlays of 15.5 to 17.7 s).
- **Both files (E2E-03).** The summary and the detail file arrive as downloads from the page, start with the byte-order mark, end their lines in CRLF, parse as CSV with exactly the contract's columns, say `logged` on every row, and add up, per item, to the page's plays, time, time under the message and uncertain rows. The detail file has one row per stored record. They cover minutes of records, not a month.
- **Wording.** The page, after the plain journey, with the emergency note and with the "time uncertain" note, and both files, never use "audited", "verified", "certified", "guaranteed" or "proof".
- **Honest states (8.2).** A paired screen that never got content has the note "This player has not reported playback." and no "nothing logged" line; a screen that did report, over days with no records, shows "No playback was logged in this period."
- **Decision A.** The Owner, the Admin, the Editor and the Viewer each open the report in the portal and see the same figures.
- **Another organisation** lists its own screen and none of these screens or items. Asking for one of these screens by id, alone or beside its own screen, for the summary and for both files, is answered `404 not_found` "The screen was not found.", as an id never issued is; its page shows the load error and no figure.
- **The form** refuses more than 31 days for several screens and 94 days for one, before asking the API, with the reason in words, and asks for and shows 93 days for one screen. The screen page's "Playback report" link opens the report for that screen.
- **A player whose play batches all fail** (dropped at the network edge) still plays both images, and its heartbeats are answered; the report says it has not reported. This is a 0.7.0 player, not an older one: the suite has no build of an older player.

**Measured** (development machine, local Docker; the evidence file is `playback-latency.json`):

| | Measured | Section 10 derived |
|---|---|---|
| Push answered → first batch stored (ordinary path) | 72.9 to 77.2 s over eleven runs: about 8 to 12 s to get the publication and show it, 5 s for the first image to leave the screen, then the 60 s wait | |
| First item on screen → first batch stored | 65.04 to 65.05 s, every run | Up to about 65 s online |
| Batch stored → visible in the report | 151 to 379 ms over eleven runs: the time to open the page (the report keeps no cache) | |
| Navigation away → its batch stored | 15 to 166 ms, every time it was measured | |
| Back online → the batch that failed offline stored | 5.3 to 8.4 s over seven runs; the backoff waits 2.5 to 5 s after one failure and 5 to 10 s after two | Not the backlog of section 10's third row: one batch, not a drained queue |

**Unverified**, not run by this file:

- **The Linux device.** Everything above is the browser player; nothing ran on a device or under the supervisor.
- **A browser closed or killed**, and a restart that drops queued records (mid-queue, or offline with records waiting).
- **A backlog draining** after a long outage (section 10, third row), and an item shown alone (second row).
- **An item that follows itself** (one record with a count) **and the 300 s split.**
- **Video items and fade transitions**; the journey has two images and cuts.
- **Zones of a layout and apps** in the report.
- **A hidden page** (`obscured: 'hidden'`) and timers on a hidden page: a headless Chromium page stays visible.
- **A month's file** (E2E-03 asks for a month); the files cover minutes of records.
- **The limits beyond the form's**: 93 days answered by the API with records in them, 100 screens, `report_too_large`, and a download that fails part-way.
- **Grouping by item and by day**, and day boundaries on the site's clock.
- **Deleted screens or media** in the report.
- **`recordsLost` shown on the page** ("Some playback for this screen is missing"); only its absence was checked.
- **The daily limit** and its note: integration tests only.
- **A forged or replayed batch end to end**: integration tests only.
- **The `404` of an API without the route, seen from a browser**: read at integration (5.6).
- **MON-06's hour** and the HW run.

**Found by the journey, not fixed here:**

- **Quick changes of the filter are refused.** Each change of the form is a request, and the API answers a member's third report request while two still run with `429` ("A report is still being made. Try again in a moment.", `apps/api/src/routes/reports.ts`). The portal aborts its old request, but the server keeps the slot until the old query ends. A first draft of the test chose "Custom dates" and changed both dates within milliseconds, and the third request was answered `429`; a probe that did the same three times (not kept) was refused in two of the three, and the page then showed that message with "Try again" instead of the newest report. A change of the page's own (a retry when busy) is being made separately.
- **The presets count from the browser's day, the report from the site's (decision G).** In a browser in UTC, a Melbourne screen's records from 13:00 UTC fall on the site's next day, after the end of "Last 7 days", so they are missing from the default report until midnight UTC. The test asks for yesterday to tomorrow for that reason. Not a defect of the rule as decided; it is a surprise for a member reading a screen in another zone.

## 12. Decisions for Michael

Answered by Michael on 2026-12-09 ("All a"): **option a for every letter**, recorded as DEC-42. The recommended option is first in every row; the options not chosen are kept as the record of what was considered.

| | Question | Options | Recommended | What the recommendation costs | Decided |
|---|---|---|---|---|---|
| A | Who may read the report | a) All four roles, through a new key `report.read`. b) Editor and up. c) Admin and Owner only. | **a.** It is what the roles record reserved, and a Viewer already sees all content and status. | A Viewer can download how often everything played. | **a** |
| B | What is stored | a) Every play record for the whole retention; the summary is computed when asked. b) The same, plus daily totals written with each batch. c) Daily totals only, no per-play rows. | **a.** One table, nothing to keep in step. Step 4 measures it, and 5.4 names the figure at which b is added. | The summary for many screens over a month may take seconds. With c the build is smallest, but MON-06 and the Y4 detail file cannot be met. | **a** |
| C | How long records are kept | a) 93 days for every organisation now; per plan when plans exist (N3). b) 31 days for everyone. c) The spec's 31 days, 13 months and 25 months by plan, now. | **a.** Y4's "3 months", and enough for E2E-03. | The spec's 13 and 25 months are not met until N3 and daily totals exist. c needs plans, which are not built. | **a** |
| D | How records travel | a) A route of their own, `POST /player/plays`. b) Inside the heartbeat, as a new version. | **a.** No heartbeat version, no order to agree with the Linux team, no risk to the emergency reply. | One more request a minute per screen. | **a** |
| E | A restart of the player | a) The queue is in memory now; ask the Linux team for a durable queue (step 8). b) Hold the feature on devices until the durable queue exists. c) Also store the queue in the browser player's IndexedDB now. | **a.** | A restart loses up to a minute of queued records and the open record of each zone (at most 300 seconds each) online, and a whole outage if the device restarts while offline. The report says records may be missing; it cannot always say which. | **a** |
| F | Plays under an emergency message or a slate, or on a hidden page | a) Recorded, marked, and left out of the totals. b) Not recorded. c) Counted as played. | **a.** The gap is explained and the totals stay honest. | Two figures on the page where one would be simpler. | **a** |
| G | What a date range means | a) Days on each screen's own clock (its site's zone). b) Days in the reader's browser zone. c) UTC days. | **a.** It is the spec's rule, and "November" means November on that sign. | A report across zones covers slightly different hours per screen. | **a** |
| H | The name and the claim | a) "Playback report", evidence "Logged by the player"; the words "proof", "audited" and "verified" appear nowhere in the product. b) Call it "Proof of play". | **a.** | Tenders that ask for "proof of play" are answered with a sentence that explains the term. | **a** |
| I | Is a download recorded in the audit log | a) No: it is a read, and reads are not audited (D3). b) Yes, one row per export, naming who and the range. | **a.** | Nobody can later see who downloaded a report. b changes the audit rule for one route. | **a** |
| J | Is recording on for everyone | a) Yes, for every organisation, with no switch. b) A switch per organisation, off by default, as Yodeck has. c) Only on a paid plan. | **a.** Plans are not built, and the data is cheap and holds nothing personal. | Storage grows for customers who never open the report: about 108 MB per typical screen. | **a** |

Not a decision for Michael, but waiting on others: the five questions for the Linux team in section 4.

## 13. Register entry

DEC-42 in `docs/decisions-2026-11.md`, added 2026-12-09.
