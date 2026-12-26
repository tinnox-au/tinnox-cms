# LED video walls on the Linux player: design note

Date: 2026-12-11. Revised twice the same day: after an independent review of the decisions (Fable 5.2, with the modules each item extends checked against the code), and after a complexity review that cut the plan down before anything was built. Card: CMS-84 (the bench round this note draws on). Status: **DECIDED 2026-12-11 (DEC-46).** Nothing in this note is built, and it changes no code.

The questions:
1. Do we need custom code for each sending card (NovaStar, Huidu)?
2. Can the player show a wall whose shape is not 16:9?
3. Do digital kiosks and LED walls need separate parts of the portal?
4. Yodeck sets the HDMI output from its CMS, and turns TVs on and off over HDMI-CEC. Do we need either?
5. Is the plan more complex than a first LED site needs?

How to read the evidence: `file:line` references are to branch `claude/web-player-led-wall-compat-117af9` at `b9326b0`, which is not yet on `main`. "Bench" means `docs/hardware-test-mctrl300-round-1.md`, section 6, stage A (a Pi 5 into a NovaStar MCTRL300, no LED modules yet). "Research" means `docs/research/led-walls-2026-12-10/`: the notes of 10 December with the vendor sources, the decision review (`review-2026-12-11.md`) and the complexity review (`complexity-review-2026-12-11.md`). **Not verified** marks what nobody has tried.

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

### 1.2 A custom canvas is already supported; one player rule makes it safe for LED

**Every screen has its own canvas of any width and height from 16 to 16384 px, a content rectangle (x, y, width, height) inside it, a fit, and a rotation of 0, 90, 180 or 270.** Outside the content rectangle the player draws black. Layouts are stored in fractions of the content rectangle, so one layout serves any wall shape. This is a superset of Yodeck's custom ratio plus overscan, and matches the offset-and-bounds fields of Fusion Signage and Play Signage.

**What the bench showed:**
- With the canvas set equal to the output mode (1440 × 900 on this box), the content rectangle lands at the set position in the Pi's output: at 0,0 (768 × 448 and 1376 × 774), at 64,32, and on a canvas rotated 90° (MC-06, MC-07, MC-09). This was read from screenshots of the Pi's own output (`grim`), not seen on LEDs (stage B), and is rated **Marginal**: a one-pixel smear of 1 or 2 levels out of 255 at the right and bottom edges, and stale pixels at level 1 outside the rectangle after a layout change. Both are invisible on a monitor; the cause is not traced.
- When the canvas does not equal the mode, the player scales the canvas to fit and centres it (`packages/domain/src/geometry.ts:144-154`, applied in `apps/player-web/src/core/layout-boxes.ts:62-63`). A 768 × 448 canvas on the 1440 × 900 signal was drawn at 1.875 times, blurred and offset 30 rows down (MC-08), and every mode change in MC-10b rescaled and moved the picture. A sending box that crops a fixed region then shows the wrong part of the picture.
- The box decides the mode, not the CMS: this MCTRL300 offers **1440 × 900 at 60 Hz** and no 1920 × 1080 at all (MC-02). A "1920 × 1080 frame" default would have been scaled by 0.75.

**The fix is one player rule on the content rectangle that already exists (CMS-87).** A screen that has a content rectangle is drawn at scale 1 from the signal's top-left (0,0) when the rectangle fits the window; otherwise it is fitted as today, and the player reports "LED area does not fit" in its existing errors list. The content rectangle was reserved for this (`packages/contracts/src/canvas.ts:57`). With the rule:
- The default LED set-up is canvas = wall size, content rectangle = the whole canvas, box start 0,0. A wall elsewhere in the signal uses a larger canvas with the rectangle at x,y.
- The wall is placed right on **any** mode at least as large as the wall, so the mode no longer has to equal the canvas, and a later mode change cannot move or blur it.
- A screen without a content rectangle (every TV and LCD kiosk today, unless set) is unchanged.

**What remains:**
- A wall larger than the box's mode needs the box's input set to the wall size in its own tool (MC-10a, not run), or a mode set at the Pi (MC-10b showed the box locks to one). The image cannot set a mode today: labwc has no output rule, `wlr-randr` is in the test image only (`infra/player-image/recipe/layer/tinnox-test-access.yaml:45`), and the build refuses `video=`. CMS-89 adds a thin hook.
- The portal cannot see the mode: the heartbeat carries no output size (`packages/contracts/src/player.ts:111-149, 193-207`). Until a structured report is built (CMS-85, deferred), the pairing screen shows the signal size (CMS-86) and a wall that does not fit is reported in the errors list (CMS-87).
- The pairing code is drawn in the middle of the signal: at 1440 × 900 it sits at rows 418 to 509, so a 768 × 448 wall at 0,0 shows only a sliver of it (MC-05). CMS-86 adds a small copy at the top-left.

### 1.3 One screen UI; no screen type yet

**Keep one list of screens, one wizard and one screen page, and build no screen type for now.** LED is a preset and help text on the existing screen form: the preset fills the canvas with the wall size, sets the content rectangle to the whole canvas, and says "set the box's start to 0,0". The player needs no type, because the placement rule hangs on the content rectangle.
- The content model is the same for LCD and LED: canvas, content rectangle, fit, rotation, layouts, publishing and the manifest.
- The product range does not split by "kiosk": RobustMicro and RobustMax are LED kiosks; RobustPro, RobustMini and EdgePro are LCD (`docs/tinnox-context.md:53-57`). An LED kiosk is set up like an LED wall, an LCD kiosk like a TV.
- Every general-purpose CMS in the research keeps one screen model; Yodeck has no LED type.
- Revisit a type when a second behaviour only LED screens have appears, such as a controller adapter (decision F).

## 2. How Yodeck does it, and where we differ

Yodeck's recipe for a 768 × 448 wall behind a sender that takes 1920 × 1080 (research: `market-and-yodeck.md` section 2):
1. **Force the HDMI mode per screen in the CMS** (Screens, Sound/Display, Resolution), rather than leaving it on Auto. The CMS marks which modes the display supports; the player reboots to apply it.
2. **Make the layout at the wall's size** with a custom ratio, up to 4096 px, saved for the account if wanted.
3. **Crop with overscan**: right 1152 px and bottom 632 px, so the content sits in the top-left 768 × 448.
4. **Set the sender** to capture 768 × 448 at 0,0, in the vendor's tool, outside Yodeck.

| | Yodeck | TINNOX after this plan |
|---|---|---|
| Where the size lives | On the layout | On the screen (canvas and content rectangle); one layout fits any wall |
| Position of the area | Top-left only, through overscan arithmetic | 1:1 from 0,0, or any x,y; independent of the output mode |
| Who sets the HDMI mode | The CMS, per screen (Pi players only; not on Android) | The box's EDID; the box's own tool; a setup-file key at installation where needed (CMS-89). No CMS picker (CMS-90 deferred) |
| Mismatch alarm | Shows which modes the display supports | "Does not fit" in the player's errors list; signal size on the pairing screen; a structured report later (CMS-85) |
| Pairing on a wall | Not documented | A small code at the top-left with the signal size (CMS-86) |
| Test pattern | None | A wall-size test image published as a playlist, in the install runbook (CMS-88) |
| Display power | CEC on and off, and off outside Working Hours (Pi players; black on Android) | Working hours draw black; CEC deferred (CMS-91) |
| Controller integration | None | Later (decision F) |
| Pi 5 | Beta; its custom-mode article covers only the Pi 3B+ and earlier, and the `config.txt` override it offers no longer works under KMS. Whether its LED recipe works on a Pi 5 is unknown | KMS and Wayland on Pi 5, tested on this bench with a real NovaStar sender |

**Same recipe, done better, behind in one place.** We are behind Yodeck only on a forced resolution from the CMS. Yodeck needs it to make its overscan arithmetic come out; with 1:1 placement we do not, so the picker is deferred, not owed. Yodeck's recipe would plausibly have worked on this box by forcing 1440 × 900, a mode the box lists; a forced 1920 × 1080 is in doubt, because it is not in the box's list and a `wlr-randr` custom mode is CVT at about 173 MHz, over the 170 MHz the box's EDID allows (MC-10b).

## 3. What to build, in order

**The bench comes first (decision G).** MC-11 (power order and hotplug), MC-12 (second port), MC-10a (does the box's input setting reach the Pi) and stage B (one receiving card and one module, so the crop is seen on LEDs once) decide whether the mode-setting hook is needed at all. Nothing deferred below is reopened before them.

The page (`apps/player-web`) updates over the air; the device image (`infra/player-image`) changes only by reflashing a card (`docs/linux-player-update-design.md:354`).

| Order | Card | What | Ships in | Size |
|---|---|---|---|---|
| 1 | CMS-86 | **Pairing code on a wall.** One small extra code at the window's top-left on true black, with the signal size under it. Pairing at staging on a monitor stays the no-code fallback | Player release | About a day |
| 2 | CMS-87 | **LED placement.** A screen with a content rectangle is drawn 1:1 from signal 0,0 when it fits; otherwise fitted, with a "does not fit" entry in the errors list; an "LED wall" preset and help text in the portal. No screen type, no manifest version 6. Existing screens with a content rectangle change picture too: Michael kept the rule as it is without a production count, because the first production release is still in progress (CMS-37); a per-screen "fit" or "1:1" switch waits for manifest version 6 (PR 162) | Player release, portal | 3 to 4 days |
| 3 | CMS-88 | **LED install runbook.** Box set-up steps, a wall-size test image (generator committed) published as an ordinary playlist, a four-corner check. No product code | Docs | Small |
| 4 | CMS-89 | **Image hook, in the next image batch, after the bench.** `wlr-randr` in the field image; `kiosk-browser` applies a `TINNOX_DISPLAY_MODE` setup-file key at each browser start (listed modes; custom only after stage B shows one on LEDs). Declared as an image feature (CMS-82). A new image batch was due anyway when this was written (pilot images trusted a development root key, replaced by a reflash on 20 December 2026) | Image reflash | Small to medium |

**Deferred, with the trigger that reopens each:**
- **CMS-85, structured output report**: window size and pixel ratio as the first fields of heartbeat version 3, one Overview line and a mismatch warning. Before the first LED site runs unattended, or when version 3 telemetry is built. Not as an optional field on version 2: schemas are strict, and a player whose version-2 report is refused falls back to version 1 and loses emergency messages for up to an hour (`apps/player-web/src/core/heartbeat.ts:236-262`).
- **CMS-90, output mode per screen from the CMS**: when a named site needs a mode change without a visit, and a faster device poll exists (the supervisor asks once an hour, `apps/api/src/routes/player.ts:542-545`).
- **CMS-91, HDMI-CEC display power** for TV and LCD screens: after CMS-81.
- Supervisor logic for the pinned mode (re-apply after hotplug, timed revert, confirmation): with CMS-90. Until then a pinned mode returns at the next browser start after a hotplug (nightly at 03:30); with CMS-87 the picture keeps its place meanwhile.

**Which existing modules each card changes:**

| Card | Modules |
|---|---|
| CMS-86 | `apps/player-web/src/ui/screens.ts`, `styles.css`; the new element gets its own test id (the e2e helper matches `pairing-code` strictly) |
| CMS-87 | `apps/player-web/src/core/layout-boxes.ts` (the one scaling point; lay out in the turned canvas's own footprint so a rotated wall also lands at 0,0), `apps/player-web/src/ui/stage.ts` (pass the display-level content rectangle: a zone view always carries its own, `packages/contracts/src/manifest.ts:459`), `packages/domain/src/geometry.ts`; one errors-list entry; the e2e case at `tests/e2e/02-canvases.spec.ts:57-61` changes; portal presets in `apps/portal/src/lib/screenWizard.ts` and `screenDetailCanvas.ts` |
| CMS-88 | A runbook under `docs/` and a pattern generator using `tests/support/png.ts` (as in `docs/hardware-test-mctrl300-round-1.md` section 3) |
| CMS-89 | `infra/player-image/recipe/layer/tinnox-kiosk.yaml` (`wlr-randr`), `kiosk-browser`, `device-setup` and `tinnox-setup.example.txt` (the key; an older image refuses the whole setup file on an unknown key, `device-setup:81-86`), the image build checks |

**Not proposed:** a separate LED section or device kind; a screen type column (for now); a free-text modeline field as Yodeck has; generating EDID files; `video=` words on the kernel command line; a pushed, audited test pattern; switching the HDMI signal off to blank an LED wall (senders show "no signal" or freeze the last frame); CEC on LED screens; cabinet modelling; more than one player per wall (the Pi cannot synchronise refresh with another Pi, so seams tear).

Stale lines to fix with CMS-87: `packages/contracts/src/canvas.ts:57` still calls the content rectangle "reserved for later LED mapping", and `docs/architecture-and-hardware.md:131` describes `video=` modes that the image no longer allows. MVP spec item 7, PRV-05 and backlog F3 were reworded with DEC-46 to name the setup-file key.

## 4. Decisions (DEC-46, 2026-12-11)

Michael took the recommendations on 11 December, then the simplified plan the same day ("Yes, apply it").

- **A. Kiosks and LED walls in the portal:** one screen UI; no screen type for now. LED is a preset and help text on the existing form. Revisit with the first LED-only behaviour.
- **B. How an LED screen's canvas meets the signal:** 1:1 placement is a player rule on the content rectangle (CMS-87). Default set-up: canvas = wall size, content rectangle = whole canvas, box start 0,0. Set the box's input to the wall size where it allows (after MC-10a); a mode set at the Pi is the fallback, custom modes only after stage B. Never a fixed 1920 × 1080 for every install. Very small walls (320 × 240, say) cannot be a mode at all, because below about 640 × 480 at 60 Hz the pixel clock falls under the 25 MHz floor of HDMI and DVI; they sit inside a larger mode.
- **C. Output report:** deferred (CMS-85). Until then, the signal size on the pairing screen and the "does not fit" entry in the errors list.
- **D. Setting the output mode:** the box's EDID decides and the installer sets the box. The next image batch, after the bench, gets only the thin hook (CMS-89). No supervisor pin and no CMS picker until a named site needs one (CMS-90). No free-text mode and no `video=`.
- **E. Pairing an LED screen on site:** on a monitor at staging now; next, the small code at the top-left with the signal size (CMS-86).
- **F. Controller adapters:** not before the content items, and only after Q13 and Q14 name the controllers per package.
- **G. Bench:** gates the work. MC-11 and MC-12 now; a borrowed x86 Windows laptop and the stage B parts (one receiving card, one module with its configuration file, a 5 V supply) for MC-10a and stage B, before CMS-89 is frozen.
- **H. HDMI-CEC display power:** deferred (CMS-91, after CMS-81).
- **Test pattern:** an install runbook with a test image as a playlist (CMS-88); the pushed pattern is dropped. Manifest version 6 stays free for dated events and layouts in schedules (since 2026-12-13, DEC-49: version 6 goes to web items, CMS-18, and these take the version after).

## 5. Still open

- **MC-10a**: does an input resolution set in NovaLCT change the EDID the Pi sees? Needs Windows.
- **Stage B**: the crop, black level and colour on LEDs (MC-B1 to MC-B5). Needs Windows and the parts.
- **MC-11**: hotplug and power order (box powered before or after the Pi, a power cut). Needs the tester at the bench.
- **MC-12**: a monitor on the second port (bench gap 7). Needs a second micro-HDMI cable.
- **The eye check of MC-07** on the monitor, and the RUN LED and "In sync" at the end of the soak.
- **CMS-87 at runtime**: the placement rule, a rotated wall landing at 0,0, and the e2e change are read from the code only (Michael will test on an LED module).
- **Pairing code legibility** on real LED modules at about 32 px.
- **RGB range on HDMI-input senders** (TB40, TB50, Huidu VP; bench gap 5). The MCTRL300's full range came from a DVI sink; a CEA mode on an HDMI sink goes out limited by default, and `wlr-randr` cannot change it.
- **The watchdog while the sink is gone** (bench gap 6, CMS-81).
- **TB40, TB50 and Huidu boxes**: whether they crop or scale (a scaling box needs no 1:1 placement), and which controller goes in which package (Q14, Q23).
- **The MCTRL300's firmware**, which may explain the 1440 × 900 EDID instead of 1920 × 1080. Needs NovaLCT.

## 6. Sources

- Bench results: `docs/hardware-test-mctrl300-round-1.md` sections 6 and 7.
- Research of 10 December 2026, with vendor sources: `docs/research/led-walls-2026-12-10/`.
- Decision review of 11 December 2026 (Fable 5.2, with four module maps re-checked against the code): `docs/research/led-walls-2026-12-10/review-2026-12-11.md`.
- Complexity review of 11 December 2026 (Fable 5.2 minimal plan and critic, a defender, a code fact-check, Fable 5.2 judge): `docs/research/led-walls-2026-12-10/complexity-review-2026-12-11.md`.
- Yodeck: "Support for LED board screens and billboards" (https://yodeck.com/docs/x/IoACAg, updated 5 November 2026); Sound/Display settings (https://www.yodeck.com/docs/user-manual/sound-display-introduction/); custom ratios (https://www.yodeck.com/docs/user-manual/screen-sizes-aspect-ratios-layout-editor/); Raspberry Pi 5 support (https://www.yodeck.com/docs/user-manual/software-support-for-raspberry-pi-5-2); screen actions including CEC: `docs/yodeck-workflow-audit.md` (Remote actions) and `docs/yodeck-gap-analysis-2026-11-28.md` (Display power).
- Broadsign display types and the mismatch incident: https://docs.broadsign.com/broadsign-control/latest/en/display-types.html.
- NovaStar MCTRL300 specification V2.4.3 and NovaLCT manual V5.9.2: links in `docs/research/led-walls-2026-12-10/controller-specs.md`.
