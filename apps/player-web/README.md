# TINNOX browser player (`@tinnox/player-web`)

The player half of prototype M0: a web page that pairs with a display, downloads the
publication assigned to it, and plays it full screen from local storage.

**This is a browser tab, not a kiosk-grade dedicated player.** It proves the player
protocol, the cache and the renderer in software. It does not start by itself after a
power cut, it cannot stop the browser or the operating system from suspending it, and
the browser may delete its storage. See "Browser limits" before relying on it for
anything.

Protocol reference: `docs/player-protocol-v1.md`. Decisions: `docs/prototype-m0.md`
(D7, D8, D9, D13, D14).

## Run

From the repository root (dependencies are already installed by `npm ci`):

| Command | What it does |
|---|---|
| `npm run dev -w @tinnox/player-web` | Vite development server on `127.0.0.1:5174`. **No service worker**, so no offline reload. |
| `npm run build -w @tinnox/player-web` | Production build into `apps/player-web/dist`, including `sw.js`. |
| `npm run build:device -w @tinnox/player-web` | The Linux device's build into `apps/player-web/dist-device` (below, "The device build"). |
| `npm run preview -w @tinnox/player-web` | Serves the build on `127.0.0.1:5174`. Use this to test offline reload. |
| `npm run typecheck -w @tinnox/player-web` | Type check the page and the service worker. |
| `npx vitest run --project unit apps/player-web` | Unit tests of this app only. |

Open the player as **`http://localhost:5174`**, not `http://127.0.0.1:5174`: the API
allows the browser player exactly one CORS origin (`PLAYER_ORIGIN` in `.env`, default
`http://localhost:5174`). The only other origin it can allow is the Linux device's
loopback origin, and only when `PLAYER_DEVICE_ORIGIN` is set
(`docs/linux-player-build-plan.md`, section 2.5).

### API address

`VITE_API_BASE_URL` (process environment or `apps/player-web/.env.local`) is read at
build time. It must be an origin only, with no path. The default is
`http://localhost:4000`, which is the API's default `API_PUBLIC_ORIGIN`. The two must be
the same string: the API puts `API_PUBLIC_ORIGIN` into the signed media URLs, and the
player refuses a media URL on any other origin. A production build refuses a plain
`http://` API unless it is a loopback address. The value is written into the
Content-Security-Policy of `index.html` and into the script; nothing in the build is
secret.

### Keys

- `d`: open or close the diagnostics panel. `Esc` closes it.
- The panel is closed by default. Problems are recorded there and reported in the
  heartbeat; they are never drawn over content.

## How it works

```
src/core        Logic with no browser dependency (unit-tested with fakes)
  machine.ts      phases and allowed transitions
  sync.ts         manifest polling, backoff, the sync loop
  staging.ts      two-phase update, activation, garbage collection
  download.ts     streamed download with resume and retry
  playback.ts     the render loop: order, durations, watchdog, failure handling
  heartbeat.ts    building and sending status reports
  backoff.ts      exponential backoff and jitter
  errors.ts       fault types, message sanitising, the bounded error list
src/platform    Browser implementations of the interfaces in core/types.ts
  api.ts          fetch client for /player/*
  idb-store.ts    IndexedDB state
  cache-assets.ts Cache Storage for media bytes
  media.ts        SHA-256 (WebCrypto), decode probes
  leader.ts       one-tab-at-a-time guard
src/ui          DOM: the stage (presenter), information screens, diagnostics
sw/             Service worker (sw.ts) and its helpers (deadline.ts, navigation.ts): offline player shell only
build/          Vite plugin: CSP origin and the service worker's file list
```

### Phases

`booting → unpaired ⇄ pairing → idle ⇄ playing`, plus `faulted` (every item of the
active publication failed), `revoked`, `standby` (another tab is the player) and
`resetting`. The table in `src/core/machine.ts` is the whole definition; an event that
is not allowed in the current phase is ignored and logged to the console.

| Phase | Screen | Heartbeat `playerState` |
|---|---|---|
| `unpaired` | "This screen is not paired", requesting a code | none sent |
| `pairing` | The code, large, with a countdown; in windows of at least 480×320 also small at the window's top-left with the signal size (the window in device pixels) under it, for LED walls (CMS-86) | none sent |
| `idle` | Display name and "Waiting for content" | `idle` |
| `playing` | Content only | `playing` |
| `faulted` | Display name and a notice that the content cannot be played | `error` |
| `revoked` | "This player was unregistered" and a reset button; in windows of at least 480×320 also "Unregistered" small at the window's top-left with the signal size under it, for LED walls (MC-B; it fits a 128×128 cabinet). The reset still needs a pointer | none sent |
| `standby` | "The player is already running in another tab" | none sent |

### Pairing

The player asks for a pairing session (`POST /player/pairing`) and shows the 8-character
code. It polls with a secret polling token that never appears on screen. When the code
expires, is consumed or the session disappears, a new code is requested automatically;
repeated quick failures back off (5 s doubling to 2 min). A 429 waits at least the
server's `Retry-After` (capped at 10 min) and never less than that backoff. The session is
kept in IndexedDB so a reload shows the same code while it has at least 20 s left.

When an operator claims the code, one poll response carries the device token. The player
then, in this order: deletes every media cache of this origin, replaces all stored state
with the new registration in one IndexedDB transaction, and starts syncing. If that
response is lost, or the registration cannot be stored, the player starts a new pairing.

### Storage

| Where | What | Notes |
|---|---|---|
| IndexedDB `tinnox-player`, store `kv` | `registration` (ids, display, device token), `activeVersion`, `stagingVersion`, `heartbeatSeq`, `errors`, `pairing`, `clock` (the last known good time and the server clock offset, see "Clock and time rules") | Every record is validated with a zod schema when read; a record that does not match is treated as absent. |
| Cache Storage `tinnox-media-v1:<orgId>:<registrationId>` | Media bytes, one entry per SHA-256 | Written by the page only after length and digest are verified. Keys are synthetic same-origin URLs that are never requested from the network. |
| Cache Storage `tinnox-player-shell-<build hash>` | `index.html`, script, stylesheet | Written by the service worker. No customer content. |

At start-up the player deletes every media cache that does not belong to the current
registration. `navigator.storage.persist()` is requested once at start-up; the answer is
shown in diagnostics and sent in every heartbeat as `storagePersisted`. It is a request,
not a guarantee.

The device token is readable by any script running on the player origin. That is why the
player is on its own origin, loads no third-party code, has a strict CSP and never
builds HTML from strings.

### The device build

`VITE_PLAYER_PLATFORM=device` (`npm run build:device`; the root `npm run build` makes both)
builds the same player for the Linux device of `docs/linux-player-build-plan.md` (step 9) into
`dist-device`. The device's supervisor (`apps/player-supervisor`) serves it on its loopback origin
and keeps everything durable; the browser profile holds nothing.

- **Where it differs.** Only in the platform (`src/platform/platform.ts`), which the build picks:
  `src/platform/selected.ts` is the browser's (IndexedDB, Cache Storage, service worker), and the
  device build loads `src/platform/selected-device.ts` in its place (`platformPlugin` of
  `build/shell-plugin.mjs`). The state is `DeviceStateStore` and the media `DeviceAssetStore`,
  which call the supervisor's state and asset interfaces on the page's own origin through
  `LocalTransport` (`src/platform/local-transport.ts`, a file of `TRANSPORT_FILES` in
  `eslint.config.js`), from the route tables of `@tinnox/player-state`.
- **How media reaches the screen.** The renderer and the staging probe load a stored asset from
  the URL its store opens (`PlayerAssetStore.openUrl`, `src/core/types.ts`). In the browser that
  is a blob URL over the cached bytes. On the device it is the supervisor's media address
  (`/local/media/<store>/<sha256>`), which the `<video>` or `<img>` element streams itself: a
  blob of a large file is a second copy in Chromium's profile on the card, and a player that
  made one for every play wrote each video again each time it played (board card CMS-59).
  `src/platform/no-playback-blob.test.ts` fails when anything but a store reads a stored asset
  as a blob or makes a blob URL.
- **How a download reaches the store.** The device's store takes a download as it arrives
  (`PlayerAssetStore.receive`): `DeviceAssetStore` gathers the bytes into parts of 4 MiB and
  sends each to the supervisor as it fills (`appendPart` of the asset interface), so the page
  holds one part at a time, whatever the file's size, and makes no blob of it. The supervisor
  hashes what it appends and keeps the file only when the count and the SHA-256 match; a
  mismatch comes back as `integrity_mismatch`, as the player's own check gives in the browser.
  A transfer that breaks is resumed into the same upload; one the server restarts from the
  first byte restarts the upload; a failed or aborted download tells the supervisor to drop
  what it holds. Held as one blob, a download took four to five times its size in memory and
  could not be hashed near 2 GiB (`infra/player-image/README.md` 17.5). The browser's store
  answers `receive` with null and is handed one checked blob, as before.
- **What it does not do.** It registers no service worker, opens no IndexedDB and no Cache
  Storage, and never falls back to them. When the supervisor cannot be reached at start, or its
  first read (the registration) fails, the player shows "The player cannot reach its storage on
  this device", with whether the supervisor did not answer or answered in a way the player does
  not understand, and tries again every five seconds. The purge of other registrations' media,
  the purge at pairing and the local reset go through the supervisor. The reset calls
  `POST /local/state/reset` first, which removes the credential, and removes the media after it:
  the page reloads after four seconds whether the reset has finished or not.
- **A supervisor away for a moment.** While the page runs, a call to the supervisor that gets no
  answer, or a `503` (a new supervisor answers the old page so until it has restarted the
  browser), means the supervisor is restarting or being switched by an update. An item that
  cannot be shown for that reason is reported but not counted as failed: the item on screen
  stays, and the loop tries again every 500 ms for up to 60 s (`PlaybackTimings.storeAwayMs`).
  After that it fails as any other.
- **The heartbeat.** `storagePersisted` is `true` (the supervisor's files cannot be evicted) and
  the version is `player-device/<release>` instead of `player-web/<release>`, which tells the
  two apart in `heartbeat_log`. Under the device's launcher (player updates, step 15) it is
  `player-device/<release> r<sequence>`, then after an update's result one letter and a
  sequence (`r12 f13`: release 13 failed and 12 runs again), from `GET /local/update/status`,
  read at start and every 60 s (`deviceVersion` in `src/platform/device-platform.ts`; the
  letters are in `apps/player-supervisor/README.md`, "Updates"). The string has room for one
  result. A release the supervisor skipped because the device's image lacks a feature it needs
  takes it, as `n` and its sequence (`r13 n14`), for as long as the status shows that refusal
  for the release the API names; otherwise it is the launcher's last result (`reportedResult`;
  `docs/linux-player-update-design.md`, section 17.7).
- **Alive.** Every 10 seconds the page sends `POST /local/alive` with its phase; the supervisor
  shows the last report in `GET /local/health`. While a fatal screen is up, or after start-up
  failed, the page sends nothing, so that the watchdog (step 12 of the plan) restarts it. A
  page built into a release reads its release's sequence from its own document, the
  `<meta name="tinnox-release">` element the release builder writes into `index.html`, with no
  request, and sends it in each report, with `reason: "nothing_due"` when it is `idle` with
  content and nothing due now. A supervisor of another release answers `409`: the page is left
  over from before a switch, so it stops reporting until the browser restart replaces it.
- **The proof that each build holds only its own platform.** The build fails when the browser
  bundle holds a device module or the device bundle an IndexedDB, Cache Storage or service worker
  module (`assertPlatformModules`, `build/shell-plugin.mjs`), and `src/build-checks.test.ts`
  builds both and checks that the browser build is the same, byte for byte, with the flag unset
  or set to `browser`.

### Sync and update

Every 15 s (±20 %) the player polls `GET /player/manifest` with `If-None-Match` set to
the active publication. While the server is unreachable the delay backs off from 5 s to
5 min; while an update keeps failing it backs off from 30 s to 10 min. A 429 waits at
least the server's `Retry-After` (capped at 10 min) as well as that backoff, and a
publish hint does not cut that wait short. Coming back online, the tab becoming visible,
and a heartbeat reply naming a publication the player has not tried yet all trigger an
immediate poll.

A manifest is validated with the shared schema (`parseManifest`). A malformed manifest,
an unsupported schema version or a manifest for another display is reported and
otherwise ignored: the current version keeps playing. Since `player-web/0.4.0` the
publication of a refused manifest is remembered as tried when its id can be read
(`syncCycle` calls `onAttempt`), so a heartbeat reply that names it again does not wake
the sync loop and the next try waits for the update backoff. Builds up to 0.3.0 do not
do this: sent a version they do not know, they fetch the manifest again and send a
heartbeat about every 2 seconds until the page is reloaded.

A new publication goes through `stagePublication` (`src/core/staging.ts`):

1. Record the staging version in IndexedDB.
2. Work out which assets are missing from the cache. Check the browser's storage
   estimate; if the update cannot fit, fail with `quota_exceeded` before downloading.
3. Request signed media URLs for the missing assets. URLs on any origin but the API's are
   refused. URLs are requested again when they have under 20 s left, or when the server
   rejects one (401, 403 or 410).
4. Download each asset as a stream. A broken or short transfer is resumed with a `Range`
   request; if the server ignores the range, the transfer starts over. Up to 6 attempts
   with backoff (1 s doubling to 30 s), and at least a 429 `Retry-After`; an attempt that
   added 1 MiB or more resets the count. A transfer with no bytes for 30 s is abandoned.
   More bytes than the manifest states stops the transfer at once.
5. Check the exact length and the SHA-256 digest (WebCrypto). Only then store the bytes.
   (The device build sends the bytes to the supervisor as they arrive instead, and the
   supervisor makes both checks before it keeps them: "The device build" above.)
6. When all assets are stored, read each one back and probe it: images with
   `createImageBitmap`, videos by reaching `canplay` in a detached muted element within
   20 s.
7. Ask the server once more whether this is still the current publication. If something
   newer exists, drop this one and start on the newer (at most 3 hops per cycle). If the
   server cannot be asked, continue.
8. Activate: one IndexedDB transaction checks that the registration is unchanged and not
   revoked, writes `activeVersion` and deletes `stagingVersion`.
9. Garbage-collect.

Any failure in steps 1 to 8 leaves `activeVersion` untouched, so the previous
publication keeps playing. The failure is added to the error list with its code
(`download_failed`, `size_mismatch`, `integrity_mismatch`, `quota_exceeded`,
`storage_error`, `unsupported_media`, `decode_failed`, …). After `quota_exceeded` the
staging record is dropped and what only it needed is removed, to give the space back
(during a hold the old files go instead, and what the update has stays for its next try);
after other failures the staging record is kept as `failed`, so verified assets are
reused by the next attempt. During a hold a `storage_error` removes the old files too,
unless the supervisor could not be reached or answered 503. A call that times out, or a
supervisor that restarts between two parts of a download, does remove them; they are
downloaded again if the old content returns first. Also during a hold, a file that was
stored before the attempt and does not open or decode is removed, so the next attempt
downloads it: once for each file until a publication becomes active or the page restarts.

If the server answers 404 to the media URL request or to a media download, the player
asks for the manifest straight away and, if a newer publication exists, moves to it
without backoff.

The renderer reads `activeVersion` at every item boundary. A video is never cut short
by an activation. A still image's hold is ended early when a new version is activated,
so a long image duration does not delay the switch; the switch is still a clean cut from
one whole item to another. A still that already belongs to the new version keeps its time: the
renderer can read that version before it is told of the activation.

**Garbage collection** deletes a cached asset only when it is referenced by neither the
active version nor the staging version and is not on screen or being prepared. It runs
after a successful activation and again when the renderer has switched versions. If the
state cannot be read, nothing is deleted. While a holding manifest is active ("Screen
paused") nothing is deleted either, unless an update cannot be stored, so the screen's own
content is back without a download (`docs/player-protocol-v1.md` section 5).

### Clock and time rules (manifest v2)

Since `player-web/0.2.0` the player accepts manifest v1 and v2 (`docs/player-protocol-v1.md`
§5). A stored v1 record still loads after the upgrade.

The clock used for time rules is `core/clock.ts` (since step 16 of
`docs/linux-player-build-plan.md`, acceptance test OFF-06): `Date.now()` plus an offset
(`serverTime` of an accepted heartbeat reply minus the local time when it arrived;
round-trip time is ignored), measured again at every accepted reply. A reply is accepted
only when it agrees with the one before it, so one wrong reply moves nothing. Before any
reply is accepted, the clock reads the later of the device clock (plus the stored offset
when it is at most 5 minutes) and a floor, the last known good time carried forward by the
monotonic clock; a device clock outside 2026 to 2100 is not used. Within a run the clock
never steps back by 30 s or less. `core/time-rules.ts` (pure) turns that time into the wall clock of the
manifest's `timeZone` (one `Intl.DateTimeFormat` per zone) and decides which items may play:

- v1: every item.
- Outside working hours: none. The stage goes black, no slate is shown, and the heartbeat
  reports `idle` with no active publication (the portal shows "Standing by").
- Otherwise the items whose availability window holds the local time (from inclusive,
  until exclusive).
- Fail open: when the corrected clock is more than 5 minutes before the publication's
  `createdAt`, or the browser does not know the zone, every item plays.

The rules are checked at item boundaries, so an item can run past an edge by its own
length (v1 to v3; a v4 manifest is checked on the minute, see "Schedules" below); with
nothing playable the loop looks again every `idleRecheckMs`. Diagnostics show
"Time zone", "Local time there", "Clock" (trusted server time, or estimated from the last
known good time or from the device clock), "Clock offset", "Last known good time",
"Corrected at first server time", "Schedule picks" and "Rotation".

The same corrected clock drives the Clock, Date and Countdown apps (manifest v3). The
floor and the offset are stored in the `clock` record (in the browser, IndexedDB; on the
device, the supervisor's state file) when a reply is first accepted, when the offset moves
by more than 30 s, otherwise every 15 minutes while the page runs, and, best effort, when
the page is hidden or unloaded. A restart whose stored record already matches writes nothing
at the first reply. After a reload
without network and with a clock that went back (a device without a clock battery after a
power cut), the clock starts from the stored floor, not from the device clock: it lags the
true time by however long the device was off, and corrects when replies come. A clock that
is ahead is believed until then. The rules, the bounds and the reasons are at the top of
`core/clock.ts`.

### Schedules (manifest v4)

Since `player-web/0.5.0` the player accepts manifest v1 to v5 and refuses 6 (`docs/player-protocol-v1.md`
§5, "Manifest v5"). A v5 manifest is a layout: the items of two to four zones in the one flat
`assets` list, plus `zones` (each zone's rectangle in canvas pixels, item count, transition and
shuffle; zone 0 is the main zone). `ui/stage.ts` (`DomStage`, one per session) owns the canvas,
its rotation and scale, the one resize listener and one box per zone (test ids `content`, then
`zone-1` …; layers `active-layer`, then `zone-1-active-layer` …). Each zone has its own
`DomPresenter` and `PlaybackLoop`; `core/zones.ts` (`ZoneSet`) starts, keeps and stops zones 1
and up when the main loop adopts a new publication, and hands every zone a version 3 view of its
own run (`manifestZones`), so the playback and time-rule code has no zone branches.
`core/session.ts` (`PlaybackSession`) is the only place the main loop and the zone set are built
(lint, `NO_LOOSE_PLAYBACK`), and its `wake()` is the only wake: an activation, also a repair of
the publication already playing, ends the main loop's idle wait or a still's or an app's hold and
wakes the zones with it (LYX-02). A video is never cut: while the main zone plays one, the
zones are woken only for a repair, and a new publication reaches them when the main zone adopts
it after the video. The stage lays its
boxes out with the pure `layoutBoxes` of `core/layout-boxes.ts`, each zone in the scale of the
canvas its own view was planned for (LYX-01). The main zone
speaks for the screen (phase, slates, heartbeat `activeItemIndex`, garbage collection on a change
of publication); a band whose items all fail goes black and is tried again after 30 s. Known
limits (`// shortcut:`): zones adopt a new publication at their own next item, so for up to one
video old and new geometry can share the screen, or, when the canvas or rotation changed, a zone
still on the old one is hidden until it adopts the new publication; removing a zone cuts its
video; heartbeat v1 reports the main zone only.

Since `player-web/0.4.0` the player accepts manifest v1 to v4 (`docs/player-protocol-v1.md`
§5, "Manifest v4"). A v4 manifest holds the items of several playlists in the one flat
`assets` list, plus a `schedule` block: the playlists as consecutive slices (slice 0 is
the default playlist) and the weekly events in priority order. `manifestPlaylists` from
`@tinnox/contracts` gives the slices for every version (one slice for v1 to v3), so the
player code has no version branches. Staging, verification, the quota check, activation
and garbage collection read the flat list and did not change: the media of every playlist
is downloaded and probed before activation, and none of it is collected while the
publication is active.

The player chooses the playlist itself, with no network at the change time.
`playableIndexes` in `core/time-rules.ts` returns the items that may play at a moment,
always from one playlist:

1. v1: every item.
2. Fail open (clock more than 5 minutes behind the publication, or a zone the browser
   does not know): every item of slice 0. For v2 and v3 that is the whole list, as
   before; for v4 it is the default playlist only.
3. Outside working hours: none. Hours outrank the schedule.
4. The events are checked from the top (`coveringSlices`: the playlists of the events
   that cover this minute, in priority order, each once; `eventCovers` from
   `@tinnox/contracts` is the one evaluator). The first of them that has something to
   show now plays; the default playlist plays when none has. "Something to show" is an
   item inside its availability window (apps always count) in a playlist that is not
   being skipped as failed (below).
5. Nothing anywhere: `not_now`, as before.

What follows from that:

- **A playlist that comes on starts at its first item** (or a new shuffle round), with
  its own transition and shuffle. `nextStep` reports it as `restarted`; `switched` still
  means a new publication only, so a change of playlist sends no `version_adopted` and
  triggers no garbage collection. There is no resume at the interrupted item.
- **Minute alignment.** For v4 the hold of an image or an app sleeps in parts to the next
  wall-clock minute and ends early when the item may no longer be shown, so images and
  apps change on the minute, at an event edge and at a working-hours or window edge. A
  video is never cut; it finishes first. v1 to v3 take one sleep as before: their rules
  are checked at item boundaries.
- **A failed event playlist is skipped, then tried again.** When every playable item of an
  event's playlist fails in a row, the playlist is skipped: the next covering event or
  the default playlist plays, the last good item stays on screen until then, and each
  failure is reported as `item_failed` only (no `all_failed`, no cleared stage). The
  playlist is tried again every five minutes (`PlaybackTimings.eventRetryMs`, 300 000 ms)
  while its event is on, at the next item boundary at which the playlist on air is not
  part-way through a run of failures; the skip is forgotten when the event
  ends, so the playlist is tried afresh the next time its event comes on. Each try
  restarts the playlist that was on air at its first item.
  `all_failed` and the `faulted` phase now mean that the default playlist failed.
- **Dates (manifest v8, CMS-199).** An event of version 8 also has a first and a last day,
  null for no limit, and `eventCovers` reads them: the day on which the event started must
  lie within them, so one that runs past midnight on its last day still ends at its own
  time. It begins and ends offline too. The Chrome-tab player reads version 8; the device
  player refuses it until its two releases of stored-state level 4
  (`docs/portal-v2/schedule-event-dates.md` section 4).
- **Daylight saving** follows the wall clock, as working hours do: an event wholly inside
  the skipped hour does not play that day, one that starts inside it starts when the
  clock resumes, and in the repeated hour an event edge applies twice.
- **A wrong clock.** A clock that is wrong but not behind the publication picks the wrong
  event with no signal. Diagnostics shows "Schedule picks" next to "Local time there"
  and "Clock offset": `— (no schedule)` for a manifest that is not v4, `default playlist`,
  or `playlist N of M` for the first event that covers the corrected clock. It names what
  the events ask for, not what is on air after a fallback; "On screen" says what is
  really showing.
- `activeItemIndex` stays the index into the flat `assets`, counted across all playlists.

### Renderer

The stage is the window, black. The publication canvas of a screen with no content rectangle
is scaled to fit and centred (`canvasToViewport` from `@tinnox/domain`). A screen with a
content rectangle is an LED wall behind a sending box that crops a fixed region of the signal
(CMS-87, DEC-46 B): when the rectangle fits the window, the canvas is drawn at scale 1 with the
top-left of its turned footprint at the window's 0,0, so the wall shows the same pixels on any
output mode at least as large as the area (`turnedRect` gives the box's start coordinate; a
whole-canvas rectangle starts at 0,0 at every rotation). When the rectangle does not fit, the
canvas is fitted like any other and the player adds "LED area does not fit" to its errors list
(`core/led-fit.ts`; code `internal_error`, said again every 30 minutes while it lasts). The
emergency layer follows the same placement. The content rectangle is positioned inside the
canvas and content is clipped to it. Sizes are CSS pixels: scale 1 is one signal pixel only at
a device pixel ratio of 1, as the bench measured on the Pi 5 (MC-06, MC-07); nothing pins it. Each item is an `<img>` or
`<video>` filling the content rectangle with `object-fit: contain` or `cover`.

Two layers give a cut with no black frame: the next item is built hidden on top, shown
once it can be displayed (image decoded, or video at `canplay` and `play()` resolved),
and only then is the previous layer removed. Removing a layer revokes its object URL,
unloads its video and detaches its element. The loop keeps one position and one failure
counter and nothing else.

- Images are held for `durationMs`.
- Videos are `muted` and `playsInline`, play once, and advance on `ended`. A watchdog of
  `durationMs × 1.25 + 5 s` skips a video that has not ended by then and reports
  `playback_error`.
- `play()` is waited for at most 5 s. A video that gives no answer is started once more in a
  new element; one that gives none then is a failed item.
- Sound (CMS-242, `docs/sound-on-screens-design.md`, `core/sound.ts`): every video starts muted
  and is given its sound once it is on screen. The setting is the last version 4 heartbeat
  reply's, in memory only, and acts at once, also in the middle of a video. No video is heard
  before the first such reply, when the server no longer takes version 4, under an emergency
  message, behind the full-screen fault screen, or in a zone that is not in the picture. One
  zone is heard: the main one, or the first with a video when the main one has none, of the
  layout on screen, also one that a schedule names.
- All videos with sound go through one Web Audio output (`platform/sound-output.ts`), opened
  when sound is first wanted and kept until the session ends; a screen whose sound was never on
  opens none. A video is unmuted only while that
  output is seen to run, because a video with sound stands still when its output does. A browser
  that refuses sound is asked again at each new video, and the heartbeat says `blocked`; so does
  a device whose image does not list `sound-1`. When the output stops, the video is muted
  and plays on, and a new output is tried after 10 s; once that runs, the video goes on with sound
  in a new element. A video that stands still for 1.5 s after it had sound goes on muted in a new
  element at once. `src/sound.process.test.ts` runs the built player in Chromium, where sound is
  refused and where it is allowed.
- A one-item playlist repeats.
- Shuffle (v2): each round plays every item once in a new Fisher-Yates order; a new round
  never starts with the item that just ended when another item can play.
  `activeItemIndex` stays the index into `assets`.
- Fade (v2, `transition: fade`): only from one image to the next image, 500 ms
  (`FADE_MS`, matching `styles.css`), started when the new layer is revealed. The old
  layer stays in use (so its asset is not collected) until the fade ends or the next item
  starts; the player asks for garbage collection again after `FADE_MS` when the fade
  crossed into a new publication. The first item and anything with a video cut. With
  `prefers-reduced-motion: reduce` there is no animation.
- Rotation (v2): 90 and 270 swap the viewport's width and height, and the canvas is
  turned with a CSS transform (`stageTransform` from `@tinnox/domain`). The canvas keeps
  its size. Pairing and slate screens are not rotated.
- Apps (v3, since `player-web/0.3.0`): `renderApp` from `@tinnox/app-render` (the code
  the portal preview uses) draws the app into a layer marked `data-kind="app"` and
  `data-app-type`. Before mounting, the presenter lays out and shows the canvas, because
  the renderer sizes itself from its box and a hidden canvas has none; if the app then
  fails, the previous geometry is restored. The layer is revealed after the first fit,
  within 15 s, or the item fails with `playback_error` "app could not be drawn". An app is
  held for `durationMs` like an image, always cuts, and needs no download; a publication
  of apps only activates without calling `/player/media-urls`. Times use the manifest's
  `timeZone` (the device zone when the browser does not know it). With
  `prefers-reduced-motion: reduce`, read when the app is drawn, a ticker stands still. The
  renderer uses `textContent`, CSSOM and the Web Animations API only, and fetches nothing.
- An item that cannot be shown (missing from the cache, decode failure, autoplay blocked,
  media error during playback) is reported and skipped after a 500 ms pause.
- If every playable item of the publication fails in a row (items hidden by a window do
  not count), the stage is cleared, the phase
  becomes `faulted`, the heartbeat says `error` with no active item, and the loop tries
  again every 30 s. The player never reports `playing` with nothing on screen. With a
  schedule (v4) this applies to the default playlist only; an event's playlist that fails
  is skipped instead (see "Schedules").

### Heartbeat

Sent every `nextHeartbeatInMs` from the server's last reply (15 s before the first
reply), ±10 %, and within about 2 s of a change of phase, publication on screen, staging
phase or connectivity. It carries: `seq`, the downloaded publication (the stored active
version), the publication and item index on screen, `playerState`, staging progress, the
error list (newest first, bounded by the contract), the build identifier, the
`storagePersisted` flag and `navigator.onLine`.

`seq` is `max(last stored + 1, current time in ms)`, written to IndexedDB in the same
transaction that reads it, so it increases across reloads and when the clock steps back.

Nothing is queued. While the server is unreachable, reports are not sent (backoff 5 s to
60 s, and at least a 429 `Retry-After`) and the next one that gets through describes the
state at that moment. A failed send is shown in diagnostics; it is not added to the
reported error list.

The heartbeat contract (`HeartbeatV1Schema` to `HeartbeatV4Schema`) is strict and has no field
for the storage estimate, so usage and quota are shown in diagnostics only.

Since `player-web/0.6.0` the player sends heartbeat version 2 (CMS-14), which adds the
emergency message on screen. A server without version 2 answers it `400`: the player then
asks again at once in version 1, sends version 1 and asks in version 2 again once an hour (so
a stray `400` from an edge cannot switch messages off for weeks), says so in the console and
in diagnostics (not in the reported error list: the portal already shows a player that
reports version 1 as too old), and shows no emergency messages while on version 1. Only a
`400` does this; a timeout, a 5xx, a 429 or a reply that is not a version 2 reply keep
version 2.

Since `player-web/0.13.0` the player sends heartbeat version 3, version 2 and `run`
(copied players, `docs/licence-copied-players-design.md` section 6). The run is a random id the
page draws once leadership is won, before its first heartbeat, and keeps in memory only: it is
never stored, logged, shown in diagnostics or sent on another route, so every page start, a
reload included, draws a new one. Two pages that send one credential in turn show up on the
server as runs that return. The reply is the version 2 reply. A server without version 3 answers
it `400`: the player asks again at once in version 2 (and, if that is refused too, in version 1),
says so once per version in the console and in diagnostics, and asks in version 3 again once an
hour. Emergency messages stay on in version 2. The Linux device's page is the same code, so the
supervisor does not change.

**Release order.** The API with heartbeat version 3 is deployed before 0.13.0 is served or
released, then the `player-web` release, then a device release. Until then a 0.13.0 player
reports in version 2 and nothing else changes.

Since `player-web/0.14.0` the player sends heartbeat version 4, version 3 and `sound`: `on`,
`muted` or `blocked` (`docs/player-protocol-v1.md` section 8). The reply is the version 2 reply
and the screen's sound setting. A server without version 4 answers it `400`: the player steps
down one version at a time (3, 2, 1), so emergency messages stay on, plays its videos without
sound, and asks in version 4 again once an hour. The API with version 4 is deployed before
0.14.0 is served or released.

### Emergency messages

Decided in `docs/portal-v2/stage-c-emergency.md` (DEC-40); `core/emergency.ts`,
`ui/emergency-layer.ts`, and the renderer `renderEmergency` in `packages/app-render`.

- A version 2 reply names the message to show, or none. None, or another message, takes the
  one on screen down at once; the same one refreshes its countdown.
- `remainingMs` is counted on the monotonic clock from the moment the heartbeat was sent
  (not from the reply's arrival, so a slow reply can only end the message early, never late).
  The wall clock and the server time are never used. The countdown ending takes the message
  down with or without a network, and an id whose countdown ran out is not shown again in that
  session.
- A heartbeat with no valid reply (offline, 5xx, 429, a malformed reply) changes nothing, so a
  cleared message stays on an offline screen until its countdown ends. So does a version 1
  reply after the fall-back.
- Held in memory only: after any restart, revocation or local reset there is none until a
  reply names one. Nothing is written to the state store or the device's supervisor.
- Drawn on `#emergency`, after `#screen` and before `#diagnostics`, over the active
  manifest's content rectangle (its scale and rotation) or the whole window when nothing is
  published; the rest is black. Not a phase: the alive reports, playback, schedules and zones
  carry on underneath, and taking the layer down shows exactly what is playing.
- Fitted as `EMERGENCY_FIT` says: the largest size that fits, the usual floors first, the last
  floors only when the text does not fit there, clipped only beyond (full-width scripts). Three
  fixed colour pairs at 7:1 or better, the severity word and a shape; nothing moves.
- The next heartbeat (after the 2 s minimum gap) names the message drawn; one that could not
  be drawn is not reported. Diagnostics show the heartbeat version and the message.

### Play records

Since `player-web/0.7.0` (CMS-16; `docs/portal-v2/stage-c-playback-report.md`, DEC-42) the
player notes what each zone put on a visible page and sends it to `POST /player/plays`
(`docs/player-protocol-v1.md` section 13). The heartbeat and its versions are not touched.
`core/play-recorder.ts`, `core/play-queue.ts`, `core/play-sender.ts`.

- **A record** is one item in one zone for at most 300 s. It opens when the item is revealed
  and closes when the item leaves the screen: the next item is revealed, the stage is cleared,
  or the zone's loop stops. `end` says how the item's own time ended: `completed` (its hold ran
  out, or its video ended by itself), `cut` (a wake, a schedule edge, or the loop stopped),
  `failed` (its video broke or stalled), or `running` (the record was split, below).
  `durationMs` is the whole time it was visible, on the monotonic clock; `endedAt` and `clock`
  come from the player's clock. `itemIndex` is into the publication's `assets`, so a band's
  record names its zone's offset plus its index in the zone.
- **Passes.** An item that follows itself (shown alone) keeps one record, and `plays` counts
  each completed pass. A pass is counted when the hold ends (or the video ends), on the record
  open at that moment, and never on a later fragment.
- **Splits.** At 300 s, and whenever what is over the content changes, the open records close as
  `running` and new ones open for the same items. The new fragment keeps whether the item's own
  time had ended, but not its passes, so a fragment can end `completed` with `plays: 0`.
- **`obscured`**: `hidden` when the page is hidden, else `emergency` while an emergency message
  is drawn, else `slate` while a full-window screen (the waiting or fault slate) is up, else
  `none`. The diagnostics panel does not count: a person at the screen opens it, and it covers a
  strip at the side.
- **No record** for an item that never became visible, or for 0 ms. A late 300 s timer (a
  hidden page) cuts the record at 300 000 ms. `plays` is held to the server's bound (the
  record's time divided by the item's duration in the manifest, plus one), so a late timer or a
  video shorter than its manifest duration under-claims instead of being dropped whole.
- **A record closed by a stop or a clear** ends as its item's own time ended when it had (a
  completed pass stays `completed`), and `cut` when it had not. The first record after a slate
  opens once the slate is down, so it is not marked `slate`.
- **Faults in the recorder** are logged once and swallowed: they never count as an item
  failure, delay a heartbeat or an emergency message's countdown, or stop playback.
- **The queue is in memory** (decision E): at most 20 000 records, the batch in flight
  included, and nothing older than 7 days. The oldest go first, and every record dropped is
  counted in `lost`, which the next batch carries until a batch that reported it is stored. A
  restart of the page loses the queue and the open records.
- **Sending.** A batch of at most 100 goes when 50 records wait or the oldest has waited 60 s,
  and at most one every 5 s, so a backlog drains at 1 200 records a minute. A batch keeps its id
  (`crypto.randomUUID()`) and records at every attempt; `sentAt` is stamped again. Every `200`
  forgets it, a duplicate included. `400` drops it and says so in the console (it would be
  refused for ever). `413` halves it, on the backoff: the older half under a new id, the rest
  back in front of the queue; a single record still too large is dropped. `401` is revocation,
  as on every route. `404` (an API without the route) keeps the batch and asks again an hour
  later, with the same id, while recording goes on. Every other answer (any other `4xx`, such as
  a `403` from a proxy, a `408` or a `429`; a `5xx`; a timeout; offline; a `200` that is not a
  reply) keeps the batch and retries it with the same id on the backoff: from 5 s, doubling, to
  a nominal 5 minutes, each wait 50 to 100 % of the nominal value (jitter), and never before a
  `Retry-After`. Once the backoff is full that is one request every 2.5 to 5 minutes: at most 24
  an hour, 29 in the first hour. A batch that never gets through is dropped by the 7-day limit
  and counted in `lost`.
- **The storage-lost reload** sends the last batch before it drops the session.
- **On `pagehide`** the open records close (as their item's time ended, or `cut`) and one last
  batch goes with `keepalive`: the batch in flight if there is one, else the oldest waiting.
  Best effort; a killed browser or a power cut sends nothing. New fragments open, so a page that
  lives on keeps recording.
- Diagnostics show the records waiting, the records lost, the last batch stored and the last
  problem.

**Release order.** The API with `POST /player/plays` is deployed before 0.7.0 is served or
released. Until then a 0.7.0 player plays exactly as before and keeps at most 20 000 records.
Against today's API the `404` for this route carries no CORS header, so the browser shows it
to the player as a network error and the one-hour rule does not apply: the player retries on its
backoff, one request every 2.5 to 5 minutes once it is full (at most 24 an hour per screen).
The one-hour rule applies only to an API that answers `404` with CORS headers (a rolled-back
API that still has them).

### Revocation

Any `401` on the manifest, media-URL or heartbeat call means the server no longer
accepts the device token. A rejected media URL alone does not: the player asks for new
URLs, and that request is what answers 401 when the device is revoked.

On 401 the player:

1. stops the sync, heartbeat and playback loops and makes no further API calls;
2. clears the screen and shows "This player was unregistered" with a reset button;
3. rewrites the stored registration without the token and with `revokedAt`, and deletes
   `activeVersion`, `stagingVersion` and the pairing record, in one transaction;
4. deletes every media cache of this origin.

A reload stays on the unregistered screen. Only the reset button leaves it.

**What revocation cannot do.** The player learns of it only from a 401. A revoked player
that is offline, or whose tab is closed or suspended, keeps its cached media and token
and, if it is running, keeps playing the last complete publication. From the moment of
revocation the server gives it no manifest, no media URL and no media, and accepts no
report from it; the cleanup above happens at its first contact afterwards. Until then
anyone with access to the browser profile can read the cached files. Removing content
from a device that will not come back online needs physical access (local reset, or
clearing the site's data in the browser).

### Local reset

Available in the diagnostics panel (two clicks: arm, then confirm) and on the
unregistered screen (two presses at least a second apart, the second within ten seconds of the
first). It:

1. stops all loops and clears the screen;
2. if registered, calls `DELETE /player/registration` once (3 s limit) so the server
   revokes the credential. If the server cannot be reached the reset continues; the
   credential then stays valid on the server until an operator revokes the player, but no
   copy of it remains in this browser;
3. deletes every `tinnox-media-*` cache, empties and then deletes the `tinnox-player`
   database (4 s limit in total);
4. reloads the page, which starts unpaired and requests a new code.

It deliberately leaves the service worker and the shell cache: they hold only the
player's own static files and keep the page loadable offline. It touches nothing else on
the origin. A tab in `standby` cannot reset; use the tab that is running the player.

Pairing again, to the same or another organisation, never reuses cached media: caches are
named by organisation and registration, all media caches are deleted before a new
registration is stored, and any that do not belong to the current registration are
deleted at every start.

### Service worker

Registered only in a production build. Hand-written, no library; it imports only its own
helpers in `sw/` (`deadline.ts`, `navigation.ts`), which the build inlines into one script.

- **Precache:** the files listed by the build (`index.html`, the script, the stylesheet),
  in a cache named after a hash of their contents. Installation is atomic: if one file
  cannot be fetched, the old worker stays.
- **Navigation:** network first with a 4 s limit on the whole answer, body included, then
  the cached `index.html`. This is what makes a reload work offline.
- **Shell files:** cache first; on a miss, the network with a 30 s deadline.
- **Everything else:** not handled. Requests to another origin (the API, media
  downloads) are never touched, so API responses, signed URLs and the device token never
  pass through the worker or its cache. Only `GET` requests on the shell list are ever
  answered from cache.
- **Media** is not served by the worker. The page reads verified bytes from Cache Storage
  and shows them through object URLs. This keeps the worker out of the playback path, so
  a worker update or failure cannot interrupt content.
- **Updates:** a new worker calls `skipWaiting()` and `clients.claim()`. This is safe for
  a running player because the page has already loaded its single script bundle and
  requests nothing more from the shell. The old shell cache is removed on activation; the
  new files are used from the next load. Media caches are never touched by the worker.

The first visit installs the worker; offline reload works from then on (diagnostics,
"Offline shell").

**Moving a screen to a new build.** Nothing reloads a running player, and a manifest
version the running build does not know is refused (the screen keeps its last content).
After a release that adds a manifest version, reload the player page on each screen
**while the screen can reach the player host**: a reload that gets no answer within the
4 s limit shows the old build from the cache, and nothing on the screen says so. If the
error on the screen's Overview tab in the portal stays, reload again. The diagnostics
overlay shows the build ("Build", for example `player-web/0.5.0`).

### One tab at a time

The tab that holds the Web Lock `tinnox-player-leader` runs the player. Other tabs show a
notice and take over when the lock is released (tab closed, crashed or reloaded). Without
the Web Locks API a BroadcastChannel election is used; it is best-effort and has a short
window in which two tabs opened at the same instant could both start. With neither, the
tab runs unguarded. Diagnostics shows which applies.

### Web pages (manifest v6, since `player-web/0.8.0`)

A web item is a third-party page loaded live from its address (CMS-18, DEC-49;
`docs/portal-v2/stage-c-web-pages.md`, sections 3 and 9.4). The page is assumed hostile, and
its address is a secret: it is in the manifest and in the frame's `src`, and nowhere else. No
error message, console line, heartbeat or play record holds it or a part of it.

**Which build shows them.** The Chrome-tab player reads version 6 since 0.8.0 and shows every
web item in a frame. The device player reads it since 0.9.0. The device player of 0.8.0
reported version 6 as `manifest_unsupported_version`, because its supervisor read such a
record and did not store one yet (a new stored format takes two releases,
`docs/linux-player-update-design.md` 7.3); 0.9.0 writes stored-state level 2 and raised
`DEVICE_STORED_MANIFEST_VERSION` to 6. A device takes 0.9.0 only after it has run 0.8.0.
`PlayerPlatform.manifestVersion` is the number each build takes from the server.

**Mode** (`core/web.ts`, `chooseWebMode`), decided per item:

| Where the item plays | Mode |
|---|---|
| A Chrome tab | Frame |
| The device, an image with `web-window-1`, the item on the whole of an unturned screen with no content rectangle and no layout | Window |
| The device, an image with `web-frame-1`, anywhere else | Frame |
| The device, an image with neither | Neither: the fallback image, or the next item. Never a frame |

The device asks `GET /local/web/status` for the two features (`platform/device-web.ts`).

**The frame** (`ui/web-frame.ts`; every attribute is set there and nowhere else):

- `<iframe src>`, never `srcdoc`.
- `sandbox="allow-scripts allow-same-origin"` and nothing else: no top navigation, pop-ups,
  modals, forms, downloads, pointer lock or presentation. The page keeps its own origin
  because most pages break without one. That is safe only while no frame ever holds a document
  of the player's own origin, which every response of that origin refuses
  (`frame-ancestors 'none'` and `X-Frame-Options: DENY`).
- `allow`: 49 features, each set to `'none'` (`WEB_FRAME_WITHHELD`). Nothing is delegated.
- `referrerpolicy="no-referrer"`.
- No input: `inert`, `tabindex="-1"` and `pointer-events: none`.
- Laid out at the item's `pageWidthPx` and the height its box's shape gives that width, then
  scaled to the box by a CSS transform; it follows the zone box, the content rectangle and the
  rotation like any layer.

**A turn.**

- Up to 10 s before its turn (from the start of a shorter item) the page is loaded in a hidden
  layer over the item that shows (`Presenter.prepare`; the loop guesses the next item with
  `peekNext`). A one-item playlist loads its next instance beside the one that shows and swaps.
- At its turn the layer is revealed if the frame's `load` event has fired. If not, the item
  before it stays until the event, or 15 s. Then the fallback image shows for the item's time;
  without one the item fails as `playback_error` and the loop goes on.
- The player cannot see inside the frame. `load` fires for the browser's own error page too (a
  site that refuses to be framed, a DNS failure), within a third of a second; it never fires for
  a server that accepts the request and does not answer. So the report says "shown".
- The frame leaves the document when the next item is revealed: every turn is a fresh load.
- Window mode: `prepare`, then `status` every 300 ms until `ready`, the layer under the window
  (the fallback image, or black) put on the page, then `show`, renewed every 2 s; `hide` when
  the next item is revealed. The device has one window, so a web item that follows another one
  shown in the window is not prepared ahead.
- A play record is written only when the page was shown. A turn with the fallback image, or
  under an emergency message, writes none (`ShownItem.substitute`).

**The emergency message** (`WebGate`): when a message arrives the window is told to hide first,
then every frame, shown or loaded ahead, leaves the document. While the message is active no
web item is prepared or shown: its turn runs with the fallback image or an empty layer under
the message. When the message ends the loops are woken, so the page starts a fresh turn; every
zone's still or app ends its hold with it.

A Chrome-tab player that shows web pages should run in a Chrome profile of its own with nothing
signed in: a shown page can frame other sites, which would open with that profile's sessions
(a residual of the design note, section 5.5).

### Maps and directories (manifest v7, wayfinding step 3.3)

A wayfinding item draws a map of the Wayfinding app (CMS-117; `docs/wayfinding-plan.md`
sections 6.5 and 14.22), and a Directory app is a built-in app that no version before 7 carries
(CMS-142).

**Which build shows them.** The Chrome-tab player reads version 7 since 0.10.0
(`PLAYER_MANIFEST_VERSION`, now 9), the device player since 0.11.0, whose supervisor writes stored-state
level 3 (`DEVICE_STORED_MANIFEST_VERSION` is 7). The device player of 0.10.0 took version 6: its
supervisor read level 3 and still wrote level 2, so version 7 was reported as
`manifest_unsupported_version`. A device takes 0.11.0 only after it has run 0.10.0.

**The map is a file of the publication** (`manifestItemDownloads` of `@tinnox/contracts`: a
media item's file, a web item's fallback image and a wayfinding item's map, typed
`application/json`). It is asked for, downloaded, checked for size and SHA-256, kept, counted in
the room an update needs and collected exactly as a media file is (`core/staging.ts`). Its probe
is not a decode: the stored document is read back, checked again and parsed as JSON, and one that
does not parse is `decode_failed` and removed.

**Drawing** (`core/maps.ts`, `MapScreens`; `ui/presenter.ts`). The stored document is read whole
into memory (`PlayerAssetStore.getBytes`, never a blob: on the device a blob of 16 MiB read
from a response failed with Chromium's profile in RAM, `infra/player-image/README.md` 17.5),
its size and SHA-256 checked again, parsed, and made ready with `prepareWayfindingKioskV2`
once per map and item settings for the session, whichever zone shows it; the last eight
with touch and the last eight without are kept. `renderWayfinding` draws its resting view at each turn, or `renderWayfindingKiosk` where
visitors use it by touch. A map that cannot be read or shown draws "This
map cannot be shown." for the item's time, as a stand-in (`ShownItem.substitute`), so it writes
no play record; a map drawn writes one by its app. Working out the invented shopping centre
(119 directory rows) took 10 to 12 ms in Chromium on a Mac, 30 ms the first time, and 94 ms
on a Pi 5 in Node; in the Pi's browser it is not measured.

**What is closed** (`core/closures.ts`, `MapClosures`; since `player-web/0.15.0`;
`docs/player-protocol-v1.md` section 14, `docs/wayfinding-kiosk-closures-design.md`). While its
content holds a map, shown or on its way, the player asks `GET /player/closures` about once a
minute. Each map that is drawn is told of a change within a second and goes round what is closed,
with a line that says so; a visitor's route waits while a finger is on the glass. Without a
network, without a good answer for 2 minutes, or with a map that is not the published one, the
line says that the screen may not know which
paths are closed, and what was closed stays closed. The page keeps the
answer in its memory only. On the device the supervisor remembers it too
(`platform/device-closures.ts`), so a page that starts again without a network still goes round
what was closed. Either way the line shows after a restart until the first answer.

**The code** is drawn as a QR code; the player never opens it, and the link's token in it is in
no log line, heartbeat, play record or error message.

### Content-Security-Policy

Set by a `<meta>` tag in `index.html`:

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:;
media-src 'self' blob:; connect-src 'self' <API origin>; frame-src https:; worker-src 'self';
manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'
```

`frame-src https:` is for web pages (above): the page may frame `https:` addresses and nothing
else, so never the device's own `http://127.0.0.1:7421`. The build refuses a page whose policy
frames anything else, holds `child-src`, or connects to more than itself and the API origin
(`assertFramePolicy`, `build/shell-plugin.mjs`). It holds in development too: the development
server cannot frame an `http` page.

No inline script or style. `vite.config.ts` maps every bare `zod` import to
`src/zodJitless.ts`, as the portal does, which sets zod's `jitless` option before any
schema is built: otherwise zod probes `new Function` once (code generation for faster
parsing), and the policy, which has no `'unsafe-eval'`, reports that probe as a
violation. Parsing is the same without it.

A `<meta>` policy cannot set `frame-ancestors`; a production
host should send the policy as a response header and add `frame-ancestors 'none'`.

## What the player assumes about the API

Written against `packages/contracts` and checked by reading `apps/api/src/routes/player.ts`
on 2026-11-14.

- CORS for `/player/*` allows the player origin, the request headers `authorization`,
  `content-type`, `if-none-match` and `range`, and exposes `content-range` and
  `retry-after`. No cookies.
- `POST /player/pairing` → 200 or 201 with `PairingCreateResponse`.
- `GET /player/pairing/:id` with the polling token as bearer → 200 with
  `PairingPollResponse`; 404, 401 or 410 mean the session is gone.
- `GET /player/manifest` → 200 `{ manifest }`, 304, or 204 when nothing is published.
- `POST /player/media-urls` → 200 `MediaUrlsResponse` with absolute URLs on the API
  origin; 404 when the publication is no longer the display's current one.
- `GET /player/media/:assetId?...` is authorised by the signed URL alone (no bearer
  header is sent). 200 or 206 with the bytes; 401, 403 or 410 mean "get new URLs"; 404 is
  final for that asset.
- `POST /player/heartbeat` → 200 `HeartbeatResponse`.
- `POST /player/plays` → 200 `PlayBatchResponse` (since 0.7.0; see "Play records" for every
  other answer).
- `GET /player/closures` → 200 `PlayerClosuresResponse` (since 0.15.0).
- `DELETE /player/registration` → 204 or 200. Not in `ROUTES`; see the protocol document.
- 401 on any bearer-authenticated call means revoked.
- Redirects are refused on every call.
- A JSON call is abandoned 15 s after it starts (10 s for `GET /player/closures`) if the response, including its body, has
  not finished. The loop then backs off. Shutting the loop down aborts that read as well.

## Tests

`npx vitest run --project unit apps/player-web` runs the unit tests. They use in-memory
fakes for the state store, the asset store, the API and the presenter, plus
`fake-indexeddb` for the real IndexedDB store. Covered:

- the phase table (allowed and refused transitions, heartbeat state per phase);
- backoff and jitter bounds, including waiting out `Retry-After` on 429;
- staging: success path, reuse of cached assets, URL renewal, resume, and a failure
  injected at every step (storage, quota estimate, URLs, missing asset, broken and
  truncated transfer, oversize response, digest mismatch, `QuotaExceededError`, eviction
  before verification, undecodable and unsupported media, failed activation, changed
  registration, revocation, abort), each asserting that the previous version and its
  assets are intact;
- garbage collection never removing active, staging or on-screen assets;
- manifest handling: 304, 204, repeat of the active publication, malformed, unsupported
  version, wrong display, superseded during download;
- playback order, image durations, looping, video end and watchdog, skipping failed
  items, the all-failed case, switching versions only at an item boundary; shuffle (a new
  seeded permutation per round with no repeat across the boundary, also with windows),
  window skips, nothing due (`not_now`), the manifest index under shuffle, and all-failed
  after the playable items only;
- time rules (`core/time-rules.test.ts`, fixed instants in Australia/Melbourne): a
  daylight-saving day, `24:00`, a closed day, a window edge, fail-open on a clock behind
  the publication and on an unknown zone;
- maps (`core/maps.test.ts`, `core/staging.test.ts`, `core/sync.test.ts`,
  `ui/wayfinding-presenter.browser.test.ts`): a map downloaded by the media routes, checked and
  kept; refused for another hash, a short or broken download, more bytes than the manifest says,
  and a document that is not JSON; counted in the room an update needs; removed with its
  publication; drawn with the network gone; prepared once; the plain state for a document that
  cannot be shown; a Directory app with and without a map beside it, in one playlist and in
  two zones; the device of the first level 3 release refusing version 7. `makeMap`,
  `makeWayfindingItem`, `makeDirectoryItem` and `makeManifestV7` build the test data
  (`core/maps.test-support.ts`);
- manifest v2 to v9 accepted in sync, version 8 with the dates of an event and with the look of a
  text app (CMS-200), version 10 refused, version 8 refused by the device
  (its platform takes version 7 from 0.11.0, `platform/local-transport.test.ts`), and version 6
  refused by a player whose platform stores versions 1 to 5 (the device in 0.8.0); a refused
  manifest's publication is remembered, so a heartbeat hint for it does not wake the loop; a
  stored v1, v4 and v8 record load from IndexedDB. Test data: `makeManifest` in
  `core/fakes.test-support.ts` builds v1, `makeManifestV2` builds v2, `makeManifestV3`
  builds v3 and `makeManifestV4(playlists, events, overrides)` builds v4 (`playlists` are
  `{ items, transition?, shuffle? }` objects, `events` are manifest events);
- schedules: the choice of playlist by day and time, overnight events, priority on
  overlap, a higher event with nothing to show or skipped as failed giving way to the
  next one, fail-open to the default playlist only, hours outranking events; one table
  of real daylight-saving instants (Sydney, Brisbane, Lord Howe), each "does not match"
  row with a control instant at which the same event does match; the order rebuilt per
  playlist and the per-playlist shuffle and transition; a still cut at the minute an
  event starts and a video not cut; no `version_adopted` on a change of playlist; a
  failed event playlist skipped without `all_failed`, tried again after five minutes and
  after its event ended, not kept longer by a clock set back; a v2 still not cut at a
  working-hours edge; a v4 manifest staging the media of every playlist, and garbage
  collection keeping the files of a playlist that is not on air;
- apps: the hold time is `durationMs`, apps ignore windows and obey working hours, and a
  publication of apps only activates with no media request;
- web pages (`core/web.test.ts`): the mode table, the emergency gate (the window hidden
  first, then every frame), the window's turn (waiting until ready, the 2 s renewal, a turn
  never hiding a later preparation's window), loading ahead (10 s before the turn, at once
  after a shorter item, after a video, nothing changed for any other next item), the stand-in
  that opens no play record, a fallback image downloaded and kept as any file, a version 6
  schedule, and a failure reported by the item's place and never by its address, also when
  the error thrown quotes it. `makeWebItem` and `makeManifestV6` build the test data;
- heartbeat contents, sequence numbers across reloads, no queue while offline;
- play records (`core/play-recorder.test.ts`, `play-queue.test.ts`, `play-sender.test.ts`):
  each end, the 300 s split, the split on `obscured` with a pass counted once, zones and their
  offsets, `pagehide`; the queue's 20 000 and 7-day limits and `lost`; the sender through the
  real HTTP client against a mocked fetch: when a batch goes, catch-up, success, duplicate,
  `400`, a lasting `403` (retried until the 7-day limit counts it in `lost`), `408`, `413` (one
  record, and a lasting one on the backoff), `5xx`, `429` and `503` with `Retry-After`, offline
  with the jitter at its bounds, `lost` on the wire, `404` once an hour, `401`, and the
  `keepalive` batch (in flight or waiting); the bound on `plays`; a fault in the recorder; the
  first record after a slate; and in Chromium (`app.browser.test.ts`) the order of `obscured`
  and the `pagehide` batch;
- the HTTP client (headers, no credential on other origins, status mapping) and the
  IndexedDB store (atomic activation, registration replacement, revocation).

**Not covered by unit tests,** because they need a real browser: `DomPresenter` (layout,
layer swap, object URL release), the decode probes, `CacheAssetStore`, the Web Locks and
BroadcastChannel guard, the service worker's event wiring (its deadline and navigation helpers
have unit tests in `sw/`), and `app.ts` (wiring, reset, revocation
cleanup). These belong to the Playwright end-to-end tests in `tests/`. Stable hooks for
them: `html[data-player-phase]`, and `data-testid` values `pairing-code`, `pairing-corner`,
`pairing-corner-code`, `pairing-signal-size`,
`slate-display-name`, `slate-detail`, `canvas`, `content`, `active-layer` (with `data-kind` and, for an app, `data-app-type`),
`revoked-title`, `reset-player`, `revoked-corner`, `revoked-corner-text`, `revoked-signal-size`,
`diagnostics`, `diagnostics-reset`.

**Web pages in a real browser.** Two test files need Chromium (`npx playwright install
chromium` once):

- `src/ui/web-presenter.browser.test.ts` (component project): the frame's attributes and its
  geometry in a box, a band, a turned screen; loading ahead and the swap; the ready rule, the
  fallback image and the skip; window mode against a stand-in for the supervisor; a device with
  neither feature; the emergency rule. `src/app.browser.test.ts` plays a web item through
  `PlayerApp` and reads every heartbeat, play record and console line for the address.
- `src/ui/web-hostile.process.test.ts` (process project, Playwright): a hostile page in the
  player's frame. The top page is served by a real supervisor process and builds its frame from
  `web-frame.ts` itself; the framed pages are the fixtures of `tests/fixtures/web-pages/` on
  another origin. One test for each control: the frame cannot navigate the top page, open a
  window, put up a dialog, start a download or post a form, get a withheld feature, or take
  input; it is asked for with no referrer; no document of the player's own origin loads in a
  frame, directly or nested; the page's real policy refuses an `http` frame and the device's own
  origin; and a framed page's requests to the supervisor, its web routes included, are all
  refused. Each control is taken out by a mutation of `docs/security/mutations.json` and its
  test fails. The fixtures are `http` pages on loopback and the browser is Playwright's
  Chromium on the machine that runs the tests: what the Pi's Chromium does is not shown here
  (`docs/portal-v2/stage-c-web-pages.md` 9.4, "Unverified pending runtime").

**Checked once by hand, not by a repository test** (2026-11-14, headless Google Chrome
on macOS, the production build, a throwaway mock of the player API, 1280×720 window):
pairing and reload during pairing; a second tab standing by; image, H.264 video and
image played in order with at most two layers; a corrupt download, an undecodable image,
a non-video file and a malformed manifest each rejected with the previous version still
playing; resume by `Range`; 45 s with the API down while playback continued, then one
report with a higher `seq`; an offline reload; portrait (1080×1920) and strip
(3840×480 with a content rectangle) canvases measured on screen; revocation cleanup;
both reset paths; replacement of an expired code. That run is evidence that these paths
work in one browser on one day. It was not run against the real API, and it is not
repeated by CI until the Playwright tests exist.

One soak has been run by hand: round 1 on a Raspberry Pi 5 ran this player for 29.5 hours
with 0.033 % dropped frames and no memory creep (26 to 28 November 2026;
`docs/hardware-test-pi5-round-1.md`, section 11). "Can run for weeks" is still a design
property (bounded state, released resources) that has not been measured; the 30-day run is
test T5 of `docs/linux-player-build-plan.md`.

## Browser limits

These are properties of running in a browser. None of them is solved here.

- **Eviction.** The browser may delete IndexedDB and Cache Storage for the origin under
  storage pressure, and some browsers do so after a period without visits. Persistent
  storage is requested, but browsers may refuse, and "granted" still does not survive the
  user clearing site data. After eviction the player finds no registration and shows a
  pairing code. If only media was evicted, the items fail with `storage_error` and the
  player reports it; the next manifest poll finds the active publication incomplete, asks
  the server for the manifest without `If-None-Match`, and stages the same publication
  again, which downloads only the missing files. Until that succeeds (the server must be
  reachable), the missing items are skipped.
- **Private or guest browsing.** Storage is discarded when the window closes, and may be
  unavailable. If IndexedDB cannot be opened the player says so and does not start.
- **Storage quota.** The quota is the browser's decision and varies with free disk space.
  An update that does not fit is refused and the previous version stays. A download is
  assembled in memory before it is hashed and stored (WebCrypto has no streaming
  digest), so one asset briefly needs several times its size in RAM (four to five times
  in Chromium 156, measured on the device build before it stopped doing this); the
  200 MB upload limit can be too much for a small machine. The device build does not
  assemble a download: it sends it to the supervisor in parts.
- **Tab suspension and background throttling.** A hidden or occluded tab has its timers
  throttled, may have video paused, and can be frozen or discarded by the browser to save
  memory. Polling, heartbeats and item timing are then late or stopped, and the portal
  shows the display as stale. The player must be the visible, foreground tab of its
  window. It does not hold a screen wake lock and does not prevent display sleep or the
  screen saver; configure the operating system for that.
- **Autoplay policy.** Videos are muted and inline, which browsers normally allow to
  start without a user gesture. If a browser blocks it anyway, the item is skipped and
  reported as `playback_error`. A video whose sound the browser refuses plays on without it
  (`core/sound.ts`).
- **Full screen.** The page fills the window. Entering browser full-screen or kiosk mode
  is done by whoever sets up the machine (for example `F11`, or starting the browser
  with its kiosk option); the page cannot do it without a user gesture.
- **Codecs.** Whether an H.264 MP4 decodes, and how smoothly, depends on the browser,
  operating system and hardware. The probe checks that the file reaches `canplay`; it
  does not measure dropped frames or sustained performance.
- **Restart of the browser, the operating system or the machine.** Nothing reopens the
  player. There is no boot recovery, no watchdog outside the page and no crash restart.
  When the page is opened again it resumes from storage, including offline, if the
  browser kept the storage.
- **Updates of the browser itself** can restart it or change behaviour without notice.
- **Clock.** Pairing countdown, URL expiry margins and `sentAt` use the local clock. The
  server uses its own receive time for staleness; a wrong local clock mainly causes
  unnecessary URL renewals.
- **Credential exposure.** The device token is in IndexedDB in clear, readable by anyone
  with access to the browser profile or its developer tools.

A dedicated player (the later HDMI route in `docs/prototype-m0.md` section 8) is where
start on boot, process supervision, guaranteed storage and display power control belong.
Nothing in this app should be read as providing them. For the Linux player that is the
device image and the supervisor of DEC-36 (`docs/linux-player-build-plan.md`); the device
build above is this app's part of it.
