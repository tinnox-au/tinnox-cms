# LED video walls on the TINNOX web player: compatibility review

## 1. Verdict

**Mostly yes on the software side. On the hardware side it has not been tried yet.** The CMS, the manifest and the player already handle any canvas shape from 16 to 16384 px per side: 768x448, 1376x774, 640x1344 and wide strips all work. When the Pi's HDMI output size equals the canvas, the player draws it pixel for pixel.

The player cannot set the HDMI output itself. The Pi takes whatever mode the sending card's EDID (the resolution list the card advertises) offers. So today a wall shows correctly in only two cases:
- **(a)** someone sets a custom EDID on the Huidu or NovaStar sender that equals the canvas; or
- **(b)** the screen's canvas is set to the HDMI frame (for example 1920x1080), and the "content rectangle" is set to the region the sender takes (for example 0,0,768x448).

Nothing has been run on a real LED controller yet.

## 2. The chain, step by step

| Step | What happens | Status | Evidence |
|---|---|---|---|
| Canvas per screen | Stored as `canvas_width/height` (16..16384) with no aspect-ratio rule. Optional content rectangle (all four values or none, must lie inside the canvas, at least 16 px). Fit is contain or cover. Rotation is 0/90/180/270 | BUILT | db/migrations/0001_schema.sql:82-89, :95-104; db/migrations/0006_stage_b_slice1.sql:39-42; packages/contracts/src/canvas.ts:18-21, :54-71; packages/contracts/src/limits.ts:62-63, :109-110 |
| Portal entry | The wizard and the Canvas tab have 4 presets (1920x1080, 1080x1920, 3840x480, 640x1344) plus free Width/Height fields ("A custom size."), a "Limit content to a rectangle" checkbox with 4 number fields, and default fit. Rotation is only on the Canvas tab, not in the wizard | BUILT | apps/portal/src/lib/screenWizard.ts:151-157; apps/portal/src/lib/screenDetailCanvas.ts:24-30; apps/portal/src/features/displays/wizard/DetailsStep.tsx:308-404; apps/portal/src/features/displays/detail/CanvasTab.tsx:226-243, :273-296; packages/contracts/src/display.ts:151-164 (create has no rotation) |
| API | Create and PATCH check canvas + rectangle and audit the change | BUILT | apps/api/src/routes/displays.ts:249-292, :350-360, :399-423 |
| Capability check | The browser route allows a canvas up to 16384, the content rectangle, 4 zones, contain/cover, and no audio | BUILT | packages/delivery/src/browser/browser-route.ts:40-63; packages/domain/src/capability.ts:43-66 |
| Manifest | Publishing copies canvas, content rectangle, fit and rotation into the manifest. A canvas change reaches the screen only after the next push | BUILT | apps/api/src/publishing.ts:653-661; packages/contracts/src/manifest.ts:57-58, :148; packages/domain/src/push.ts:184-195 |
| Layouts | Zones are stored in basis points of the content rectangle, so one layout fits any shape. A zone under 16 px is refused at publish. The portal offers only a bottom-band preset; the API accepts any 1-4 boxes | BUILT (UI PARTIAL) | packages/domain/src/geometry.ts:61-74; packages/domain/src/layout.ts:69-85; apps/portal/src/lib/layouts.ts:27-42; packages/contracts/src/layout.ts:17-45 |
| Player page | The canvas is **always** scaled with "contain" to fit the browser window and centred, with black elsewhere. When the window equals the canvas, scale is 1 and offset is 0, so output is pixel-exact. Otherwise it is resampled and offset: 768x448 in a 1920x1080 window becomes about 1851x1080 at x≈34. There is no "1:1, top-left" mode | BUILT (no exact-pixel mode) | packages/domain/src/geometry.ts:139-154; apps/player-web/src/core/layout-boxes.ts:57-92; apps/player-web/src/ui/stage.ts:29, :95-101; apps/player-web/src/styles.css:29-50 |
| Rotation | Done as a CSS transform of the canvas, not by the compositor or the kernel | BUILT | packages/domain/src/geometry.ts:162-181; apps/player-web/src/ui/stage.ts:106-114 |
| Pairing and slate screens | Fill the whole window and ignore the canvas, content rectangle and rotation (a recorded shortcut). The code text shrinks to fit even a 192x96 window | BUILT (LED risk) | apps/player-web/src/ui/screens.ts:18-20; apps/player-web/src/styles.css:167-224 |
| Pi HDMI mode | Nothing sets it. labwc has no output config, and Chromium gets no `--window-size` or `--force-device-scale-factor`. The build's kernel command-line check **fails on any `video=` word**. The boot partition is read-only. wlr-randr is on the test build only. The device setup file has no display key. Result: the HDMI mode is the sink's EDID preferred mode | MISSING | infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/share/tinnox/labwc/rc.xml:8-36; .../usr/libexec/tinnox/kiosk-browser:229-249; infra/player-image/recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline:50-63; infra/player-image/README.md:104, :334, :374; .../boot/firmware/tinnox-setup.example.txt:11-29 |
| Reporting back | The heartbeat (v1/v2) carries no window size, devicePixelRatio or HDMI mode. Diagnostics show the canvas but not the actual output. There is no remote screenshot | MISSING | packages/contracts/src/player.ts:111-149, :186-201; apps/player-web/src/app.ts:1078-1087 |
| Sending card | Three documented routes: a custom EDID on the sender (NovaLCT / HDSet), a forced `video=` mode on the source, or crop/letterbox at the controller. Recorded limits: T901 at most 3840 wide and 2048 high; TB40 source width 64-2048; TB60 about 2.3 Mpx; Taurus scales down only; VX scales; plain MCTRL generally crops | PLANNED / HARDWARE-UNVERIFIED | docs/architecture-and-hardware.md:95, :135-137, :228; docs/hardware-next-step.md:30-33, :70-75 |
| Video decode | H.264 in Chromium. One zone up to 4K passed on a Pi 5 (≤0.19 % dropped frames), but into a PC monitor. Decisions DEC-36 and DEC-22 dropped mpv and put HEVC on hold, so the architecture doc's mpv lines are out of date | MEASURED (LCD only) | docs/hardware-test-pi5-round-1.md:9, :229-230, :350; docs/decisions-2026-11.md:37, :51 |

Some project docs are out of date:
- `canvas.ts:57` still says the content rectangle is "Reserved for later LED mapping", but it is wired end to end.
- docs/architecture-and-hardware.md:131 describes cage plus `video=` with `rotate=90`, which the image no longer has or allows.

## 3. What works today, and the gaps

**Works today, with no code change:**
- Any canvas size, entered by hand.
- Content rectangle, fit, rotation and zones, all end to end.
- Exact pixels when the HDMI mode equals the canvas.
- The fallback (b), canvas = HDMI frame plus a content rectangle at the sender's capture region. It works in code; on a Pi 5 it was checked only as an LED-shaped band on a monitor (docs/hardware-test-pi5-round-1.md:244). It still needs proving with a real sender.

**Gaps, most important first:**

1. **The player cannot set the HDMI output mode.** Today it depends entirely on the sender's EDID.
   - Fix: a per-device output mode, applied as a labwc `<output>` block or with `wlr-randr --custom-mode`, with wlr-randr shipped in the field image and run before Chromium starts, falling back to EDID if the sink stays dark.
   - Alternative: an allow-listed `video=HDMI-A-1:WxH@60D` word, but that changes the security-reviewed command-line check (preimage90-check-cmdline:50-63) and needs a way to write the read-only boot partition.
   - Effort: medium, or large if the CMS pushes it remotely, because there is no command channel yet (docs/linux-player-build-plan.md:176).
2. **There is no feedback on the output the player actually got.** A wall that is wrongly scaled looks "playing" in the portal.
   - Fix: heartbeat v3 with window size and devicePixelRatio from the page, plus the DRM connector status and mode read by the supervisor. Show a mismatch warning against the canvas on the Canvas tab.
   - Effort: small to medium.
3. **There is no exact-pixel mapping mode.** The canvas is always contain-scaled.
   - Fix: a per-display "pixel-exact, anchored top-left (or at an offset)" option. The player change is a small branch in `layoutBoxes`, which also covers the emergency layer. End to end (contract, migration, manifest version, portal) it is medium.
   - Until then, document fallback (b) as the LED setup method.
4. **The pairing and slate screens ignore the LED region and rotation.** On a sender that crops part of a larger HDMI frame, the code may fall off the LEDs, so pairing would need a monitor.
   - Fix: also draw the code in the top-left region, or take a commissioning region from the setup file.
   - Effort: small to medium. Not checked on hardware.
5. **There are no LED package presets and no sender-capacity warning.**
   - Fix: one shared preset list (the two lists are separate today: screenWizard.ts:151-157 and screenDetailCanvas.ts:24-30), grouped LCD / TINNOX LED, adding 1376x774, 768x448 and the other package sizes once Q23 gives them. Add an optional sender-model field with soft limits (TB40 ≤2048 wide, TB60 about 2.3 Mpx, T901 ≤3840x2048).
   - Effort: small.
6. **The portal wording misleads LED installers.** "Canvas" is described as "the output frame in pixels" (DetailsStep.tsx:310), but the player cannot set the output frame.
   - Fix: in LED mode, label the canvas "HDMI output" and the rectangle "LED area", and remove the stale comment at canvas.ts:57.
   - Effort: small.
7. **Rotation cannot be set in the creation wizard.**
   - Fix: add rotation to `DisplayCreateSchema` and the Details step.
   - Effort: small.
8. **Video limits are fixed per axis at 3840x2160** (packages/contracts/src/limits.ts:57-58). Portrait 2160x3840 and strips wider than 3840 px are refused, although the canvas allows them.
   - Fix: limit the long and short sides instead, or a pixel budget.
   - Effort: small.
9. **Layouts for strips.** The portal has only a bottom band, while side-by-side splits are the natural layout for strips.
   - Fix: add side-split and top-band presets. The API already accepts them.
   - Effort: medium.
10. **No tests of the window = canvas (1:1) case.** e2e uses a 1000x700 window (tests/e2e/02-canvases.spec.ts:33).
    - Fix: add e2e cases with viewport = canvas (768x448, 1376x774, 640x1344, 3840x480) and with 1920x1080 plus a rectangle, asserting scale 1 and offset 0, with a pixel-ruler readback.
    - Effort: small.
11. **devicePixelRatio is not pinned to 1.**
    - Fix: pass `--force-device-scale-factor=1` and set scale 1 in the output config.
    - Effort: small.
12. **There is no warning when a media item's aspect ratio differs from the canvas or zone** (packages/domain/src/capability.ts:85-115).
    - Fix: a non-blocking publish hint.
    - Effort: small.

## 4. Kiosk vs LED wall in the portal

**Recommendation: one Screens UI (one list, one wizard, one screen page) with a "screen type / hardware profile" field. Do not build a separate section.**

- The content model is already identical for both: canvas, rectangle, fit, rotation, basis-point layouts, publishing and the manifest (apps/api/src/publishing.ts:653-661).
- The docs model one Display entity, with features gated by route capability rather than by product type (docs/tinnox-mvp-spec.md:81-82; docs/decisions-2026-11.md:38).
- The product range does not split cleanly either: RobustMicro and RobustMax are LED kiosks (docs/tinnox-context.md:48-57).
- Today the only axis that tells devices apart is `route`, which can only be 'browser' (packages/contracts/src/display.ts:24-27; db/migrations/0001_schema.sql:90). No kind field exists.

What a type field (LCD kiosk / LED via HDMI sender / LED via Huidu card) would switch:

| Concern | LCD kiosk | LED wall | Basis |
|---|---|---|---|
| Canvas presets | 1920x1080, 1080x1920, 3840x2160 | Package sizes (1376x774, 768x448, …) | PRV-05, docs/acceptance-tests.md:52 |
| Output mapping | Scale to fit (today) | Pixel-exact, plus an HDMI-output vs LED-area pair, plus a mismatch warning | geometry.ts:144-154 |
| HDMI mode | EDID auto | Forced or custom EDID, plus a sender capacity check | docs/architecture-and-hardware.md:95, :135-137 |
| Orientation | Portrait panel: 1080x1920 canvas with rotation 90/270 | Usually a portrait canvas size (640x1344) with rotation 0, because the sender maps pixels | docs/player-protocol-v1.md:201 |
| Brightness and power | HDMI-CEC (not built; CEC input is blocked by a udev rule) | Huidu/NovaStar control adapters (planned for release 1/2, not in code) | docs/architecture-and-hardware.md:157, :163; docs/decisions-2026-11.md:27, :30 |
| Touch / interactive | A separate product decision, out of release 1 | Not applicable | docs/tinnox-mvp-spec.md:73, :241 |
| Audio | Possible later; today no route has audio | Usually none | browser-route.ts:58; capability.ts:43-47 |
| Player hardware | RK3588 Android (DEC-20, PROPOSED; app not started) | CM5 Linux | docs/decisions-2026-11.md:35 |
| Delivery route | Browser player | Browser player, or huidu_push for card-only signs (planned) | docs/architecture-and-hardware.md:30-37, :156 |

A real split would only be justified if interactive touch kiosks were built. Record "one UI with a type field" as a decision: the docs only imply it and never state it.

## 5. Bench tests needed on real hardware

Run each on a Pi 5 / CM5 with one NovaStar sender (TB40/TB60 or an MCTRL/VX) and one Huidu sender (T901 or VP):

1. **Mode negotiation (H1, K2):** which mode the Pi picks from the sender's default EDID, and from a custom EDID at 768x448, 1376x774, 640x1344 and 3840x320, at 60 and 50 Hz. Record the timings with wlr-randr or modetest. Does Pi 5 KMS accept low-pixel-clock odd modes?
2. **Mapping (H2):** does each sender crop, scale or map 1:1, and at what offset? Use a 1-px border pixel-ruler slate for both setups, canvas = mode and 1920x1080 plus a rectangle (PRV-05).
3. **No hand adjustment (H3):** the CMS settings alone produce a correct wall.
4. **Forced source mode:** `wlr-randr --custom-mode` and/or `video=…D/e` on a hand-edited test card. Does the sender lock?
5. **Hotplug and power order (H9):** sender powered before or after the Pi, replug, signal loss. Which mode comes back, and does the page re-lay itself out?
6. **devicePixelRatio:** confirm it is 1 on these sinks.
7. **Pairing legibility** on the LEDs, for a cropped frame and for a rotated mount.
8. **Decode load (T1):** 2-4 H.264 zones at LED canvas sizes, plus tall/rotated canvases, on a CM5 in the cabinet, with a 72 h soak.
9. **Sender capacity:** the TB60 about 2.3 Mpx limit per package (PrecisionPro S3/S4 and PrecisionMicro S4 are expected to exceed it: docs/decisions-2026-11.md:101). Behaviour with HDCP.

These depend on open questions Q14 and Q23 (which controller goes in which package; docs/open-questions.md:60, :68-69). No sender is on order yet (docs/hardware-test-pi5-round-1.md:22, :331-333; docs/implementation-backlog.md:131).
