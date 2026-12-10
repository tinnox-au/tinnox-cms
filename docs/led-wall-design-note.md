# LED video walls on the Linux player: design note

Date: 2026-12-11. Card: CMS-84 (the bench round this note draws on). Status: **PROPOSED**. Nothing in this note is built, and it changes no code. It answers three questions asked on 10 December 2026, folds in what the MCTRL300 bench showed overnight, and lists the decisions TINNOX needs to make before any LED work is planned.

The three questions:
1. Do we need custom code for each sending card (NovaStar, Huidu)?
2. Can the player show a wall whose shape is not 16:9?
3. Do digital kiosks and LED walls need separate parts of the portal?

How to read the evidence: `file:line` references are to `main` at `b9326b0`. "Bench" means `docs/hardware-test-mctrl300-round-1.md`, section 6, stage A (a Pi 5 into a NovaStar MCTRL300, no LED modules yet). "Research" means the notes of 10 December 2026 under `docs/research/led-walls-2026-12-10/`, which carry the vendor sources. **Not verified** marks what nobody has tried.

## 1. The three answers

### 1.1 No code per sending card for content

**The Pi sends an ordinary video signal, and the sending card is a display to it.** A NovaStar or Huidu sender takes HDMI or DVI in, crops (or on some models scales) a region of it, and sends that region to the receiving cards behind the modules. The player does not know which brand is on the other end of the cable, and does not need to.

What the bench showed, with no TINNOX code for the box:
- The Pi read the MCTRL300's EDID (its list of accepted modes) and chose its preferred mode by itself (MC-02).
- The box locked to the Pi's signal, unlocked when the cable was pulled, and locked again on replug with no browser or compositor restart (MC-03).
- The Pi sends plain DVI with 8-bit RGB at full range, so no infoframes and no colour-format surprises (MC-04).
- It kept lock through mode changes made on the Pi (MC-10b) and through an 8-hour soak (MC-13).

**What does differ per vendor, and is not code in the player:**
- One-time set-up at installation, in the vendor's own tool: the input resolution or EDID, the start coordinate of the crop, and the receiving-card map (NovaLCT for the MCTRL300, ViPlex for the TB40/TB50, HDSet for Huidu). These tools run on Windows or a phone.
- Later and optional: a control adapter per vendor family for brightness, power and status over the network. That is a selling point, not a requirement for showing content (DEC-05 keeps it in the release plan).

**Yodeck works the same way.** Its LED support is a help article, for Raspberry Pi players only. It names no controller brand and integrates with none; brightness and power stay in the controller's tools. None of the fourteen other products in the research integrates with NovaStar or Huidu either; only Samsung's MagicINFO controls LED hardware, and only Samsung's own (research: `market-and-yodeck.md` sections 1 to 3).

### 1.2 A custom canvas is already supported, and the bench shows it pixel-exact

**Every screen has its own canvas of any width and height from 16 to 16384 px, a content rectangle (x, y, width, height) inside it, a fit, and a rotation of 0, 90, 180 or 270.** Outside the content rectangle the player draws black. Layouts are stored in fractions of the content rectangle, so one layout serves any wall shape. This is a superset of Yodeck's custom ratio plus overscan, and matches the offset-and-bounds fields of Fusion Signage and Play Signage.

**What the bench showed:**
- With the canvas set equal to the output mode (1440 × 900 on this box), the content rectangle lands pixel for pixel where it is set: at 0,0 (768 × 448 and 1376 × 774), at 64,32, and on a canvas rotated 90° (MC-06, MC-07, MC-09). The only flaw is a one-pixel smear of 1 or 2 levels out of 255 at the right and bottom edges, and stale pixels at level 1 outside the rectangle after a layout change. These are invisible on a monitor and rated Minor; the cause is not traced.
- **This corrects the 10 December advice**, which said the "standard frame plus a wall-sized region" route would need a new pixel-exact mode in the player. It does not: the canvas must simply equal the output mode.
- When the canvas does not equal the mode, the player scales the canvas to fit and centres it (`packages/domain/src/geometry.ts:144`). A 768 × 448 canvas on the 1440 × 900 signal was drawn at 1.875 times, blurred and offset 30 rows down (MC-08). A sender that crops 768 × 448 at 0,0 would show the wrong picture.

**So the gap is not drawing; it is knowing and holding the mode.** The box decides the mode, not the CMS:
- This MCTRL300 offers **1440 × 900 at 60 Hz** and no 1920 × 1080 at all (MC-02). The datasheet led us to expect 1920 × 1080. A "1920 × 1080 frame" default would have been scaled by 0.75 and never pixel-exact.
- The portal cannot see the mode: the heartbeat carries no output size (`packages/contracts/src/player.ts:180-206`). On the bench the mode was read over SSH.
- The image cannot set a mode: labwc has no output rule, and the build's kernel command-line check refuses `video=` (`infra/player-image/recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline`).
- The pairing code is drawn in the middle of the signal: at 1440 × 900 it sits at rows 418 to 509, so a 768 × 448 wall at 0,0 shows only a sliver of it (MC-05).

### 1.3 One screen UI, with a screen type

**Keep one list of screens, one wizard and one screen page. Add a screen type: "TV or kiosk" or "LED wall".** The type changes defaults and wording, not the data model.
- The content model is the same for both: canvas, content rectangle, fit, rotation, layouts, publishing and the manifest.
- The product range does not split cleanly: the Robust kiosks are LED kiosks (`docs/tinnox-context.md`).
- Every general-purpose CMS in the research keeps one screen model. Yodeck, Xibo, Broadsign and BrightSign all do; Broadsign's "display type" (resolution, enforce flag, mismatch alarm) is the closest to what we need.

**What the LED type would change:**

| Concern | TV or kiosk | LED wall |
|---|---|---|
| Size fields | Canvas presets (1920 × 1080, 1080 × 1920) | "Wall size" and "Position in the signal"; the canvas becomes the signal size the player reports, and the content rectangle is derived |
| Box set-up help | None | The start coordinate to enter in NovaLCT, ViPlex or HDSet, worked out from the position and rotation. The bench shows why: a 448 × 768 area at 0,0 on a 90° canvas lands at the **top right** of the signal, so the box needs start 672,0 (MC-09) |
| On a size mismatch | Scale to fit (today) | Warn, and keep the area at its position rather than scaling it away |
| Pairing and system screens | Full window (today) | Drawn inside the wall area, on true black |
| Later | HDMI-CEC power | Controller tab (brightness, power, status) |

## 2. How Yodeck does it, and where we differ

Yodeck's recipe for a 768 × 448 wall behind a sender that takes 1920 × 1080 (research: `market-and-yodeck.md` section 2):
1. **Force the HDMI mode per screen in the CMS** (Screens, Sound/Display, Resolution), rather than leaving it on Auto.
2. **Make the layout at the wall's size** with a custom ratio, up to 4096 px, saved for the account if wanted.
3. **Crop with overscan**: right 1152 px and bottom 632 px, so the content sits in the top-left 768 × 448. The player reboots.
4. **Set the sender** to capture 768 × 448 at 0,0, in the vendor's tool, outside Yodeck.

| | Yodeck | TINNOX today | TINNOX proposed |
|---|---|---|---|
| Where the size lives | On the layout | On the screen (canvas and content rectangle) | Same; LED wording on top |
| Position of the area | Top-left only, through overscan | Any x, y | Same, plus the box's start coordinate shown |
| Who sets the HDMI mode | The CMS, per screen (Pi players only; not on Android) | The box's EDID; nothing in the CMS | The box's EDID, reported to the portal; pinning later (decision D) |
| Mismatch alarm | Shows which modes the TV supports | None | Warning on the screen page (decision C) |
| Controller integration | None | None | Later (decision F) |
| Pi 5 | Beta; the forced-mode and overscan path is not documented for it, and relies on firmware settings that Raspberry Pi says no longer work under the current display stack | KMS and Wayland on Pi 5, tested on this bench | Same |

**Where Yodeck's approach would not have worked on this box:** it forces a mode, usually 1920 × 1080. The MCTRL300 on the bench does not list 1920 × 1080 in its EDID. Whether it would lock to a forced CEA 1080p60 (148.5 MHz, inside the 170 MHz limit its EDID gives) is **not verified**; the 173 MHz CVT 1080p mode was not tried because it is above that limit (MC-10b). The safer design is to read and report what the box asks for, and to set the box's input resolution in its own tool at installation, which MC-10a will test.

## 3. What to build, in order

Proposed order once TINNOX agrees. Sizes are rough: small is under a day, medium a few days.

| # | Item | Why | Size |
|---|---|---|---|
| 1 | **Report the output mode.** The page reports its window size and device pixel ratio in the heartbeat; later the supervisor adds the connector state, active mode and EDID preferred mode. The screen page shows them and warns when the canvas does not equal the output | The box decides the mode (MC-02); today a wrong canvas looks "playing" in the portal | Small to medium (a heartbeat v3 and a portal notice) |
| 2 | **LED screen type in the portal.** Type field; for LED, wall size and position in the signal, from which the canvas (the reported output size) and the content rectangle are derived; the box's start coordinate shown, rotation included; one shared preset list (there are two today: `apps/portal/src/lib/screenWizard.ts:152`, `apps/portal/src/lib/screenDetailCanvas.ts:25`) | The wording "canvas" and "output frame" misleads installers; the rotated start coordinate is not obvious (MC-09) | Small to medium (a migration for the type, portal forms) |
| 3 | **Pairing and system screens inside the wall area.** Draw the code small at the top-left of the signal as well as full size, or at a position from the device's setup file; true black background (it is RGB 6,10,9 today) | MC-05: the code is off a 768 × 448 wall | Small to medium |
| 4 | **Keep position on a mismatch (LED type only).** Draw the canvas at scale 1 from 0,0 instead of scaling it to fit, so the area stays at the box's start coordinate if the mode grows | MC-08 and MC-10b: a mode change moves and blurs everything | Small in the player; medium end to end |
| 5 | **Test pattern pushed from the portal**: 1 px border, corner marks, grid, and the wall size as text | Commissioning is trial and error today; the bench patterns already exist (`docs/hardware-test-mctrl300-round-1.md` section 3) | Small |
| 6 | **Pin a mode from the box's own list**, set at session start from the device's data partition, with automatic revert if the wall does not confirm. Never on the kernel command line | Only if MC-11 shows the mode changing after a power cut or hotplug; the box's own EDID choice was stable on the bench | Medium |
| 7 | **Clear outside the area, and the 1-level smear** | Minor today; matters if a box ever takes more than the area | Small, after tracing the cause |
| 8 | **Sender capacity hint**: "fits a 1080p input" or "needs a custom input"; per-port pixel count | Avoids walls that no single box can drive (Q23) | Small |
| 9 | **Controller adapters** (Huidu first, then NovaStar): brightness, schedules, power, status | Selling point; no mainstream CMS has it. Waits for Q13 and Q14 (`docs/open-questions.md`) | Large |

**Not proposed:** a separate LED section or device kind; forcing custom modes from the Pi or generating EDID files; `video=` words on the kernel command line; cabinet modelling; more than one player per wall (the Pi cannot synchronise refresh with another Pi, so seams tear).

Two stale lines to fix with item 2: `packages/contracts/src/canvas.ts:57` still calls the content rectangle "reserved for later LED mapping", and `docs/architecture-and-hardware.md:131` describes `video=` modes that the image no longer allows.

## 4. Decisions for TINNOX

Each has options and a recommendation. Answer by letter ("A -> a").

**A. Kiosks and LED walls in the portal.**
- a) One screen UI with a screen type ("TV or kiosk", "LED wall") that changes defaults and wording.
- b) A separate LED section with its own screens.
- c) No type; one form for both, with LED help text.

Recommend **a**. The data model is the same, the industry does the same, and the Robust kiosks are LED kiosks. b doubles the portal for no gain; c leaves LED installers with kiosk wording and no start-coordinate help.

**B. How an LED screen's canvas meets the signal.**
- a) The canvas is whatever mode the box asks for (1440 × 900 on the bench box), and the wall is a content rectangle at the box's start coordinate. Works today, proven on the bench.
- b) Set the box's input resolution to the wall size in NovaLCT, ViPlex or HDSet, so canvas, wall and mode are one size.
- c) Standardise every install on a 1920 × 1080 input, set in the box's tool, with the wall as a content rectangle.

Recommend **a as the supported default**, with **b allowed** where the box takes it, once MC-10a shows that a NovaLCT input setting reaches the Pi. Not c as a rule: this box does not offer 1080p. Under b, very small walls (320 × 240, say) cannot be a mode at all, because below about 640 × 480 at 60 Hz the pixel clock falls under the 25 MHz floor of HDMI and DVI; those stay on a. Revisit c if most boxes turn out to offer 1080p.

**C. Report the output mode and warn on a mismatch (item 1).**
- a) Build it first, before any other LED item.
- b) Build it with the LED type (item 2).
- c) Not now; installers check over SSH or by eye.

Recommend **a**. It is small, it helps kiosks too (a TV that falls back to 1024 × 768 is the same fault), and decision B depends on it: under B a, the portal must know the mode to set the canvas.

**D. Setting the output mode from the CMS.**
- a) Never: the box's EDID decides, and the installer sets the box.
- b) Later: pin a mode from the box's own list at session start, with automatic revert (item 6), if MC-11 shows the mode drifting.
- c) Now: a forced mode per screen, as Yodeck does.

Recommend **b**. The bench box held its EDID choice through replugs and 8 hours. A forced mode the box rejects is a black wall with no way to see why. Keep the ban on `video=`.

**E. Pairing an LED screen on site.**
- a) Pair at staging on a monitor before the player goes to site (no code).
- b) Draw the pairing code in the wall area as well (item 3).
- c) Pre-provisioned players that need no code (PRV-03).

Recommend **a now and b next**. a is the procedure from today; b removes the need for a monitor. c stays with the provisioning work it belongs to.

**F. Controller adapters (brightness, power, status).**
- a) Not before the LED items 1 to 5, and only after Q13 and Q14 name the controllers per package.
- b) Start a Huidu adapter now.

Recommend **a**. Content does not need them, and which models to support is still open.

**G. A Windows machine for the open tests.** MC-10a (does a NovaLCT input size reach the Pi?) and stage B (what the box puts on the LEDs) both need NovaLCT, which runs only on Windows.
- a) An Intel mini PC or a borrowed Windows laptop.
- b) Windows in a virtual machine on the Mac (VMware Fusion is free; Parallels has a trial). Windows on Arm may not drive the box's USB serial chip, so this could fail.
- c) Skip MC-10a and stage B; rely on stage A.

Recommend **a** if one can be borrowed this week, otherwise **b** as a first try. Not c: decision B b and the pixel-for-pixel claim on real LEDs both rest on these tests.

## 5. Still open

- **MC-10a**: does an input resolution set in NovaLCT change the EDID the Pi sees? Needs Windows.
- **Stage B**: one receiving card and one LED module, to see the crop, black level and colour on LEDs (MC-B1 to MC-B5). Needs Windows and the parts.
- **MC-11**: hotplug and power order (box powered before or after the Pi, a power cut). Needs the tester at the bench.
- **The eye check of MC-07** on the monitor, and the portal's "In sync" at the end of the soak.
- **TB40 and TB50**: sync mode, the EDID they present, and scale on or off. Next round, after the MCTRL300.
- **The MCTRL300's firmware**, which may explain the 1440 × 900 EDID instead of 1920 × 1080. Needs NovaLCT.

## 6. Sources

- Bench results: `docs/hardware-test-mctrl300-round-1.md` sections 6 and 7.
- Research of 10 December 2026, with vendor sources: `docs/research/led-walls-2026-12-10/`.
- Yodeck: "Support for LED board screens and billboards" (https://yodeck.com/docs/x/IoACAg, updated 5 November 2026); Sound/Display settings (https://www.yodeck.com/docs/user-manual/sound-display-introduction/); custom ratios (https://www.yodeck.com/docs/user-manual/screen-sizes-aspect-ratios-layout-editor/); Raspberry Pi 5 support (https://www.yodeck.com/docs/user-manual/software-support-for-raspberry-pi-5-2).
- Broadsign display types and the mismatch incident: https://docs.broadsign.com/broadsign-control/latest/en/display-types.html.
- NovaStar MCTRL300 specification V2.4.3 and NovaLCT manual V5.9.2: links in `docs/research/led-walls-2026-12-10/controller-specs.md`.
