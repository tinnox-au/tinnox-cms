# LED video walls on the Linux player: design note

Date: 2026-12-11, revised the same day after an independent review (Fable 5.2) and a module-by-module check of the code. Card: CMS-84 (the bench round this note draws on). Status: **DECIDED for B to H on 2026-12-11 (DEC-46); A open.** Nothing in this note is built, and it changes no code. It answers the questions asked on 10 December 2026, folds in what the MCTRL300 bench showed, and lists the decisions TINNOX needs to make before any LED work is planned.

The questions:
1. Do we need custom code for each sending card (NovaStar, Huidu)?
2. Can the player show a wall whose shape is not 16:9?
3. Do digital kiosks and LED walls need separate parts of the portal?
4. Yodeck sets the HDMI output from its CMS, and turns TVs on and off over HDMI-CEC. Do we need either, and which existing modules would change?

How to read the evidence: `file:line` references are to branch `claude/web-player-led-wall-compat-117af9` at `b9326b0`, which is not yet on `main`. "Bench" means `docs/hardware-test-mctrl300-round-1.md`, section 6, stage A (a Pi 5 into a NovaStar MCTRL300, no LED modules yet). "Research" means the notes of 10 December 2026 under `docs/research/led-walls-2026-12-10/`, which carry the vendor sources. **Not verified** marks what nobody has tried.

## 1. The answers

### 1.1 No code per sending card for content

**The Pi sends an ordinary video signal, and the sending card is a display to it.** A NovaStar or Huidu sender takes HDMI or DVI in, crops (or on some models scales) a region of it, and sends that region to the receiving cards behind the modules. The player does not know which brand is on the other end of the cable, and does not need to.

What the bench showed, with no TINNOX code for the box:
- The Pi read the MCTRL300's EDID (its list of accepted modes) and chose its preferred mode by itself (MC-02).
- The box locked to the Pi's signal, unlocked when the cable was pulled for 10 seconds, and locked again on replug with no browser or compositor restart (MC-03).
- The Pi sends plain DVI with 8-bit RGB at full range, so no infoframes and no colour-format surprises (MC-04).
- It kept lock through mode changes made on the Pi (MC-10b).
- The 8-hour soak passed by the Pi's logs (MC-13); the RUN LED and the portal's "In sync" at the end are still to be read.

**What does differ per vendor, and is not code in the player:**
- One-time set-up at installation, in the vendor's own tool: the input resolution or EDID, the start coordinate of the crop, and the receiving-card map (NovaLCT for the MCTRL300, ViPlex for the TB40/TB50, HDSet for Huidu). These tools run on Windows or a phone.
- Later and optional: a control adapter per vendor family for brightness, power and status over the network, only for senders that have network control (not the MCTRL300 or a Huidu T901). That is a selling point, not a requirement for showing content (DEC-05 keeps it in the release plan).

**Yodeck works the same way.** Its LED support is a help article. It names no controller brand and integrates with none; brightness and power stay in the controller's tools. No general-purpose CMS in the research integrates with NovaStar or Huidu; NovaStar's own ViPlex and VNNOX do, Broadsign has generic RS-232/TCP device control, and Samsung's MagicINFO controls Samsung's own LED cabinets only (research: `market-and-yodeck.md` sections 1 to 3).

### 1.2 A custom canvas is already supported; the gap is knowing and holding the mode

**Every screen has its own canvas of any width and height from 16 to 16384 px, a content rectangle (x, y, width, height) inside it, a fit, and a rotation of 0, 90, 180 or 270.** Outside the content rectangle the player draws black. Layouts are stored in fractions of the content rectangle, so one layout serves any wall shape. This is a superset of Yodeck's custom ratio plus overscan, and matches the offset-and-bounds fields of Fusion Signage and Play Signage.

**What the bench showed:**
- With the canvas set equal to the output mode (1440 × 900 on this box), the content rectangle lands at the set position in the Pi's output: at 0,0 (768 × 448 and 1376 × 774), at 64,32, and on a canvas rotated 90° (MC-06, MC-07, MC-09). This was read from screenshots of the Pi's own output (`grim`), not seen on LEDs (stage B), and is rated **Marginal**: a one-pixel smear of 1 or 2 levels out of 255 at the right and bottom edges, and stale pixels at level 1 outside the rectangle after a layout change. Both are invisible on a monitor; the cause is not traced.
- The 10 December audit already said a standard frame plus a content rectangle works in code; the bench confirms it in the Pi's output. Its proposed "1:1 from the corner" placement was meant to make a mismatch fail safe, and the bench shows that is still needed: when the canvas does not equal the mode, the player scales the canvas to fit and centres it (`packages/domain/src/geometry.ts:144-154`). A 768 × 448 canvas on the 1440 × 900 signal was drawn at 1.875 times, blurred and offset 30 rows down (MC-08), and every mode change in MC-10b rescaled and moved the picture.

**So the gap is not drawing; it is knowing and holding the mode.** The box decides the mode, not the CMS:
- This MCTRL300 offers **1440 × 900 at 60 Hz** and no 1920 × 1080 at all (MC-02). The datasheet led us to expect 1920 × 1080. A "1920 × 1080 frame" default would have been scaled by 0.75 and never placed 1:1.
- The portal cannot see the mode: the heartbeat carries no output size (`packages/contracts/src/player.ts:111-149, 193-207`). Heartbeat version 3 is already reserved for the Linux device telemetry (`player.ts:69`); the output report should be its first part.
- The image sets no mode today: labwc has no output rule, `wlr-randr` is in the test image only (`infra/player-image/recipe/layer/tinnox-test-access.yaml:45`), and the build refuses `video=` on the kernel command line. A mode set by hand with `wlr-randr`, listed (1024 × 768) or custom (1376 × 774), was accepted by the box: its RUN LED showed lock (MC-10b). But labwc returns to the EDID mode on every hotplug, compositor restart and reboot, and the picture on LEDs at such a mode is **not verified**.
- A wall that does not fit inside the box's mode has no route under "canvas = box mode": on this box, anything wider than 1440 or taller than 900, such as PRV-05's 640 × 1344 column. The two routes are the box's input setting in NovaLCT (MC-10a, not run) and a mode set at the Pi (MC-10b).
- The pairing code is drawn in the middle of the signal: at 1440 × 900 it sits at rows 418 to 509, so a 768 × 448 wall at 0,0 shows only a sliver of it (MC-05).

**The product already requires mode setting.** MVP spec item 7 (`docs/tinnox-mvp-spec.md:346`), PRV-05 (`docs/acceptance-tests.md:52`) and backlog F3 (`docs/implementation-backlog.md:84`) say the HDMI mode is forced from the canvas profile when the EDID does not offer it. This note names the mechanism (item 6 and decision D).

### 1.3 One screen UI, with a screen type

**Keep one list of screens, one wizard and one screen page. Add a screen type named by signal path: "TV or LCD panel" or "LED through a sending card".** The type changes defaults and wording in the portal. The one thing the player does differently, placement ("fit" or "1:1 from signal 0,0"), is derived from the type when publishing and sent as an explicit manifest field, so the player never branches on "LED".
- The content model is the same for both: canvas, content rectangle, fit, rotation, layouts, publishing and the manifest.
- The product range does not split by "kiosk": RobustMicro and RobustMax are LED kiosks; RobustPro, RobustMini and EdgePro are LCD (`docs/tinnox-context.md:53-57`).
- Every general-purpose CMS in the research keeps one screen model. Yodeck, Xibo, Broadsign and BrightSign all do; Broadsign's "display type" (resolution, enforce flag, mismatch alarm) is the closest to what we need.

**What the LED type would change:**

| Concern | TV or LCD panel | LED through a sending card |
|---|---|---|
| Size fields | Canvas presets (1920 × 1080, 1080 × 1920) | "Wall size" and "Position in the signal"; the canvas becomes the signal size the player reports, and the content rectangle is derived |
| Box set-up help | None | The start coordinate to enter in NovaLCT, ViPlex or HDSet, worked out from the position and rotation. The bench shows why: a 448 × 768 area at 0,0 on a 90° canvas lands at the **top right** of the signal, so the box needs start 672,0 (MC-09) |
| Output mode | The display's EDID, reported | The box's EDID by default, reported; a pin set at the device or in the CMS (decision D) |
| On a size mismatch | Scale to fit (today), and warn | Warn, and draw at scale 1 from signal 0,0 (item 4) |
| Pairing and system screens | Full window (today) | A small copy at signal 0,0, on true black (item 2) |
| Display power | HDMI-CEC standby, a separate card (decision H) | Never CEC (the MCTRL300's input is DVI); black frame, or a controller adapter where the sender has network control |

## 2. How Yodeck does it, and where we differ

Yodeck's recipe for a 768 × 448 wall behind a sender that takes 1920 × 1080 (research: `market-and-yodeck.md` section 2):
1. **Force the HDMI mode per screen in the CMS** (Screens, Sound/Display, Resolution), rather than leaving it on Auto. The CMS marks which modes the display supports; the player reboots to apply it.
2. **Make the layout at the wall's size** with a custom ratio, up to 4096 px, saved for the account if wanted.
3. **Crop with overscan**: right 1152 px and bottom 632 px, so the content sits in the top-left 768 × 448.
4. **Set the sender** to capture 768 × 448 at 0,0, in the vendor's tool, outside Yodeck.

| | Yodeck | TINNOX today | TINNOX proposed |
|---|---|---|---|
| Where the size lives | On the layout | On the screen (canvas and content rectangle) | Same; LED wording on top |
| Position of the area | Top-left only, through overscan | Any x, y | Same, plus the box's start coordinate shown |
| Who sets the HDMI mode | The CMS, per screen (Pi players only; not on Android) | The box's EDID; nothing in the CMS | The box's EDID by default, reported to the portal; a device-side pin (setup file first), then a per-screen picker in the CMS fed by the reported mode list (decision D) |
| Mismatch alarm | Shows which modes the display supports | None | Warning on the screen page (decision C) |
| Display power | CEC on and off, and off outside Working Hours (Pi players; black on Android) | Working hours draw black; the display stays on | A separate card after CMS-81 (decision H) |
| Controller integration | None | None | Later (decision F) |
| Pi 5 | Beta; its custom-mode article covers only the Pi 3B+ and earlier, and the `config.txt` override it offers no longer works under KMS. Whether its LED recipe works on a Pi 5 is unknown | KMS and Wayland on Pi 5, tested on this bench | Same |

**Would Yodeck's recipe have worked on this box?** Plausibly, by forcing 1440 × 900, a mode the box lists. A forced 1920 × 1080 is in doubt: it is not in the box's list, and with this image's tools it cannot even be sent, because a `wlr-randr` custom mode is CVT at about 173 MHz, over the 170 MHz the box's EDID allows (MC-10b). Our default stays: read and report what the box asks for, set the box's input in its own tool where it allows (MC-10a), and pin a mode at the Pi only where needed.

## 3. What to build, in order, and which existing modules change

**Every item extends existing modules; none needs a new app or service.** The page (`apps/player-web`) and the supervisor (`apps/player-supervisor`) update over the air; the device image (`infra/player-image`) changes only by reflashing a card (`docs/linux-player-update-design.md:354`). So the image part of any item is kept as thin as possible, and the logic sits in the supervisor.

Sizes are rough: small is under a day, medium a few days, large a week or more.

| # | Item | Ships in | Size |
|---|---|---|---|
| 1 | **Report the output mode, warn on a mismatch.** Page facts first (window size, device pixel ratio), then the supervisor's connector facts (status, mode list, preferred mode, EDID maker and product), relayed through the page | Player release, API, portal | Medium |
| 2 | **Pairing code visible on a wall.** A second small code at signal 0,0 on true black (the background is RGB 6,10,9 today), always drawn; after pairing the slates use the stored canvas and content rectangle | Player release | Medium |
| 3 | **LED screen type** with wall size and position, the box's start coordinate (rotation aware), rotation in the wizard, one shared preset list | API, portal | Medium |
| 4 | **1:1 placement from signal 0,0**, derived from the type at publishing, built with item 3 and before any LED site goes live; it makes decision B a) fail safe | API, player release (manifest version 6) | Medium |
| 5 | **Test pattern from the portal**: border, corner marks, grid, wall size. Until then, publish the bench PNGs as a playlist (no code) | Player release, API, portal | Medium |
| 6 | **Image batch: the device sets its own output mode.** `wlr-randr` in the field image; the kiosk session applies a wanted mode before the browser starts (from the box's list, or a custom WxH@60 behind an explicit setting once stage B has shown it on LEDs); the supervisor holds the wanted mode (first source a setup-file key), re-applies it after a hotplug by asking for the existing browser restart when the page reports another window size, and reverts on a timer unless a person confirms. Same batch: the pairing-code position from the setup file, the "not set up" page at the top-left, the kiosk pinned to one output (bench gap 7). Freeze only after MC-11, MC-12, MC-10a and stage B | Image reflash, supervisor | Medium |
| 7 | **Output mode per screen in the CMS** (Yodeck parity): a picker limited to the reported mode list; the supervisor pulls the wanted mode from a new device route, modelled on `GET /player/update`, not through the manifest; the change and the person's "I can see it" confirmation are audited | API, portal, supervisor | Large |
| 8 | **Clear outside the area, and the 1-level smear**, after tracing the cause (it also appears with no content rectangle, which points at compositing, not CSS) | Player release | Small |
| 9 | **Sender capacity hint**, never a refusal. The two research files disagree on the TB40's limits; settle before printing figures (Q23) | Portal | Small |
| 10 | **Controller adapters** (brightness, power, status) for senders with network control; after Q13 and Q14 and a threat review | API, portal, image | Large |
| — | **HDMI-CEC display power** for TV and LCD screens: a separate card, not part of the LED items (decision H) | Image reflash, supervisor, player, API, portal | Large |

**Which existing modules each item extends** (the main ones; the full list with line numbers is in `docs/research/led-walls-2026-12-10/review-2026-12-11.md`):

| # | Contracts, database, API | Player page and shared state | Supervisor and image | Portal |
|---|---|---|---|---|
| 1 | `packages/contracts/src/player.ts` (heartbeat and reply version 3), `status.ts`, `responses.ts`; the exact `schemaVersion === 2` tests in `packages/domain/src/delivery-state.ts:131` and `apps/api/src/routes/player.ts:793` become `>= 2`, or a version-3 report drops the emergency acknowledgement; `apps/api/src/display-state.ts`; a migration for `display_delivery.reported_output` | `apps/player-web/src/core/heartbeat.ts` (the fallback chain becomes 3, 2, 1); `app.ts` (resize); `packages/player-state` (a new local route) | `apps/player-supervisor/src/main.ts` (a new local route); new `output-status.ts` reading `/sys/class/drm` | `features/displays/detail/OverviewTab.tsx`, `CanvasTab.tsx` |
| 2 | — | `apps/player-web/src/ui/screens.ts`, `styles.css`, `app.ts`, `ui/emergency-layer.ts` | `apps/player-supervisor/src/update/repair.ts` (holding page: black, small, top-left) | Wording in `wizard/PairStep.tsx`, `detail/PairingTab.tsx` |
| 3 | `packages/contracts/src/display.ts`, `canvas.ts`, `audit.ts`; `apps/api/src/routes/displays.ts`, `auth/permissions.ts` (`DISPLAY_PATCH_KEYS`); a migration, `packages/db/test/catalogue/grants.json`, the twins register; `packages/domain/src/geometry.ts` (start coordinate under rotation) | — | — | `lib/displayForm.ts`, `lib/screenWizard.ts`, `lib/screenDetailCanvas.ts`, `wizard/DetailsStep.tsx`, `detail/CanvasTab.tsx` |
| 4 | `packages/contracts/src/manifest.ts` (version 6, earmarked for dated events: settle which comes first), `packages/domain/src/manifest.ts`, `push.ts`, `geometry.ts`; `apps/api/src/publishing.ts` | `apps/player-web/src/core/layout-boxes.ts` | The supervisor's stored-state pins | — |
| 5 | The version-3 reply (`testPattern`), `apps/api/src/routes/player.ts`, permissions, audit (trigger and clear) | `apps/player-web/src/app.ts` | — | `detail/SummaryCard.tsx` |
| 6 | — | — | `infra/player-image/recipe/layer/tinnox-kiosk.yaml` (`wlr-randr` in the field image), `kiosk-browser` (call the helper before Chromium), `device-setup` and `tinnox-setup.example.txt` (a `TINNOX_DISPLAY_MODE` key), the build checks; new `libexec/tinnox/display-mode` helper; new `apps/player-supervisor/src/output-pin.ts` | — |
| 7 | `display.ts`, a new device route `GET /player/output`, `routes/displays.ts`, permissions, route audit; a migration for `display.output_mode`; the lint list of modules allowed to call the API from the supervisor | — | A fetch of the new route feeding `output-pin.ts` | A new Output tab |
| 8 | — | `apps/player-web/src/styles.css`, `ui/stage.ts` | `kiosk-browser` only if the cause is GPU raster | — |
| 9 | — | — | — | `detail/CanvasTab.tsx`, `wizard/DetailsStep.tsx`, `lib/guidance.ts` |
| CEC | `display.ts` (a display-power setting beside working hours), `player.ts` (reported panel power), the delivery state, a migration | `apps/player-web/src/app.ts`, `platform/` (tell the supervisor at the hours' edges); `packages/player-state/src/alive-route.ts` | `tinnox-kiosk.yaml` (`v4l-utils` for `cec-ctl`); new fixed `display-power` helper and root path units; `apps/player-supervisor/src/watchdog.ts` and `update/trial.ts` (CMS-81: a display off on purpose is healthy); new `display-power.ts` | `detail/WorkingHoursTab.tsx` |

Three facts about today's code that shape these items:
- **Neither the page nor the supervisor can set a mode.** Chromium is sandboxed, and the supervisor runs as its own user with `PrivateDevices` and no access to the kiosk's Wayland socket (`tinnox-supervisor.service:29, 88, 90`). Only the kiosk user, which runs labwc and the browser, can call `wlr-randr`; hence the helper in `kiosk-browser`.
- **There is no command channel to a device.** The CMS-set mode (item 7) reaches the supervisor by a device route it polls, as player updates do; scheduled CEC standby needs none, because the page already has the working hours in the manifest.
- **A new setup-file key is not free.** `device-setup` refuses the whole file when it breaks a rule, so a card written for a new image would lose its Wi-Fi and name on an older one. Declare the key as an image feature (CMS-82).

**Not proposed:** a separate LED section or device kind; a free-text modeline field as Yodeck has; generating EDID files; `video=` words on the kernel command line; switching the HDMI signal off to blank an LED wall (senders show "no signal" or freeze the last frame); CEC on the LED type; cabinet modelling; more than one player per wall (the Pi cannot synchronise refresh with another Pi, so seams tear).

Stale lines to fix with these items: `packages/contracts/src/canvas.ts:57` still calls the content rectangle "reserved for later LED mapping"; `docs/architecture-and-hardware.md:131` describes `video=` modes that the image no longer allows; `docs/tinnox-mvp-spec.md:346`, `docs/acceptance-tests.md:52` and `docs/implementation-backlog.md:84` say the mode is forced from the canvas profile and should name the mechanism of item 6.

## 4. Decisions for TINNOX

Each has options and a recommendation. On 2026-12-11 Michael took the recommendation for B to H (DEC-46; H deferred). A is open: he asked where kiosks fit in the type names.

**A. Kiosks and LED walls in the portal.**
- a) One screen UI with a screen type ("TV or LCD panel", "LED through a sending card") that changes defaults and wording.
- b) A separate LED section with its own screens.
- c) No type; one form for both, with LED help text.

**Open (2026-12-11).** Recommend **a**. The data model is the same, the industry does the same, and the range mixes LED and LCD kiosks. b doubles the portal for no gain; c leaves LED installers with kiosk wording and no start-coordinate help.

**B. How an LED screen's canvas meets the signal.**
- a) The canvas is the mode the box asks for (1440 × 900 on the bench box), and the wall is a content rectangle at the box's start coordinate. Works in the Pi's output today (Marginal: 1 to 2 levels at the edges); only for walls that fit inside the box's mode; safe only with item 4.
- b) Set the box's input resolution to the wall size in NovaLCT, ViPlex or HDSet, so canvas, wall and mode are one size.
- c) Standardise every install on a 1920 × 1080 input.
- d) Set the mode at the Pi (from the box's list, or custom) when the wall does not fit and b is not available.

**Decided 2026-12-11 (DEC-46).** Recommend **a as the default, together with item 4; b where the box takes it, after MC-10a; d as the fallback, with custom modes only after stage B**. Not c: this box does not offer 1080p. Very small walls (320 × 240, say) cannot be a mode at all, because below about 640 × 480 at 60 Hz the pixel clock falls under the 25 MHz floor of HDMI and DVI; those stay on a.

**C. Report the output mode and warn on a mismatch (item 1).**
- a) Build it first, before any other LED item.
- b) Build it with the LED type (item 3).
- c) Not now; installers check over SSH or by eye.

**Decided 2026-12-11 (DEC-46).** Recommend **a**. It helps TVs too (a TV that falls back to 1024 × 768 is the same fault), and decisions B and D depend on it. Medium, not small: it is the reserved heartbeat version 3, and two exact version tests and the player's fallback chain change with it.

**D. Setting the output mode (Yodeck's forced resolution).**
- a) Never: the box's EDID decides, and the installer sets the box.
- b) Planned: the device can set its own mode in the next image batch (item 6, setup file first; listed modes, custom behind an explicit setting after stage B; timed revert unless a person confirms), and a per-screen picker in the CMS fed by the reported mode list follows (item 7).
- c) Now: a free forced mode per screen, as Yodeck does.

**Decided 2026-12-11 (DEC-46).** Recommend **b**. The MVP spec and PRV-05 already require it; MC-10b showed the box accepts a mode the Pi sets, which removes the 10 December objection; and the image cannot change over the air, so the hook must be in the image before any unattended LED site. The box held its own EDID choice through one 10-second cable pull and a port move (MC-03); MC-11's power cases are pending. Not c: a mode the box rejects is a black wall, and DVI gives the Pi no lock signal, so only a person or a timer can confirm. Keep the ban on `video=`.

**E. Pairing an LED screen on site.**
- a) Pair at staging on a monitor before the player goes to site (no code).
- b) Draw the pairing code at the top-left of the signal as well (item 2).
- c) Pre-provisioned players that need no code (PRV-03).

**Decided 2026-12-11 (DEC-46).** Recommend **a now and b next**. b's first version is a second small code drawn by the page, with no image change; a position from the setup file comes with the image batch. c stays with the provisioning work it belongs to.

**F. Controller adapters (brightness, power, status).**
- a) Not before the content items, and only after Q13 and Q14 name the controllers per package.
- b) Start a Huidu adapter now.

**Decided 2026-12-11 (DEC-46).** Recommend **a**. Content does not need them, which models to support is still open, and the MCTRL300 and Huidu T901 have no network control to adapt.

**G. A Windows machine and parts for the open tests.** MC-10a (does a NovaLCT input size reach the Pi?) and stage B (what the box puts on the LEDs) both need NovaLCT, which runs only on Windows.
- a) Borrow an x86 Windows laptop, and get the stage B parts in the same step: one receiving card, one module with its configuration file, a 5 V supply.
- b) Windows in a virtual machine on the Mac (VMware Fusion is free; Parallels has a trial). Windows on Arm may not drive the box's USB serial chip, so this could fail.
- c) Skip MC-10a and stage B; rely on stage A.

**Decided 2026-12-11 (DEC-46).** Recommend **a**, with **b** only as a first try. Repeat MC-B2 at MC-10b's custom 1376 × 774 mode, since decision D's custom modes rest on it. MC-11 and MC-12 need no Windows and should run now (MC-12 needs a second micro-HDMI cable).

**H. HDMI-CEC display power for TV and LCD screens (Yodeck's "Turn monitor ON/OFF").**
- a) A separate card after CMS-81, with a half-day bench spike before the image batch is frozen.
- b) Build it with the LED items.
- c) Never.

**Decided 2026-12-11 (DEC-46): deferred.** Recommend **a**, and first confirm which screens the Linux player will drive: DEC-20 (proposed) puts LCD kiosks on Android, where Yodeck itself has no CEC. CEC does nothing for LED senders (the MCTRL300's input is DVI). Today a dark screen reads as a hung page: the watchdog restarts the browser and then the device, and update trials run at night, exactly when a scheduled-off display is off (CMS-81), so that must be settled first. Nothing exists yet beyond a udev rule that ignores CEC remote keys; neither image has `cec-ctl`. Scheduled standby needs no command channel; a manual on/off button does.

## 5. Still open

- **MC-10a**: does an input resolution set in NovaLCT change the EDID the Pi sees? Needs Windows.
- **Stage B**: one receiving card and one LED module, to see the crop, black level and colour on LEDs (MC-B1 to MC-B5), at the EDID mode and at a Pi-set custom mode. Needs Windows and the parts.
- **MC-11**: hotplug and power order (box powered before or after the Pi, a power cut). Needs the tester at the bench.
- **MC-12**: a monitor on the second port (bench gap 7, the kiosk pinned to one output). Needs a second micro-HDMI cable.
- **The eye check of MC-07** on the monitor, and the RUN LED and the portal's "In sync" at the end of the soak.
- **RGB range on HDMI-input senders** (TB40, TB50, Huidu VP; bench gap 5). The MCTRL300's full range came from a DVI sink; a CEA mode on an HDMI sink goes out limited by default, and `wlr-randr` cannot change it.
- **The watchdog while the sink is gone** (bench gap 6, CMS-81).
- **Runtime checks for item 6**: `wlr-randr` run by the kiosk user from `kiosk-browser` applies the mode and the box keeps lock; the supervisor can read `/sys/class/drm` inside its sandbox; a browser restart after every hotplug is acceptable on site.
- **TB40 and TB50**: sync mode, the EDID they present, and scale on or off. Next round, after the MCTRL300.
- **The MCTRL300's firmware**, which may explain the 1440 × 900 EDID instead of 1920 × 1080. Needs NovaLCT.

## 6. Sources

- Bench results: `docs/hardware-test-mctrl300-round-1.md` sections 6 and 7.
- Research of 10 December 2026, with vendor sources: `docs/research/led-walls-2026-12-10/`.
- Review of 11 December 2026: an independent review of decisions A to G by Fable 5.2, and four module maps (contracts, database and API; player page; supervisor and image; portal), each re-checked against the code by a second agent: `docs/research/led-walls-2026-12-10/review-2026-12-11.md`. Its findings are folded into sections 1 to 5.
- Yodeck: "Support for LED board screens and billboards" (https://yodeck.com/docs/x/IoACAg, updated 5 November 2026); Sound/Display settings (https://www.yodeck.com/docs/user-manual/sound-display-introduction/); custom ratios (https://www.yodeck.com/docs/user-manual/screen-sizes-aspect-ratios-layout-editor/); Raspberry Pi 5 support (https://www.yodeck.com/docs/user-manual/software-support-for-raspberry-pi-5-2); screen actions including CEC: `docs/yodeck-workflow-audit.md` (Remote actions) and `docs/yodeck-gap-analysis-2026-11-28.md` (Display power).
- Broadsign display types and the mismatch incident: https://docs.broadsign.com/broadsign-control/latest/en/display-types.html.
- NovaStar MCTRL300 specification V2.4.3 and NovaLCT manual V5.9.2: links in `docs/research/led-walls-2026-12-10/controller-specs.md`.
