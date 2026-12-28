# Linux player for the Raspberry Pi: build plan (option A)

Date: 2026-12-01. Tree: `27bb2a6` (`main`). Status: Michael decided L1 to L7 on 1 December 2026 (section 3), and DEC-36 is decided in the register (`docs/decisions-2026-11.md`). Board card: CMS-42.

This plan builds the dedicated Linux player as option A of DEC-36: the existing browser player (`apps/player-web`) runs in a Chromium kiosk inside a TINNOX device image, and a small supervisor service on the device owns everything that must survive a power cut. DEC-36 is decided in the decisions register (`docs/decisions-2026-11.md`); step 1 of this plan recorded it there.

## How to read this page

- A **step** is one pull request. A **test** (T1 to T5) is hands-on work on the Pi with no code; each test names its pass condition.
- **Size** is S (under a day of agent work plus review), M (one to two days) or L (three or more).
- **Model** is the model that builds the step, chosen by difficulty: Sonnet for mechanical work, Opus for ordinary work, Fable for the hard pieces. Who reviews each step, and why, is in the routing table at the end of section 4.
- **Hands** says whether Michael has to do something at the Pi.
- Paths under "Where" that do not exist yet are proposals.

### What was and was not verified

- Read: the player source (`apps/player-web/src`), the player routes of the API (`apps/api/src/routes/player.ts`), Epic F and Epic K of `docs/implementation-backlog.md`, the offline, update and monitoring tests of `docs/acceptance-tests.md`, `docs/deployment-plan-2026-11-24.md`, the board, the round 1 Pi report (CMS-4), and the DEC-36 draft in the main checkout.
- **Not run:** nothing was built, booted or measured for this plan. Every statement about Raspberry Pi OS, the kiosk compositor, Chromium flags and image tools is from general knowledge and is marked **unverified** where it matters. Step 2 exists to settle them on the real device.
- Not read: the CM5 documentation. Everything about the CM5 is carried over from DEC-20 and Epic F.

---

## 0. Summary

**The goal.** A Raspberry Pi that TINNOX flashes, mounts behind a screen and never visits again: it starts by itself, plays through network loss, comes back after a power cut with its pairing and media intact, and recovers from a hung browser.

**Where we are.** The browser player passed eight of nine checks on a Pi 5 in round 1 (CMS-4, 26 to 28 November 2026). Power cuts failed: in 2 of 5 cuts the screen needed a visit. Everything around the browser was set up by hand.

**The design in one paragraph.** Chromium shows the same player code as today, loaded from the device itself instead of from the player hostname. The player's two storage adapters are swapped: pairing, credential and the active publication go to a small file the supervisor writes atomically, and media goes to plain files on a data partition. Chromium's own profile holds nothing that matters and is thrown away at every start. The operating system is read-only. A watchdog restarts the browser, and then the device, when the player stops reporting that it is alive.

**The plan in one paragraph.** Phase 0 decides DEC-36 and runs two hardware tests that need no code. Phase 1 builds the device image around the player as it is today (steps 2 to 4). Phase 2 builds the supervisor and moves the durable state out of the browser (steps 5 to 12), and ends with the 20-power-cut test. Phase 3 makes the device ready for a site nobody visits: images built in CI, first-boot setup, remote player updates, the clock, and the CM5 (steps 13 to 17). Phase 4 lists what comes later, each with its own plan.

**Three things changed since the discussion on 1 December 2026.**

1. **The refactor no longer blocks player changes.** Groups E and F of the Poteto plan merged on 1 December 2026 (CMS-33, CMS-34), including the steps that touched `apps/player-web`. The player adapters of step 9 can be built as soon as phase 2 starts.
2. **The power-cut test moves from "before the design" to "acceptance of phase 2".** The round 1 report shows two separate reasons to take storage away from the browser. Chromium decides by itself whether stored media may be evicted (it answered no on 26 November and yes on 28 November). And after cut 5 its storage folder for the player was missing at start-up. Supervisor-owned storage is needed for the first reason alone, so the test no longer decides the design; it proves the result.
3. **The image tool is chosen in phase 1, not phase 3.** A separate data partition has to exist when the image is made: a setup script cannot shrink a root file system that has already grown to fill the card. So the first image step is a short spike that picks the tool (step 2).

---

## 1. Evidence from round 1

From the CMS-4 report (https://claude.ai/artifact/JadWJ7VHzjPtu2vfVBDEUB). The test plan itself is on the unmerged branch `docs/cms-4-pi5-hardware-test`; step 1 brings it into `main`.

| Finding | What it means for this plan |
|---|---|
| Test device: Pi 5 8 GB, Kingston 64 GB microSD, Wi-Fi, Raspberry Pi OS with desktop (Debian 13), Chromium 156 | The image moves to the Lite system; eMMC and Ethernet are untested |
| H.264 in one zone passed at every size up to 4K: at most 0.19 % dropped frames, peak 58.2 °C, no throttling | Video in Chromium is good enough for one zone. Two to four zones are untested (T1) |
| 29.5-hour run: 0.033 % dropped frames, memory 935 MB then 973 MB, no creep | No sign of a leak in a day; a 30-day run is still needed (T5) |
| Chromium restarted once by itself overnight, cause unknown; the hand-made launcher reopened it in 3 s | The image needs the restart built in (step 3) and a log that survives a restart (step 4) |
| Chromium refused persistent storage on 26 November, granted it on 28 November | The browser may evict media. Media moves to supervisor-owned files (step 8) |
| Power cut 5: Chromium's storage folder for the player was missing; pairing and media lost | Pairing and credential move to a supervisor-owned file (step 7). Cause not established |
| Power cut 3: the Pi stayed in standby until its power button was pressed (CMS-44) | A hardware or bootloader question, independent of the player (T2) |
| Wi-Fi power saving is on by default | The image turns it off (step 3) |

---

## 2. Design

### 2.1 What exists and is reused

- The player's logic (sync, staging, downloads, heartbeat, playback, schedules) is in `apps/player-web/src/core` and reaches storage only through two interfaces, `StateStore` and `AssetStore` (`apps/player-web/src/core/types.ts`).
- The browser versions of those interfaces are two files: `apps/player-web/src/platform/idb-store.ts` (IndexedDB) and `apps/player-web/src/platform/cache-assets.ts` (Cache Storage). These are the only parts option A replaces on the device.
- The player calls the API cross-origin with its device token. The API accepts exactly one origin on `/player` (`apps/api/src/routes/player.ts`, the CORS block; D7 of `docs/prototype-m0.md`). Signed media URLs are served by the API under the same prefix.
- The API origin is written into the bundle and its Content-Security-Policy at build time (`apps/player-web/build/shell-plugin.mjs`).

### 2.2 What runs on the device

| Part | What it is | Owns |
|---|---|---|
| Image | Raspberry Pi OS Lite, 64-bit, with a boot partition, a read-only root and a writable data partition | Nothing that changes at run time |
| Kiosk session | A single-application compositor that starts Chromium full screen on `http://127.0.0.1:<port>/` and restarts it when it exits | A browser profile in RAM (the session's runtime directory), deleted at every start; on the data partition only when that directory is too small (CMS-77) |
| Supervisor | A Node service (the repository's language, Node 22) listening on loopback only | The state file, the media files, the player bundle, a small persistent log, the watchdog |
| Player | The `apps/player-web` bundle built with a device flag: device storage adapters, no service worker | Nothing durable |

Why the page is served from the device and not from the player hostname: a cold start with no network must not depend on anything kept in the browser profile, and today the offline copy of the page is exactly that (the service worker's cache).

### 2.3 The loopback interface

The supervisor serves three things on one loopback origin, so the page's existing policy (`'self'`) covers all of them:

- the player bundle, with the same security headers the build already defines;
- a state interface that mirrors `StateStore` method for method, each call applied atomically by the one writer;
- an asset interface: store bytes under their SHA-256 (the supervisor hashes while writing and refuses a mismatch), read with range support, list, delete, and report free space less a reserve. As built since 7 December 2026, the bytes of a download arrive in parts, one request each, and the supervisor makes the same check when the last part arrives: the page cannot hold a large file whole (`apps/player-supervisor/README.md`, "An asset in parts").

Rules the supervisor must hold, because other content may one day share the browser (web pages on screens, CMS-18):

- it binds to `127.0.0.1` only;
- it refuses any request whose `Host` is not its own, and any state or asset request that is not same-origin (as built: by a header only a same-origin script can send; and, since 7 December 2026, for the address a `<video>` or `<img>` element streams a stored asset from, by the browser's own `Sec-Fetch-Site` and `Sec-Fetch-Dest`, because an element can send no such header and a blob for every play wrote each video to the card again: `apps/player-supervisor/README.md`, "The media address");
- it sends no CORS headers at all.

### 2.4 Durable state

- **State file.** One small file holding the registration (with the device token), the active and staging records, the pairing session, the heartbeat sequence, the stored errors and, from step 16, the player's clock (the last known good time and the server clock offset). Every change writes a new file, syncs it, renames it over the old one and syncs the directory. A reader therefore sees the old state or the new one, never half of each. The file is readable by the supervisor's user only.
- **Media files.** One directory per registration, one file per SHA-256, written to a temporary name, synced and renamed. Replacing the registration removes every other directory, which keeps today's rule that content never crosses an organisation or a registration.
- **What is not protected.** The token and the media are not encrypted at rest; the Pi has no hardware key store. A stolen device keeps its last content until it reconnects and is revoked. This is recorded as residual RES-104 in step 10 and addressed in phase 4.

### 2.5 Changes outside the device

- **API (step 10).** `/player` accepts a second, configured origin: the device's loopback origin. The check stays an exact match. This is the only server change before phase 4.
- **Protocol.** None. The device pairs on the existing `browser` route and sends heartbeat version 1; its version string tells it apart in `heartbeat_log`. A route of its own, the platform and the temperature need a later heartbeat version, which carries `run` and `sound`, and a migration, and belong to phase 4.

---

## 3. Decisions

Michael decided all seven on 1 December 2026: L2 in his own words ("ok use ts and node is alright"), the other six by accepting the recommendation ("we follow your recommendation for remaining decisions"). Step 1 carries them into the decisions register.

| # | Decision | Decided | Alternative, not taken |
|---|---|---|---|
| L1 | DEC-36: which runtime | Option A, with the supervisor owning all durable state (this plan) | Option B: a native player with mpv |
| L2 | Supervisor language | Node and TypeScript: shares the schemas, the test tools and CI with the rest of the repository | Go or Rust: smaller on the device, but a second toolchain and the schemas written twice |
| L3 | How the page reaches the API | The API accepts the device's loopback origin (step 10) | The supervisor forwards `/player` itself: no API change, and the token could later stay out of the browser, but a larger supervisor now |
| L4 | Remote login on the image | Two builds from one recipe: a development build with key-only SSH, and a field build with no inbound port at all | One build with SSH, restricted by firewall |
| L5 | Hardware | Build and test phases 0 to 2 on the Pi 5 and microSD card TINNOX already has. Order a CM5 development kit with eMMC when T4 fails on the card, or when phase 3 starts, whichever comes first | Order the kit now, so that T4 runs from the start on the storage the product will use (DEC-20) and no time is lost to delivery |
| L6 | What counts as ready | End of phase 2: a supervised pilot. End of phase 3: a site nobody visits | Ship unattended at the end of phase 2 and accept a visit for every player fix |
| L7 | Tracking | One card per phase under CMS-42; CMS-44 stays its own card and is closed by T2 or step 17 | One card for everything |

---

## 4. Steps

### Phase 0: decide and measure (no player code)

| # | Step or test | Where | Done when | Size | Model | Hands |
|---|---|---|---|---|---|---|
| 1 | Decide DEC-36 and bring the documents up to date. Refresh the draft on branch `docs/player-runtime-plan` against `main`, record L1 to L7, merge the round 1 test plan and a summary of its results, point Epic F at this plan, add this plan to the README | `docs/` only | `npm run check:docs` passes; DEC-36 says DECIDED | M | Opus | No |
| T1 | Video in two, three and four zones, with today's browser player on the Pi, at 1376×774 and 1920×1080, one hour each | Test site | At most 1 % dropped frames per zone; no throttling flag; if it fails, record the largest layout that passes | S | n/a | Yes |
| T2 | Power-on after a cut (CMS-44): 20 cuts, recording whether the Pi starts by itself, the power supply model, the replug timing and the bootloader settings | The Pi | 20 of 20 start with no button press, or the cause is named | S | n/a | Yes |

T1 and T2 do not wait for step 1.

**T2, run on 9 December 2026: passed, 20 of 20.** The bench Pi 5 (Model B Rev 1.1), on the official 27 W supply (the firmware reports `max_current` 5000 mA, `usb_max_current_enable` 1), with the baseline bootloader of 11 May 2026 (`66f33f7e`; `BOOT_ORDER=0xf461`, `POWER_OFF_ON_HALT` not set), running the test image of `main` at `b1d0240` and playing. The power was cut at the socket by a smart plug (TP-Link Tapo P110M, switched from the Mac through Apple Home), off for 1 to 60 s: sixteen cuts while playing, and four (cuts 5, 10, 15 and 20) cut a second time 8 s into the boot. Every cut started by itself, with no button press: SSH answered 30 to 33 s and the page reported `playing` 44 to 46 s after the power came back, each a new boot, `get_throttled` 0x0 every time, no half-written media file and no failed unit afterwards. The standby of round 1's cut 3 (CMS-44) did not come back on this supply and bootloader; its cause is not named (round 1's supply and replug timing were not recorded). The CM5's own power-on is still step 17's. Seen on the way: every cut leaves the open journal file unclean, so journald sets it aside (`system@….journal~`, 8 MiB each) and the 64 MB cap (`SystemMaxUse=64M`, 16.4) drops the oldest: after the 20 cuts the journal held the last 5 boots, so a device whose power fails often keeps little history.

### Phase 1: the device image, around today's player

At the end of this phase a flashed card boots to the player with no hand setup. Chromium still loads the remote player hostname and still keeps its own storage, so a power cut can still lose the pairing. This phase replaces the hand-built setup of round 1; it does not yet fix R6.

| # | Step | Where | Done when | Size | Model | Hands |
|---|---|---|---|---|---|---|
| 2 | Image recipe. A short spike picks the tool that can produce three partitions (candidates, all **unverified**: Raspberry Pi's `rpi-image-gen`, `pi-gen`, or a patched stock image), then builds a bootable image from a script on the Mac. A README says how to build and flash | `infra/player-image/` | The Pi boots the image; `/data` is a separate, writable partition; the choice of tool and the reason are written down | M | Opus | Flash and boot |
| 3 | Kiosk session. A kiosk user, the compositor, a Chromium unit that restarts on exit, screen blanking off, cursor hidden, Wi-Fi power saving off, the profile on `/data`, the player address read from one configuration file | `infra/player-image/` | Power on gives the pairing screen with nothing typed; killing Chromium brings it back within 10 s | M | Sonnet | Boot and look |
| 4 | Hardening. Read-only root, no inbound port on the field build (L4), the hardware watchdog, time sync, the clock battery charging, a system log in memory and a small persistent log directory on `/data` | `infra/player-image/` | A file written to the root is gone after a restart; a port scan from the LAN finds nothing on the field build; a frozen kernel restarts the device | M | Opus | Port scan, freeze test |
| T3 | Rerun R1 (pair and play), R5 (server unreachable) and R7 (browser crash) on the image, then 24 hours | Test site | Same results as round 1 | S | n/a | Yes |

### Phase 2: the supervisor and durable storage

| # | Step | Where | Done when | Size | Model | Hands |
|---|---|---|---|---|---|---|
| 5 | Shared types. Move the stored-record schemas and the `StateStore` and `AssetStore` interfaces out of the player into a package both sides import; register it in the import-boundary rules. No behaviour changes | `packages/player-state/`, `apps/player-web` | The player's tests pass unchanged | S | Sonnet | No |
| 6 | Supervisor skeleton. A new workspace with configuration, logging and the loopback server: serves a bundle directory with the security headers, a health answer, and the `Host` and same-origin refusals of section 2.3. In lint, typecheck and unit tests in CI | `apps/player-supervisor/` | Tests prove a foreign `Host` and a cross-origin request are refused | M | Opus | No |
| 7 | State file. The atomic file of section 2.4 behind `StateStore`. One contract test suite runs against both this and the IndexedDB version, so they cannot drift. A fault test kills the process during writes | `apps/player-supervisor/` | Both implementations pass the same suite; after 1,000 killed writes the file always parses and is the old or the new state (`npm run test:state-kills`; the unit run in CI kills 200 times, and the runs at the full count are written down in `apps/player-supervisor/README.md`, "Tests") | M | Fable | No |
| 8 | Media files. The asset interface of section 2.3 behind `AssetStore`: hash on write, range on read, per-registration directories, free space with a reserve. The same shared contract suite as the Cache Storage version | `apps/player-supervisor/` | Both implementations pass the same suite; a wrong hash is refused and leaves no file; a killed write leaves no partial file under a final name | M | Opus | No |
| 9 | Device adapters in the player. Two adapters that call the supervisor, chosen by a build flag; the device build registers no service worker and reports that it is alive every few seconds. At start, on pairing and on a re-pair, the player deletes the media of every other registration through the supervisor's list and delete (section 2.4: the supervisor removes nothing by itself; step 8 provides the calls). A browser test runs the device build against a real supervisor process: pair, publish, play, restart both, still paired | `apps/player-web`, `tests/` | The new e2e test passes; the browser build is byte-for-byte unaffected by the flag | M | Opus | No |
| 10 | API accepts the device origin. A second configured origin on `/player`, validated as a loopback origin, exact match. Integration tests for accepted and refused origins; the protocol document, threat model and control matrix updated; the unencrypted token recorded as a residual | `apps/api`, `docs/` | `npm run check:controls` and `npm run check:docs` pass; a third origin is still refused | S | Opus | No |
| 11 | Put it on the image. The supervisor and the device bundle in the image; a supervisor unit that starts before the kiosk; the kiosk opens the loopback address; the browser profile deleted at each start; a nightly browser restart at a quiet hour. The supervisor keeps its default port 7421 (`DEVICE_LOOPBACK_PORT`), or the API's `PLAYER_DEVICE_ORIGIN` is set to the same port: nothing else ties the two | `infra/player-image/` | A flashed device pairs, plays and survives a restart with no network | M | Sonnet | Flash, pair |
| 12 | Watchdog ladder (acceptance test OFF-08). No "alive" report for 60 s restarts the browser; three restarts in ten minutes restart the device once, but only while the ladder is armed: it is armed by an hour of alive reports with no silence in one run of the supervisor and disarmed before each device restart, so there is at most one device restart per such hour and none before the first (a new device, or the first hour after any device restart, only ever restarts the browser); each event goes to the persistent log. Silence does not only mean a frozen page: a page stuck on a fatal screen (the supervisor answers, but the first read keeps failing) sends one `booting` report and then nothing, by design (`PlayerPlatform.start`), so the ladder logs the browser restarts this causes and does not reboot again and again for a fault the supervisor keeps returning | `apps/player-supervisor/`, `infra/player-image/` | The browser restart of a frozen page is asked within about 61 s of the freeze (60 s after its last report, plus up to a 1 s tick; a page that freezes inside the 120 s start grace, at the grace's end), then Chromium's relaunch time; the ladder is covered by unit tests with a fake clock | M | Opus | Freeze test |
| T4 | Acceptance of phase 2. OFF-03 and OFF-04: 20 power cuts at random moments with the network unplugged. OFF-05: start with no network. Then R1 to R9 again and a 72-hour run | The Pi 5 (again on the CM5 kit once there is one, L5) | 20 of 20 cuts come back playing, paired, with every media file intact; nothing else regresses | M | n/a | Yes, about two days elapsed |

**Gate.** T4 passing makes the device fit for a supervised pilot (L6).

### Phase 3: ready for a site nobody visits

| # | Step | Where | Done when | Size | Model | Hands |
|---|---|---|---|---|---|---|
| 13 | Images from CI. A workflow that runs only when the device folders change, builds both builds of L4, and publishes them with checksums as release files. No image and no key in git | `.github/workflows/`, `infra/player-image/` | A tagged commit produces a flashable image that passes T3 | M | Opus | Flash once |
| 14 | First-boot setup. A device name, Ethernet by default, Wi-Fi from one configuration file, the timezone, and which environment (test or production) the device talks to | `infra/player-image/` | Two devices flashed from one image come up with different names on the right environment | S | Sonnet | Flash two |
| 15 | Player updates without a visit. Starts with a short design of its own: a signed manifest, download in the background, atomic swap, and a return to the previous bundle when the new one does not report alive. Covers the supervisor and the bundle, not the operating system. The design is `docs/linux-player-update-design.md`, DECIDED on 4 December 2026 (DEC-39, all recommendations): the row is done when the design's section 10 "this step" tests pass on a laptop (U12), and supervised pilot devices are reflashed once by hand when the launcher is in the image (U9) | `apps/player-supervisor/`, `docs/` | Acceptance tests UPD-02, UPD-03 and UPD-04 pass for the player bundle | L | Fable | Power cut during an update |
| 16 | The clock. Persist the last known good time and the server clock offset, so a restart with no network and a wrong clock does not run schedules at the wrong time (OFF-06; the shortcut noted in `apps/player-web/src/app.ts`) | `apps/player-web`, `apps/player-supervisor/` | OFF-06 passes | S | Opus | No |
| 17 | The CM5. Flashing the eMMC, the clock battery, automatic power-on (closes CMS-44 if T2 did not), and the handshake with one LED sender at its native canvas (spike K2). A bootloader setting this needs is changed on purpose by a person, never by the image (section 8) | `infra/player-image/`, `docs/` | T4 passes on the CM5; K2 is recorded | M | Opus | Yes |
| T5 | 30-day run on one device, and the 20 cuts on CM5 eMMC (spike K4) | The device | No unexplained restart, no growth in memory, 20 of 20 cuts | S | n/a | Yes, 30 days elapsed |

### Phase 4: later, each with its own plan

| Item | Why it waits | Source |
|---|---|---|
| A later heartbeat version, which carries `run` and `sound` (version 2 is emergency messages, DEC-40, `docs/portal-v2/stage-c-emergency.md` section 8; version 3 is copied players, DEC-60; version 4 is the sound of a screen, DEC-59): platform, version, temperature, throttling; a device route with its migration | Michael deferred the telemetry work on 1 December 2026; it changes the player contract and should still land before stage 1. **Brought forward by DEC-56** with the running image and the last image result: no unattended site starts without it. Temperature and throttling can follow | Gap 5 of `docs/yodeck-gap-analysis-2026-11-28.md`; DEC-36 |
| Restart, reboot, screenshot and diagnostics on command | Needs a command channel | F5; CMS-38 |
| Operating-system updates with two system partitions | **No longer waits (DEC-56, 26 December 2026):** no unattended site is flashed before it has passed the bench. Design: `docs/linux-player-image-update-design.md` | F6 |
| Video played from a file address instead of from memory, or mpv for video zones | Only if T1 fails or a customer needs 4K or HEVC on the CM5 | DEC-22; DEC-36 |
| Encryption at rest, a limit on days offline, wiping a revoked device | A stolen offline device keeps its last content | CMS-42 |
| The Android shell | No customer has asked | DEC-36 |
| Proof of play | A product feature, not a device one | CMS-16 |

### Model routing

Build models follow difficulty; reviews go to a fresh agent that did not build the step. Fable builds two of the seventeen steps and reviews three.

| Step | Build | Review | Why |
|---|---|---|---|
| 1 Documents | Opus | Sonnet | Reconciling a draft some 300 commits old takes judgment; the review is a check of facts and paths |
| 2 Image recipe | Opus, high effort | Opus | Unverified ground, settled by trying on the Pi |
| 3 Kiosk session | Sonnet | Opus | Follows the pattern step 2 sets |
| 4 Hardening | Opus | Fable, only on what the field build exposes | Small, but it is the device's outside surface |
| 5 Shared types | Sonnet | Opus | A move with no behaviour change |
| 6 Supervisor skeleton | Opus | Fable, only on the refusals | Ordinary server code; the refusals are the boundary inside the device |
| 7 State file | Fable, high effort | Opus | The hard piece: atomic writes, and what survives a kill |
| 8 Media files | Opus | Opus | Copies the pattern of step 7 |
| 9 Device adapters | Opus | Opus | Ordinary, but it crosses the player and the tests |
| 10 API origin | Opus | Fable | A few lines, under a security rule of `AGENTS.md` |
| 11 On the image | Sonnet | Opus | Wiring what steps 3 and 6 built |
| 12 Watchdog ladder | Opus | Opus | A small state machine with a fake clock |
| 13 Images from CI | Opus | Sonnet | Workflow rules are already held by `npm run check:docs` |
| 14 First-boot setup | Sonnet | Opus | Configuration |
| 15 Player updates | Fable, high effort, for the design and for verify, swap and rollback; Opus for download and scheduling | Opus | Signature checks, and a device that must never be left half-installed |
| 16 The clock | Opus | Opus | Ordinary |
| 17 The CM5 | Opus | Opus | Mostly hands-on |
| T1 to T5 | Sonnet collects the logs and drafts the report | Opus, only to judge an anomaly | Measurement, not design |
| Commit and pull request stage of every step | Sonnet, low effort | n/a | Mechanical |

- Correction rounds stay on the model that built the step. After two rounds that do not converge, the step moves up one tier.
- Effort is medium unless the table says otherwise.
- The session that orchestrates runs on Opus, with sparse check-ins.

---

## 5. Order and what can run side by side

- T1 and T2 can start today. Step 1 can start now: L1 to L7 are answered.
- Phase 1 (image) and steps 5 to 10 of phase 2 (code, all testable on a laptop) touch different folders and can run at the same time. Steps 11 and 12 need both.
- Steps 7 and 8 both add to the supervisor and share the contract-suite pattern; build 7 first so 8 copies its shape.
- Step 10 is independent of every other step and can merge early. It should reach the test site before step 11 is tried on the Pi.
- The stage 1 gates of `docs/deployment-plan-2026-11-24.md` section 5 are a separate track. If the first customer gets a TINNOX-installed sign, add "phase 3 of this plan" to that list.

## 6. Risks

| Risk | How the plan would notice | What then |
|---|---|---|
| The storage itself loses synced writes on a power cut (some microSD cards do) | T4 fails with a state file or media file missing | Rerun on eMMC (L5) before changing the design |
| Chromium on the Lite system with a kiosk compositor behaves differently from the desktop of round 1 | T3 | Fall back to the desktop session started in kiosk mode, as round 1 did |
| Two to four video zones overload the Pi | T1 | Limit video zones per device in the portal, or bring forward the phase 4 video item |
| Reading a large video into memory through the loopback interface is slow or heavy | T4's soak, with a video of several hundred megabytes in the publication, measured on the Pi (step 9's e2e test plays a small image: a measurement on a development machine says little about the Pi's memory) | Bring forward "video from a file address" from phase 4 |
| Chromium degrades over weeks | T5 | The nightly restart of step 11 is the first answer |
| The image grows into a custom operating system | Review of steps 2 to 4 against this plan | Anything not needed by T3 or T4 goes to phase 4 |

## 7. As built: steps 1 and 5 to 10

Built on branch `feat/linux-player` on 1 December 2026, each step reviewed by a fresh agent, then two groups of review fixes and a third for the rest. Commits, oldest first:

| Commit | What |
|---|---|
| `bbf3e8d` | This plan |
| `659bf6e` | Step 5: shared types (`packages/player-state`) |
| `4ff11e7` | Step 6: supervisor skeleton, the loopback server and its refusals |
| `3f99db8` | Step 7: the state file |
| `d9009cc` | Step 8: the media files |
| `f20fccd` | Step 10: the API accepts the device origin |
| `8d1f3e1` | Step 9: the device adapters in the player, and the end-to-end test against a real supervisor |
| `42a6737` | Step 1: DEC-36 decided, documents brought up to date |
| `ea06c0b` | Review fixes A: the supervisor's server, bundle and media files |
| `1040dbf` | Review fixes B: the state file |
| not yet committed | Review fixes C: the remaining findings, and this section |

**Where the build differed from the plan.**

- Step 10 was built before step 9. Step 9's end-to-end test needs the API to accept the device origin, which is the setting step 10 adds (`PLAYER_DEVICE_ORIGIN`).
- Step 1 was built last, after the code, instead of first: L1 to L7 were already decided, and the documents could then describe what had been built.
- The purge of other registrations' media (section 2.4) moved from step 8 to step 9: the supervisor only lists and deletes a registration's media when asked, and the player asks at start, on pairing and on a re-pair, as it already did with Cache Storage. Step 9's row now says so.
- Step 9's "byte-for-byte unaffected by the flag" is proved for the flag unset against the flag set to `browser` (`apps/player-web/src/build-checks.test.ts`), not against `main`'s build: the browser build now reaches its storage through `PlayerPlatform`. That it behaves as `main`'s rests on the unchanged player tests. One difference was found and put back in review fixes C: a failed first read of IndexedDB again shows "The player could not start", not the private-browsing message (B-3).

**What is unverified until the Pi.**

- T3 and T4: nothing of steps 5 to 10 has run on a Raspberry Pi, in Chromium on the device image, or through a power cut. Whether the state file and the media files survive a real power cut is T4; the tests kill processes and stop writes, but cannot cut the power.
- Node 22.18, the lowest version the repository supports and the one in CI: the builds and reviews ran on a laptop with Node 23.10.
- The end-to-end test of step 9 (`tests/e2e/18-device-player.spec.ts`) passed when step 9 was built; it was not run again at the head of the branch, because other sessions held the ports the browser suite needs.
- That Chromium on the device sends exactly `http://127.0.0.1:7421` as its Origin and passes CORS against the deployed https API (steps 9 and 11).

**Findings deferred, with the step that takes them.**

| Finding | Why it is deferred | Taken by |
|---|---|---|
| R6-3 | No caller authentication on loopback: any local process that sends the right `Host` and `X-Tinnox-Local` is accepted, the kiosk user's included, and reads the device token; and a local process could take port 7421 while the supervisor restarts and serve its own page at the device origin. A limit of the design, stated in the supervisor README under "What the refusals do not cover". Step 11 recorded it as residual RES-105 and closed the second half for the kiosk user: its two units and its own service manager may not bind the port (`SocketBindDeny=tcp:7421`, shown in QEMU) | Step 11: recorded (RES-105), awaiting the owner's acceptance |
| R6-4 | Node's own answers before the handler (100 Continue, 400, 431) skip the guard and the headers; they carry no content, and a browser cannot send `Expect`. Written down in the README | No step: an observation |
| R8-5 | The free-space reserve is checked per write, not across concurrent writes; the page downloads one asset at a time and `ENOSPC` is still answered `quota_exceeded`. Written down in the README | No step: an observation |
| R8-7 | A crash between the rename and the removal of an older media-type name leaves two names for one hash; both hold the same verified bytes. Written down in the README | No step: an observation |
| R7-4 | Files kept aside after corruption keep the device token after a revocation or a new registration; deleting them also deletes the evidence. Needs Michael's decision | Michael; then phase 4 (wiping a revoked device, RES-104) |
| R7-5 | At shutdown the port is released before the last state writes finish; a second supervisor must not start until the first has exited. The same holds for the watchdog's armed flag (`watchdog/ladder.json`, step 12), which has no lock: two supervisors on one data directory (on different ports, or overlapping in this window) could each spend the same arming on a device restart. One instance per data directory | Step 11 (the systemd unit) |
| R7-1 (browser half) | `IdbStateStore` does not refuse at the heartbeat sequence cap; a shared contract case would fail it until it changes, and only the page's own clock reaches it | A later change to the browser player |
| R1-3, B-10 | `docs/coding_guide/poteto_pyramid/adoption-plan.md` says "there is no DEC-36": a dated record, true when written, left as written | No step |
| N2 | A page stuck on a fatal screen stops reporting by design, so the watchdog will restart and then reboot it for a fault the supervisor keeps returning. Step 12's row now says so | Step 12 |
| B-6 (port 80) | The supervisor accepts port 80, which the API's `PLAYER_DEVICE_ORIGIN` refuses (an `Origin` header leaves the default port out). A change to the supervisor's configuration, outside fix group C; step 11's row now says to keep the port 7421 or set the API to match | Step 11 |
| N1 (unclosed store) | In the browser build, the `IdbStateStore` opened on an attempt whose first read failed is never closed; the page is on a fatal screen that only a reload ends, so nothing uses it | No step: an observation |

## 8. As built: step 2

Built on branch `feat/linux-player-image` on 2 December 2026; the recipe and the record of the tool choice are in `infra/player-image/README.md`. The tool is rpi-image-gen, pinned by commit. Both builds were built and inspected on the Mac; neither has booted on the Pi yet, so the step's "the Pi boots the image" is still open.

**Where the plan proved wrong.** Sections 1 and 2.2 say the image is Raspberry Pi OS Lite. It is not that image: rpi-image-gen builds it from the same Debian and Raspberry Pi archives, kernel and firmware, with its own package list. What Raspberry Pi OS adds on top is absent unless a step adds it: `raspberrypi-sys-mods`, the first-boot user wizard, Raspberry Pi Imager's OS customisation and the first-boot root resize. Step 3 should expect a Lite-like system, not Lite itself (risk table, second row).

**Decision, 2 December 2026: the image never updates the bootloader.** Neither build changes the Pi's bootloader (EEPROM) or its configuration by itself, at the first boot or later, until the owner decides otherwise: the hardware test Pi keeps its bootloader of 11 May 2026 as the baseline of T2 (CMS-44), and a bootloader change is a deliberate act by a person. As built, rpi-image-gen enabled `rpi-eeprom-update.service` by default; the recipe now turns its switch off, masks the unit, and fails the build, with the inspection and `ci.sh` checking both builds, if the unit is enabled or unmasked or an update is staged on the boot partition (README section 13). The first-boot checks include that the bootloader version is the same as before the card was swapped (README section 5). The risk is in later packages, not today's: the unit runs `rpi-eeprom-update -s -a`, and with `-s` it skips the update while the running bootloader is at or above the package's minimum version (8 May 2025 for the Pi 5 in `rpi-eeprom` 28.40-1), so today's package would have left the 11 May 2026 bootloader alone; Raspberry Pi raises that minimum in later packages, and every build takes the newest one.

## 9. As built: step 13

Built on branch `feat/linux-player-image-ci` on 2 December 2026, stacked on step 2. The workflow is `.github/workflows/player-image.yml`; everything it does but checkout, the artifact steps and `gh release create` is `infra/player-image/ci.sh`, and `infra/player-image/README.md` section 12 says what runs when, how the owner publishes an image and what a published image holds.

- **Triggers.** A pull request that changes `infra/player-image/` or the workflow file, and Run workflow by hand, build both builds, check them and package them as a dry run; they keep only the manifests, inspections, checksums and notes, and publish nothing. A tag `player-image-v<version>` waits for the owner's approval in the deployment environment `player-image-release` once its required reviewer is set (README section 12.2; not set yet, so until then nothing waits), refuses a commit not on `main`, builds the field image, the test image only when that environment's variable `PLAYER_IMAGE_TEST_PUBKEY` is set, and creates a draft release that the owner publishes after T3. A tag ruleset and the environment's reviewer, settings outside git, are what hold (README section 12.2). Step 11 adds the supervisor's and the player's folders to the `paths:` when they enter the image.
- **Release files.** Each image as `.img.gz` (Raspberry Pi Imager and a stock Mac's `gunzip | dd` both take it; macOS has no `xz`), its SHA-256, its package manifest (package versions float, so the manifest is the record) and its inspection, plus `SHA256SUMS`. No signing: the factory image stays unsigned.
- **Least privilege.** Only the release job, which runs for a tag only and after the build, has `contents: write`; it downloads the build job's files and calls `gh` with the job's token. The pull-request job uses no secret and no variable, so a fork's pull request runs the same. No CI image holds a Wi-Fi profile: `build.sh` gained `TINNOX_WIFI_FILE=none`, and `ci.sh` fails if the inspection lists a profile.
- **Proven on the Mac:** `infra/player-image/ci.sh check` in full, both builds, the checks, compression, the check that each `.img.gz` decompresses to the image `build.sh` checked, the checksums and the notes. **Unverified until GitHub runs it:** the workflow itself (a privileged container on `ubuntu-24.04-arm`, the artifact hand-over, `gh release create`), and that `actions/checkout` keeps the tag `ci.sh release` checks. The step is done when a tagged image passes T3.

**Where the plan proved wrong.** Nothing in step 13's row. Section 8 of the step 2 README said only that the CI outputs are the compressed image, its checksum and the manifest; the inspection is published too, since it is what the image was checked against. The images reach a network over Ethernet with no profile at all, through NetworkManager's automatic wired connection (README section 12.3), so a test image from CI is usable with a cable before step 14.

## 10. As built: step 3

Built on branch `feat/linux-player-kiosk` on 2 December 2026. The layer is `infra/player-image/recipe/layer/tinnox-kiosk.yaml` with its files under `tinnox-kiosk.d/`; `infra/player-image/README.md` section 14 says what runs, the configuration file, the checks and how to check it on the Pi.

- **What runs.** `tinnox-compositor.service` starts labwc as the user `kiosk` in a logind session on `tty1` and `seat0`, with no display manager, from `graphical.target`; it pulls in `tinnox-browser.service`, which runs Chromium full screen on the address in `/data/tinnox/player.conf` and is restarted 1 s after it exits, with a brake after three runs in a row shorter than a minute. The user `kiosk` has no password, no shell, no sudo, no SSH key and no group; its device access comes from the seat. The profile is on `/data/kiosk`. No remote debugging port on either build: no flag, and Chromium's managed policy refuses one.
- **The compositor is labwc, not cage** (README section 14.4): the browser is a unit of its own that systemd and step 12's watchdog restart without restarting the display, round 1 ran Chromium under labwc, and labwc can show more than one surface if a customer needs it.
- **Checks.** The build guard fails both builds on a kiosk user that can log in or has a group or key, a kiosk not enabled, an invalid address, a remote debugging flag, a policy that allows debugging or a login prompt on `tty1`; and the field build on a socket unit with a network address or any enabled unit that is not on its reviewed list. Each was tried by planting the fault in a copy of the field build's root. `ci.sh check` passed with both builds.
- **Size.** About 850 MiB more on the root; of the 3 GiB root, 1481 MiB left on the field build and 1470 MiB on the test build. The layout stays. The compressed images grow to about 580 MB.

**Shown on the hardware test Pi**, with the layer's files copied by hand onto the test image built from `main` (README section 14.5), the screen read with `grim` over SSH, the panel not looked at: started as at boot, the pairing page full screen with no cursor and no bubble; Chromium killed, the page back 3.0 s later with the same pairing code; labwc killed, the page back in about 5 s; a crash loop slowed to one start every 30 s after three quick exits. `https://player.test.tinnox-one.com.au/` answered from the Pi.

**Boot with nothing typed, and a fault it found.** After a power-on at 23:29 (made by someone else), the journal shows the compositor and Chromium started 7.4 s after the kernel, on the player address, as `kiosk` on `seat0`, with Wi-Fi up at 11 s and power saving off (`iw`: `Power save: off`), and 627 MiB of memory in use shortly after. No screenshot was taken of that boot. It also showed a fault, fixed since: the browser started before logind had made the session's runtime directory, so the brake's first write failed and the first Chromium exited (restarted 1.3 s later). The brake now runs after the wait for the compositor's socket, and a failed write no longer stops Chromium.

**Wi-Fi: a fault of the chip, explained afterwards.** Twice, after `sudo systemctl reboot` (22:08 and 23:31), the Pi came up but did not join Wi-Fi. The orchestrator found the cause on 3 December 2026 from the Pi's persistent journal: the access point offers WPA2 and WPA3 on one network, NetworkManager chooses WPA3 (SAE), and on a bad attempt the Pi 5's Wi-Fi chip cannot send the SAE login frame (`brcmf_cyw_mgmt_tx: TX Auth frame operation is failed: status=10`, every 12 s), so `wpa_supplicant` times out for ever without falling back to WPA2. It is chance at each attempt: not tied to software restarts, the kiosk or power saving. With `brcmfmac.feature_disable=0x2000000` on the kernel command line (the driver's SAE feature off, so WPA2 only), ten software restarts in a row all rejoined: eight within about 20 s, two after 66 and 95 s, where the access point refused the first association attempts (status 16) and a retry got through. **Owner's decision, 3 December 2026:** the option goes in the test build only, so the bench is reliable; the field build keeps WPA3, because turning it off allows offline guessing of a weak Wi-Fi password from a recorded login, gives up forward secrecy, and would not work on a WPA3-only network. Whether tender requirements demand WPA3 has not been checked. Built: README section 15 (the option, its check in the build and `ci.sh`, and the choices left for step 14). Still not shown: the screen on after a long idle, CPU at rest, and a panel looked at by a person.

**Correction round 1 (independent review, 3 December 2026).**

- *H1, escapes with a USB keyboard, mouse or touch panel:* the managed policy now also turns off developer tools, file dialogs, printing, downloads, extensions, incognito, guest and added profiles, ending processes and the dinosaur game, and blocks `file://`, `chrome://`, `chrome-untrusted://`, `chrome-extension://`, `devtools://` and `view-source:` addresses; each name was found in the image's Chromium binary. `kiosk-browser` starts Chromium without Debian's wrapper, so Raspberry Pi's remote-extensions flags in `/etc/chromium.d` are not applied. No allowlist yet: the API origin is in the player bundle, not readable by the image, and step 14 sets the address per device; step 11 adds it (README 14.1).
- *M1:* the build parses every policy file and checks each key's value; the inspection prints the policy key by key, and `ci.sh` requires them.
- *M2, M3:* no getty link anywhere, logind starts no prompt on other virtual terminals, labwc's Ctrl+Alt+Fn switch removed with an XKB option, and on the field build the getty templates masked (also the serial console's, kept on the kernel command line for kernel messages only); the field list now covers masks, drop-ins and `/etc/systemd/user`; `/usr/bin/chromium` is searched for debug flags. What the guard still cannot see is listed in README 14.6. Virtual-terminal switching is recorded as a residual (README 14.1, 14.4).
- *L1:* no sandboxing option was added, because none could be shown on the Pi (unreachable during the round, and Chromium's sandbox could not run in a container here); they are listed for step 4 (README 14.7).
- *L2:* the browser now waits for a socket that a running compositor listens on (round 2 replaced a first version that compared two clocks and failed after the clock stepped forward). *L3:* the field build refuses a modprobe option that turns off the driver's SAE bit too (Raspberry Pi's own `feature_disable=0x282000` leaves it on, and probably explains the extra bit 21 seen on the Pi: README section 15). *L4, L5* and the observations: documents corrected (README sections 5, 14 and 15).

**Correction round 2 (3 December 2026).** R1: the socket check compares no clocks any more; it looks for the socket in `/proc/net/unix`, which lists only sockets a live process listens on (tried in a container: a live socket passes at once, also with the clock shifted an hour either way; a dead socket file left behind fails after 30 s; a new listener is found within 0.1 s). L6: Chromium gets `GOOGLE_API_KEY=no` and the two client values, so it shows no missing-keys bar. L7: the field build's modprobe check reads every `feature_disable=` value in any line form. L8: the size line above.

**Not verified** (README 14.5): the field image has never booted; the "not set up" page has never been shown; a first boot with no network; keyboard, mouse and touch escapes and virtual-terminal switching; that Chromium loads the policy at all; the GPU without Debian's wrapper; the screen after an hour idle; CPU at rest.

**What a person must do.** Flash the test image of this branch, then check README section 14.6 on it, including two software restarts in a row and the panel after an hour.

**Where the plan proved wrong.** Section 2.2 calls the kiosk "a single-application compositor"; labwc is not one, on purpose (above). The browser's device access needs no group: logind's seat gives it. And a restart delay that grows with each crash cannot be left to systemd: `RestartSteps=` never sets its delay back after a long run (tried on the Pi: after seven kills the eighth, 90 s later, still waited 30 s), so the brake is in the start script.

**Found on the Pi on 3 December 2026, with the step 3 image flashed (README section 14.8).** Two faults, both fixed on `feat/linux-player-supervisor-image`. (1) *A black screen at the first boot:* `systemd-tmpfiles-setup` ran before `/data` was mounted (the partition's device went away and came back while it grew) and made `/data/kiosk` on the root under the mount point, so Chromium had no home on the real `/data`. Every directory under `/data` a unit needs is now made by `tinnox-data-dirs.service` on the mounted `/data` at every boot, from `/usr/lib/tinnox/data-dirs.d` (no layer puts a `/data` line in `tmpfiles.d` any more), the kiosk units and the supervisor require it, and `/data/kiosk` is in the image's data partition too. (2) *A USB keyboard could cover the sign:* Ctrl+T and Ctrl+N opened a blocked tab or a window over the player, which the watchdog cannot see. A udev rule now makes libinput ignore every key device that is not a mouse, touch screen, touchpad or tablet, so no key reaches labwc or Chromium; the build switch `tinnox.kiosk_keys` (default `n`) turns that off for a product with a keyboard or scanner, the owner's decision. No second layer was shipped: no Chromium policy forbids a new tab or window, and a window-counting watcher cannot see a tab; the player page reporting that it is hidden is proposed instead. The build guard, the inspection and `ci.sh` check both fixes.

**Found on the Pi later on 3 December 2026, with the final test image (README sections 14.9 and 15.1).** Two more faults, fixed on `feat/linux-player-supervisor-image`. (3) *No network for a whole boot:* twice in a row the Wi-Fi association failed four times (`status_code=16`, which `brcmfmac` reports for any failed join), NetworkManager's 25 s association timeout then asked a secret agent for a new password because the profile had never connected before (its time of last use is kept in RAM on the read-only root), there is no agent on a sign, and the profile was blocked from connecting until a person intervened; `autoconnect-retries=0` does not lift that block. Now `nm-known-profiles` marks every stored Wi-Fi profile as used before NetworkManager starts, and a NetworkManager drop-in sets `connection.auth-retries=0` and `autoconnect-retries-default=0`, so a timeout is retried with the stored password for ever and every profile, Ethernet's too, is retried after any failure. Reproduced and shown on the Pi (README 15.1); why the joins fail is still unknown, and `feature_disable=0x2282000` (Raspberry Pi's own bits kept) is left to the owner. (4) *A mouse pointer that stays on the sign:* `HideCursor` lasts only until the pointer moves. The compositor now uses a cursor theme whose every cursor is one transparent pixel (Chromium asks labwc for its shapes, so that covers the page too); input is unchanged. The build switch `tinnox.kiosk_pointer` (default `n`) brings a visible pointer back for an interactive product, the owner's decision. The build guard, the inspection and `ci.sh` check both.

**Correction round of 4 December 2026 (README sections 14.8 and 15.1).** Reviewers found that the keyboard fix stopped keys at libinput only: logind still powered the device off on any keyboard's or CEC remote's Power key, and the kernel's console handler still took Ctrl+Alt+Del and terminal switches whenever labwc did not hold `tty1`; a device that is a pointer with keys kept them. The rule now shuts off every device with keys three ways (libinput, the kernel's inhibit, no `power-switch` tag for logind), the board's power button excepted; logind ignores every other key it acts on, `ctrl-alt-del.target` is masked, the compositor runs `chvt 1` first, and the field build refuses `kiosk_keys: y`. A right click in Chromium's kiosk mode was shown to draw no menu. The units that use `/data` now `Wants=` `tinnox-data-dirs.service` instead of `Requires=` it, so one failing tmpfiles line no longer keeps the sign dark. A disconnect during the Wi-Fi handshake still blocks a profile (NetworkManager asks for a new password whatever the fix of 3 December), and anyone in radio range can cause it: `tinnox-wifi-backstop.service` brings a stored profile up again after two minutes disconnected. The build guard now compares the rule line by line and fails on a same-named file or a later drop-in that would undo any of these.

**Decisions of 4 December 2026, delegated by the owner** ("make reasonable decisions here"), made by the orchestrator (README section 14.8):

- *The board's power button no longer powers a field sign off.* One recipe setting, `tinnox.power_button`: `ignore` on the field build (logind ignores the short and the long press, and the udev rule of the keyboard fix no longer excepts the button, so it is shut off like every other device with keys), `poweroff` on the test build, for the bench. Reason: a sign nobody visits that one press switches off needs a site visit, because a Pi 5 stays off until its button is pressed again (a power cycle does start it: 20 of 20 cuts in T2 on 9 December 2026, though power cut 3 of round 1 left the Pi in standby until its button was pressed, CMS-44). The build guard fails a field build whose button can power the device off, and the inspection and `ci.sh` state the behaviour of each build. Holding the button (the firmware's hard power-off) and pulling the plug still switch a field device off; nobody can log in to one to shut it down, so with the read-only root pulling the power is the documented way, and T2 found it starts again by itself when the power returns; should it ever stay in standby, a short press does that from standby (the firmware's doing, which `power_button` does not change). The open observation that `/data` was once repaired by `fsck` after a restart stands. Code change on `feat/linux-player-supervisor-image`; shown in QEMU (a Power key press ignored on the field image, powering off the test image) and by planted faults in the guard, not on the Pi.
- *A touch screen that reports keys on its touch node stays shut off by default* (with `kiosk_keys: n` the rule shuts off every node with keys, pointer or not); a product with such a screen sets `kiosk_keys: y`. The field build refuses `y` today, so the change that introduces that product must relax the field guard, reviewed. No code change.
- *The Wi-Fi driver option on the test build is `brcmfmac.feature_disable=0x2282000`* (changed on 4 December 2026 from `0x2000000`, after the bench run of 100 restarts per value reported the same reject rate and faster, steadier joins; README section 15.2; the owner delegated the choice). The field build keeps the driver's default.

## 11. As built: step 4

Built on branch `feat/linux-player-hardening` on 3 December 2026, stacked on step 3. The layer is `infra/player-image/recipe/layer/tinnox-hardening.yaml` with its files under `tinnox-hardening.d/`; `infra/player-image/README.md` section 16 says what each piece is, why, its switch, what was proved and the checks for the Pi.

- **Read-only root:** Debian's `overlayroot` (`overlayroot=tmpfs:recurse=0`), the mechanism of Raspberry Pi OS's `raspi-config`: the root partition read-only under a RAM overlay, `/data` left as it is, the boot partition mounted read-only. A failure of the overlay falls back to a writable root. Lasting state is on `/data` (the journal, `timesyncd`'s clock file, the test build's SSH host keys) or derived at boot (the machine identity, from the board's serial number, in the initramfs).
- **Watchdog:** systemd drives the Pi 5's hardware watchdog (`RuntimeWatchdogSec=15s`, the most the BCM2712 counter holds by itself; `RebootWatchdogSec=2min`), and a kernel panic restarts after 10 s. It covers a frozen kernel or PID 1, which step 12's ladder, running on that kernel, cannot.
- **Time:** `timesyncd`'s clock file on `/data`, so the clock after a power cut starts at the last time seen. The RTC cell is not charged: no cell is fitted, and Raspberry Pi's documentation does not say that charging with none is harmless; one documented `config.txt` line for step 17.
- **Logs:** the journal in memory (32 MiB) until `/data` is mounted, then on `/data/log/journal` (64 MiB, 256 MiB kept free, synced every minute; every five minutes from CMS-77 until 11 December 2026, when the A/B on the Pi found it saved nothing).
- **Surface (L4):** nothing listens on the field build (in QEMU: no socket, every TCP port reset with the firewall flushed); an nftables rule set drops all unasked inbound traffic but DHCP replies and ICMP, with SSH and mDNS added on the test build; the apt and dpkg timers masked. The kiosk units get `NoNewPrivileges=` and the kernel-facing protections; the file-system protections wait for a Pi.
- **Checks:** the build guard, the command-line check and `ci.sh` gained a check per piece; 32 planted faults each failed the build. `ci.sh check` passed with both builds.

**Booted in QEMU, not on the Pi.** The built disk image (root and boot partitions as built) booted under `qemu-system-aarch64 -M virt` with Debian's kernel and an initramfs made from the image's own root. That showed the three conditions of the step as far as an emulator can (a file written to `/etc` gone after a restart while one on `/data` stayed; every port filtered from the host side; a halted kernel restarted by an emulated watchdog), and found four faults, fixed: overlayroot's script needs busybox, which the image lacked (the root stayed writable); `systemd-remount-fs` failed under the overlay; writing the machine identity beneath the overlay left the root writable; and step 2's first-boot grow of `/data` raced the check of `/data` and fell into emergency mode in one of two first boots. Not shown: the Pi's kernel and firmware, its watchdog, its RTC, and Chromium with the GPU under the sandbox. README section 16.10 lists the checks for the Pi, in order.

**Where the plan proved wrong.** Section 2.2 says the image has "a read-only root": it is read-only beneath a writable RAM overlay, which is how Raspberry Pi OS does it and what lets every unit keep working; a plain read-only root waits for the A/B layout of phase 4. The step's "the clock battery charging" stays off: there is no cell. And the grow of `/data` from step 2 had a first-boot race that only an emulated boot showed.

**Correction round 1 (two independent reviews: field exposure and boot safety; no Critical or High finding).** Added: `panic=10` on the kernel command line, so a failure in the initramfs restarts the board instead of opening a root shell on the console (shown in QEMU with a wrong root); the command line checked against an exact list of words on both builds; the firewall's rules compared line by line with a reviewed list, ICMP narrowed to pings and the ICMPv6 types IPv6 needs, redirects ignored by the kernel; any `hardening_*: n` refused on the field build; the kiosk user's own service manager given `NoNewPrivileges` (shown: `sudo` refused from `systemd-run --user`); `kernel.sysrq=0` and `kernel.dmesg_restrict=1`; Chromium's background traffic off by flags and policies; a unit that makes the bind mounts' sources before them; and README corrections (the residuals of physical access, the checks for tonight run in QEMU and three of them fixed, the test image to rebuild with the owner's key first). README 16.9 lists the round's evidence.

**Owner's decisions** (README 16.12): NetworkManager's state in RAM (a new IPv6 privacy address each boot), `/data` without `nofail` (emergency mode if it cannot be mounted), the journal's size and sync interval, that anyone with the card or at the device's ports can switch pieces off, that the firewall fails open if its rules do not load, and whether to mask the kiosk user's own service manager.

## 12. As built: step 11, with the image half of step 12

Built on branch `feat/linux-player-supervisor-image` on 3 December 2026, stacked on step 4. The layer is `infra/player-image/recipe/layer/tinnox-supervisor.yaml` with its files under `tinnox-supervisor.d/`, and `infra/player-image/build-device-app.sh` builds what it installs; `infra/player-image/README.md` section 17 says what each piece is, why, its switch, what was proved and the checks for the Pi.

- **Into the image.** `build.sh` first builds, from the working tree with the repository's own toolchain (`npm ci`), the supervisor bundled by esbuild into one ES module for Node 20.19 and the device build of the player for the recipe's API origin, with a `BUILD-INFO` of the commit, the origin, the tool versions and every file's SHA-256. The layer checks them and installs them on the read-only root (`/usr/lib/tinnox/supervisor`, `/usr/share/tinnox/player`). The image build downloads nothing new; the CI jobs that build add `actions/setup-node` and `npm ci --ignore-scripts`, and the workflow now runs for the supervisor's, the player's and their packages' folders.
- **Node** is Debian 13's package, 20.19.2: Node 22 is not in Debian 13, its backports or the Raspberry Pi archive. The bundle ran on it in a container and in the image. (Since 8 December 2026 the official Node 24.23.0, pinned by checksum: section 14, "Node 24".)
- **The API origin** is `tinnox.api_origin` in `recipe/config/tinnox-common.yaml`, `https://app.test.tinnox-one.com.au`, the test environment's `API_PUBLIC_ORIGIN` (`infra/aws`), written into the bundle and its policy; `ci.sh` requires it.
- **The supervisor's unit** runs as its own system user `tinnox-supervisor` on `127.0.0.1:7421` (the default port, B-6), before the kiosk, with its state and media in `/data/supervisor` and its log in `/data/log/supervisor`, both mode 0700, sandboxed (`systemd-analyze security` 1.3), and filtered to loopback by cgroup rules besides its bind address, so the firewall failing open exposes nothing. R7-5 is held by systemd itself: one instance of a unit, and a restart starts the new process only when every process of the old one has exited.
- **The kiosk** opens `http://127.0.0.1:7421/` once the supervisor answers its health check, with a profile in RAM emptied at each start (on `/data` from CMS-62, where a 58 MB video read as a blob could not play, until CMS-77, after the page stopped reading blobs; `infra/player-image/README.md` 17.5), may navigate to nothing but the supervisor's origin and `data:` (for its "not set up" page), and is restarted at 03:30 each night, skipped outside 03:00 to 03:59 so a clock that NTP steps forward does not restart it in the day.
- **Step 12's actions** are two fixed `touch` commands into the supervisor's own runtime directory, which two path units of root's turn into `systemctl restart tinnox-browser.service` and `systemctl reboot`: no polkit, no sudo, no capability for the supervisor's user.
- **Checks:** a build guard for every piece on both builds, the inspection's `== supervisor` section and `ci.sh`'s reading of it; planted faults each failed the build (README 17.8). `ci.sh check` passed with both builds.

**Shown without a device** (README 17.8): the bundle on Debian's Node 20.19 (served the page with its headers, the refusals, state and media kept across a restart); the image's own Chromium 156 under the image's policy loading the device player from the supervisor, which then read its state and reported alive, and the allowlist blocking other addresses while the page's fetches still reached the API; and the test image booted in QEMU: the supervisor on `127.0.0.1:7421` only, the kiosk user refused the state file, the watchdog's browser restart reaching systemd through the path unit at the end of the 120 s grace, a device restart asked by the supervisor's user (and refused to the kiosk user), state and media kept across a supervisor restart and a device restart, the port unreachable from the network with the firewall flushed, even when bound to every address, and the nightly timer's hour check.

**Where the plan proved wrong.** Section 2.2 and decision L2 say Node 22; the image runs Debian's Node 20.19, with the bundle built for it (README 17.1, a decision for the owner). The kiosk's fixed "not set up" page is a `data:` address, which an allowlist with `*` blocks too, so `data:*` is on the allowlist. And step 12's "root helper or polkit rule" is two path units, because the image has no polkit and the field build refuses a sudo grant.

**Not shown:** anything on the Pi; pairing, which needs `PLAYER_DEVICE_ORIGIN=http://127.0.0.1:7421` on the test API (the owner's setting; until then the screen says it could not get a pairing code); the device restart from real silence (an hour of reports first); the done-when of step 11, a flashed device that pairs, plays and survives a restart with no network (README 17.9).

**Owner's decisions** (README 17.11): Node 20 from Debian (board card CMS-56, decided on 7 December 2026 for Node 24, DEC-41), the API setting, the hour of the nightly restart, accepting RES-105, and one image per environment.

**Correction round 1 (independent review, 3 December 2026; no Critical or High finding).** M-1: every build now starts the bundle on the image's Node 20, in the image's root as the supervisor's user with its unit's environment and a temporary data directory, runs every route family against it (`tinnox-supervisor.d/build-smoke.mjs`) and restarts it with the state kept; a Node-22-only call at start, one in a route and a bundle that loses its state each failed the build. M-2: README 17.1 says Node 20 is past its end of life upstream and depends on Debian's backports (Debian 13 lists no limit on its support; last security update 22 September 2026); the exit is the owner's, board card CMS-56. M-3: R6-3 recorded as residual RES-105 (`docs/security/controls.json`), and its port-squatting half closed for the kiosk user: its two units and its service manager may not bind port 7421 (shown in QEMU: `EPERM` there, a bind from an SSH session outside them still succeeds). L-1 to L-8: the Pi's checks use `wget` and `python3` (the image has no `curl`) and were run in QEMU; esbuild described as it is pinned; the API origin taken off the allowlist, because the player only fetches from it (its fetches reached the API host with the entry off, in the image's Chromium); `kiosk-browser` waits for two health answers instead of a listening socket (a listener answering 503, or 200 once, no longer passes, shown in QEMU); the watchdog's services get a 60 s start timeout and the reboot is queued; Chromium's profile and a 32 MiB cache are in the session's runtime directory in RAM, so nothing is written to the card at each start; CI comments and the unverified list corrected; the token's place corrected in README 14.1 and 16.4. And the supervisor's user is fixed at uid and gid 942, and the origin is matched as a literal.

## 13. As built: step 14

Built on branch `claude/cms-59-first-boot-setup-2431f1` on 4 December 2026 (board card CMS-59). The layer is `infra/player-image/recipe/layer/tinnox-setup.yaml` with its files under `tinnox-setup.d/`; `infra/player-image/README.md` section 18 says what an installer does, what happens at boot, the checks and how to check it on the Pi.

- **One file on the card.** The installer copies `tinnox-setup.example.txt` on the card's `BOOT` volume to `tinnox-setup.txt` and fills in what is wanted: `TINNOX_DEVICE_NAME`, `TINNOX_ENVIRONMENT`, `TINNOX_TIMEZONE`, `WIFI_SSID` and `WIFI_PASSWORD`, each optional. It is read line by line, never run; a file that breaks a rule is not used at all, and the screen says so with a fixed page.
- **At every boot, in RAM.** `tinnox-setup.service` runs after the local file systems and before NetworkManager, the supervisor and the kiosk: the name into the kernel, `/etc/hostname` and `/etc/hosts`, the time zone, one Wi-Fi profile in `/run/NetworkManager/system-connections`, and `/data/tinnox/player.conf` from the image's copy when it is missing. Nothing is written to the boot partition. The file stays the device's setup: change it, restart, and the device follows.
- **The name** is the installer's, else `tinnox-` and the last eight hex digits of the board's serial number, so two devices flashed from one image come up with different names with no file at all (the step's done-when, to be seen on the Pi).
- **Ethernet** stays the default (NetworkManager's automatic wired connection, preferred when both are up).
- **The environment** is named in the recipe beside the API origin (`tinnox.environment: test`), and the build refuses a pair it does not know; an installer's `TINNOX_ENVIRONMENT` can only confirm it, and another one stops the device at a page that says so.
- **The boot partition is root's only** (`umask=0077`), since it now holds the Wi-Fi password.
- **Checks:** a build guard (`postbuild30-check-setup`) that runs the setup's reader in the image's root against the example, a full file, fifteen files that are not valid and one for another environment, the inspection's `== device setup` section and `ci.sh`; 15 planted faults each failed the guard (README 18.5, 18.6).

**Shown without a device** (README 18.6): the script in a Debian 13 container with NetworkManager's `nmcli` and the time zone database: no file, a full file with Windows line ends and awkward characters, another environment, a file that is not valid, and an address already on `/data`. **Not shown:** anything on the Pi or in QEMU; README 18.7 lists the checks for the Pi, the done-when first.

**Where the plan proved wrong.** Section 8 of the README foresaw a first-boot setup that replaces `TINNOX_HOSTNAME` and the test build's Wi-Fi file, and section 16.2 a Wi-Fi profile kept on `/data`. Neither: the setup runs at every boot and keeps nothing but the file on the card, and `TINNOX_HOSTNAME` and the Wi-Fi file stay for the bench. The test device's bench address changes from `tinnox-player.local` to `tinnox-<serial>.local` unless its card names `tinnox-player`. And the row's "which environment the device talks to" is a confirmation, not a choice: the origin is in the player bundle, so an image talks to one environment until the owner decides otherwise.

**Waiting on the owner:** a per-device WPA2-only setting or an SAE recovery (CMS-57; the setup uses the driver's default), one image per environment or a bundle per environment (README 17.11) and a production origin (CMS-37), and the update settings the update design expects from this file (decided in DEC-39; they come with step 15).

## 14. As built: step 15

Built on 4 and 5 December 2026 (board card CMS-59) to `docs/linux-player-update-design.md`, which Michael decided on 4 December 2026 by taking every recommendation of its section 1 (board card CMS-55; DEC-39, pull request 90). Four pull requests: 91, the frozen core (pieces 1 to 3, with the fixes after two reviews); 92, the release tool and staging (pieces 4 and 5, with their fixes); 93, the download and the schedule (pieces 6 and 7); and 94, the fixes of pieces 6 and 7 and pieces 8 to 11 (branch `claude/cms-59-step15-trial`). Each piece was reviewed by a fresh agent and fixed before the next was built on it. `apps/player-supervisor/README.md`, "Updates (step 15)", says what runs, its settings, its files, its routes, its log and its tests; the design's sections 13, 13.1 and 13.2 say what the build changed in the design and what it left open.

- **The frozen core** (`apps/player-supervisor/src/update/release.ts`, `keyset.ts`, `tree-check.ts`, `selection.ts`, `selection-files.ts`, `notes.ts`, and `apps/player-supervisor/src/launcher/`). The release format (two lines: an envelope of at most four Ed25519 signatures, then the manifest; verify first, then parse), key sets signed by a threshold of roots, the whole-tree check, the launcher's choice of release as one pure function, and the launcher process that starts the supervisor as its child, judges a trial and takes a bad release back. It goes into the device image and is fixed only by a new one, so lint holds it to `node:` modules (`FROZEN_UPDATE_MODULES` in `eslint.config.js`) and `apps/player-supervisor/src/launcher/frozen.test.ts` pins every file.
- **The release tool** (`scripts/player-release/`, `npm run player-release`): builds a release from `infra/player-image/build-device-app.sh` with its file host's address and the page's sequence inside it, checks the supervisor's imports against Node 20.19's built-ins, signs it, signs key sets and roots, makes keys outside every git working tree, and writes the file host's layout.
- **Staging, the download and the schedule** (`apps/player-supervisor/src/update/stage.ts`, `fs-ops.ts`, `http.ts`, `pointer.ts`, `download.ts`, `schedule.ts`, `release-config.ts`): the supervisor's first outbound requests, with redirects refused and the device token to the API origin only; staging beside the running release in the state file's discipline; the update window on the API's time, held around the image's 03:30 browser restart.
- **The trial and the wiring** (`apps/player-supervisor/src/update/trial.ts`, `apps/player-supervisor/src/updater.ts`, `apps/player-supervisor/src/main.ts`): the start gate, the alive reports that name their release (`packages/player-state/src/alive-route.ts`), the three rules and the verdict, the copy of the state that a failed trial's registration is put back from, and repair mode.
- **The status and the report** (`apps/player-supervisor/src/update-status.ts`, `packages/player-state/src/update-route.ts`, `apps/player-web/src/platform/device-platform.ts`): `GET /local/update/status`, and the heartbeat's version string `player-device/<version> r<sequence>` with the last result after it.
- **The pins and the documents**: `apps/player-supervisor/src/update/state-level.test.ts` pins every stored format to the state level; control matrix B19 (B19.1 to B19.7, each held by tests with a recorded mutation), threat T18, residuals RES-106 to RES-109 and RES-112 (and the test limits on an image with a development root, ended 20 December 2026) and shortcuts SH-65 to SH-69.

**Shown without a device.** The unit and process tests of the unit project, on macOS with Node 23.10. The laptop acceptance test (`apps/player-supervisor/src/update/device-update.process.test.ts`) runs the device bundle in headless Chromium against a real launcher, real supervisors, a fake API and a fake file host, with the launcher's test limits; in the runs of 5 December 2026: UPD-02, the download while the page played, the switch inside the window, the browser restart and a trial confirmed about 40 s after it started; UPD-03, a supervisor that throws at start rolled back within half a second, the restored page reporting `r12 f13` within a second, and the release marked bad once the restored release confirmed itself, about 41 s after the trial started; UPD-04, a launcher, its supervisors and the page killed during a trial, release 12 started again and its page reporting `r12 i13`, with one deferral and nothing marked bad. CI now installs Chromium before `npm test` (`.github/workflows/ci.yml`). The crash tests rebuild the disk at every recorded file operation of staging (D1 to D7) and of the switch (S1 to S6), with renames kept or dropped. A real build of release 1, run by hand on 4 December 2026, held 6 files and about 1.1 MB, against limits of 200 files and 64 MiB.

**Not shown.** Nothing ran on Linux, on the Pi, on Node 20.19, under systemd or through a power cut. No real file host or CDN. The server side is built since (below), but no real device has been offered a release. The black time of a switch and whether 100 s is enough for a healthy trial with Chromium on the Pi are measured on the device (piece 13). Release signing is not set up anywhere (U1): the only keys are those the tests make as they run and the throwaway ones of the builders' hand-run checks.

**Where the plan or the design proved wrong.** Row 15 and section 2.2 assume Node 22; the image runs Debian's Node 20.19 (section 12), so releases require 20.19 and the builder checks the supervisor against its built-ins (CMS-56 decides). The row says the update returns to "the previous bundle"; it returns the supervisor too, since one release holds both (U3). The design's rule 3 counted a 401 as the API's answer (the first build a 404 too), and would have confirmed a release built with the wrong file host: a trial now needs a pointer and its own file host's copy of its `release.json` (design 13.1). The launcher's environment for its child is frozen, so the file host's address had to go inside the signed release, and the page's sequence into its own `index.html`, not a file it fetches. The nightly browser restart that step 11 put at 03:30 sits inside the update window, so the schedule holds a switch around it. Two reviews of the frozen core found states a device could reach and not leave; the design's section 13 records the changes (the level never goes down, a stop only defers, only damage is trashed, no dead end in repair mode, the launcher never exits for a fault of the device).

**Piece 12, the image** (branch `claude/cms-59-step15-image`, `infra/player-image/README.md` section 19; built, reviewed and corrected on 5 December 2026, `ci.sh check` passing, nothing run on a Pi): the unit starts the launcher (`KillMode=mixed`, `ReadWritePaths=/data` as one mount so that staging's hard links work), bundled for Node 20.19 and checked to load only built-ins; the trust files, from a build input and never made by the build, and the factory release built by the release tool, unsigned, in `/opt/tinnox`; the data directory moved to `/data/player`; the build guard runs the device's own image check (a development root refused in a field image unless built with `tinnox.trust_development_root: y`, the pilot's images; the switch was removed on 20 December 2026), refuses `TINNOX_LAUNCHER_TEST_LIMITS` anywhere, and starts the factory release through the launcher; the media reserve raised by 256 MiB; the setup's window key and its refusal of UTC; and, in place of the unit's loopback-only packet filter, a firewall output chain for the supervisor's user (RES-113). After the review of the pull request as a whole (`docs/reviews/2026-12-05-step15/`): the unit's reviewed lines in one file that the build guard and `ci.sh` both read, the inspection in a script of its own with the image check run on the finished image's files, the guards' own tests committed (`infra/player-image/test-guards.sh`), and the device checks as a script (`infra/player-image/pi-checks.sh`, not run: no device).

**Waiting on the owner or on other steps.** Piece 12 on the Pi (README 19.9, with `pi-checks.sh`, before any card is flashed for a site). Piece 13: the black time and a power cut at each step, on the Pi. The owner: the hardware root keys and where release signing happens (U1, U2), the pilot's development root, the file host and the factory sequence for a tag's build (`infra/player-image/trust/README.md`, README 19.10), and, in `docs/security/controls.json`, RES-107 and RES-112, which nobody has accepted yet, with the shortcuts SH-65 to SH-67; the pilot's development root (ended 20 December 2026) and RES-113 are accepted for the pilot only (5 December 2026, README 19.10), with board cards CMS-64 (hardware roots) and CMS-63 (a separate fetcher) due before any device beyond it. The server side is built on a laptop (below); what remains is a real device, a CDN or load balancer in front of the API, the tool through CloudShell, and a real mail server.

**The server half** (6 December 2026, board card CMS-67; design section 14; not committed when written). `db/migrations/0018_player_updates.sql`: the tables `player_release`, `player_channel` (no organisation, reached only through `tinnox_definer`) and `display_update` (tenant table, one row per assigned display), and `sec.player_update_target`. `GET /player/update` in `apps/api/src/routes/player.ts`: behind the device token, one read under row-level security, `Cache-Control: no-store`, no `Age`; 404 for a display staff never assigned; tests in `apps/api/test/player-update.integration.test.ts`. The staff tool `scripts/player-update.ts` (commands in `scripts/lib/player-update.ts`; `release-publish`, `channel-move`, `display-assign`, `display-pin`, `display-unpin`), run as `tinnox_migrator` from a controlled host, one audit row per change; tests in `tests/integration/player-update-tool.test.ts`. The rollback alert (`apps/api/src/alerts.ts`, `apps/api/src/update-result.ts`): reads the update result in the display's heartbeat, claims it once with one `player_update.alert` row, and mails TINNOX staff at `PLAYER_UPDATE_ALERT_EMAILS`; tests in `tests/integration/player-update-alert.test.ts` and `apps/api/src/update-result.test.ts`. UPD-01, UPD-05 and the alert of UPD-03 pass on a laptop. **Not verified:** a real device taking the pointer; whether a CDN or load balancer rewrites `Date` or adds `Age`; the tool through the CloudShell port forward to the hosted database; real SMTP (the tests use the test mailer).

**Node 24** (8 December 2026, board card CMS-73; the decision is CMS-56, DEC-41; `infra/player-image/README.md` 17.1). The image runs the official arm64 build of Node 24.23.0 from `nodejs.org`, pinned in `infra/player-image/recipe/layer/tinnox-supervisor.d/node.pin` by the SHA-256 of its archive and of its binary, in place of Debian's Node 20.19. `build.sh` downloads and checks the archive, the layer's `customize05-node` installs its `bin/node` as `/usr/bin/node`, and the build guard holds it to the pin. The release tool writes `requires.node` 24.23, bundles for it, checks imports against Node 24.23's built-ins read from the binary, and refuses a `--node` below it. The supervisor's, the launcher's and the release tool's tests also run on Node 24.23 on arm64 (`.github/workflows/player-image.yml`). The root has 118 MiB of Node where Debian's packages took about 97. A release built for 20.19 runs on a Node 24 image (shown in a container with `main`'s factory release); a Node 20 image rejects a release built for 24.23 and keeps its own, so the pilot's cards are flashed again (README 17.1). **Not shown:** Node 24 on the Pi.

## 15. As built: the fetcher (board card CMS-63), and a switch that waited

Built on 8 December 2026 (branch `claude/cms-63-update-fetcher-47ca18`) to section 15 of `docs/linux-player-update-design.md`, written with it. It closes RES-113 for every image built from here on; `infra/player-image/README.md` 19.11 says what is in the image.

- **A third fixed program in the image.** `apps/player-supervisor/src/fetcher/` (three files, `node:` modules only, pinned by `src/launcher/frozen.test.ts`): it listens on a Unix socket and sends a GET only to an address under the image's API origin or under the image's file host, with a token only to the API origin, and hands the answer back unjudged. It verifies, stores and decides nothing; the supervisor and the launcher check every byte as before.
- **The supervisor back to loopback only.** Its unit drops every packet that is not loopback again (`IPAddressDeny=any`, `IPAddressAllow=localhost`), as step 11's did, and its updater asks the fetcher (`src/update/http.ts`, one way out, chosen once from the unit's `TINNOX_SUPERVISOR_FETCHER_SOCKET`). The launcher passes that one setting on: the only change to a frozen file, with `LAUNCHER_PROTOCOL` still 1.
- **The image:** the fetcher's file, its own user (uid 943) and unit with its two addresses written by the build, a socket only the supervisor's unit can open, the firewall's output chain split in two (the supervisor's user to loopback, the fetcher's to port 53 and TCP 443 or the API's port), and the build guard, the inspection, `ci.sh`, `test-guards.sh` and `pi-checks.sh` for all of it.
- **The switch that waited** (design 13.3). On the bench Pi on 7 December 2026 a supervisor restarted with release 4 already downloaded decided `nothing_waiting` 70 ms before the downloader found the release staged, and then waited for the next check inside the window, up to 15 minutes. The schedule now decides the switch whenever a release is staged (`src/update/schedule.ts`, `replan`).

**Shown without a device.** The tests of design 15.7 on macOS with Node 23.10: the relay against real hosts on loopback, the fetcher as a process, the supervisor's GET through it, and every case of the download a second time through a real relay; the schedule's three new cases and `src/updater.staged.test.ts`, which replays the bench's sequence, each failing on the code before. Both images built and checked (`infra/player-image/ci.sh check`): the build guard started the image's fetcher on the image's Node 20.19.2 in the build container, asked it through its socket as the supervisor's user, and found it shut to the kiosk's; `infra/player-image/test-guards.sh` planted 146 faults in a copy of the field image and each was refused (README 19.11).

**Not shown.** Nothing ran on a Pi, under systemd, through the firewall or over TLS (design 15.8). The device checks (`pi-checks.sh`, README 19.9 check 7) are written and not run: the bench Pi was in use by the card-write measurement that day, and its test waits for one image that also carries the Node change of board card CMS-73.

**Where the plan or the design proved wrong.** The design's section 13.2 expected the fetcher to "change the frozen design"; it changed one line of one frozen file (a setting passed on) and added a program beside the launcher. Section 13.1 put the file host's address inside the signed release so that a release could carry it; with the fetcher the address must also be the image's, so a release can no longer move a device to another file host (design 15.3, for the owner). A release built before this change cannot fetch on an image with the fetcher, and none needs to: such an image's factory release is always a later one.

**Waiting on the owner or on other steps.** The checks on the Pi, from one image with board card CMS-73's Node. RES-120 (what the fetcher leaves), which nobody has accepted yet, and whether the file host may stay fixed per image (README 19.11). The pilot's devices keep RES-113 until they are flashed again.

