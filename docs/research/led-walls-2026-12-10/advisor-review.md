ADVISOR REPORT: LED walls in TINNOX CMS (independent judgement)

Tags: [S] = sourced from the supplied research; [R] = read in our repo this run; [J] = my judgement; [U] = unverified pending runtime. I did no new web research and tested nothing on hardware.

## 1. Industry-standard model, and where TINNOX stands

The model that every vendor with real LED documentation converges on has three parts [S: Yodeck, BrightSign, Broadsign, Fusion, Play Signage, Xibo community, NovaLCT, LedSet]:
- **Signal:** a standard HDMI mode, usually 1920x1080@60, forced rather than auto-detected.
- **Mapping:** the sender captures a wall-sized region pixel-to-pixel at a start X/Y, normally 0,0.
- **Canvas:** content is authored at the wall's exact pixel size and placed 1:1 in that region, with black elsewhere.

A custom mode equal to the wall is the secondary route. Controller scaling is the fallback ("a fallback, not a best practice", NowSignage [S]).

**Where TINNOX matches or beats it [J]:**
- The per-screen free WxH canvas (16-16384) plus an x,y,w,h content rectangle is a superset of Yodeck's right/bottom overscan and equals Play Signage's and Fusion's offset-plus-bounds.
- Layouts in basis points of the rectangle are better than per-layout ratios (Yodeck, Xibo, ScreenCloud): one layout serves any wall.
- Four rotations in the CMS is the norm.

**Where it falls short [J]:**
- The audit says "pixel-exact only when the mode equals the canvas". That is true, but the deeper gap is that we neither know nor pin the mode, and on a mismatch we do the worst thing for LED. `canvasToViewport` always contain-scales and centres [R: packages/domain/src/geometry.ts:144], which resamples and shifts content off the capture origin. Every LED recipe read places content 1:1 and anchored [S].
- Our system screens are centred with vh fonts [R: kiosk-browser "not set up" page]. On a 1080p frame with a 320x240 capture at top-left, the wall shows nothing. The pairing code probably has the same problem; I did not check that page.

**Where I disagree with the research:**
- "Behind all three Pi competitors" is overstated. Yodeck's forced mode and overscan rest on legacy firmware paths and are undocumented on Pi 5; info-beamer forbids touching the cmdline; Broadsign does not enforce resolution on its Linux player; Screenly's own docs conflict [S]. Nobody documents a clean CMS-set mode on Pi 5 under KMS/Wayland.
- "Always top-left" is wrong: OptiSigns' example is bottom-left, and Fusion, Play Signage and NovaLCT all have offsets [S]. Keep x,y.
- Our ban on `video=` is defensible and matches info-beamer's stance [S]. Per-device modes do not belong in a read-only image's cmdline [R: preimage90-check-cmdline]; set them at run time in the compositor from /data.

## 2. Planned fixes: classification and order

| # | Fix | Class [J] | Note |
|---|---|---|---|
| 1 | Output-size reporting with mismatch warning | Table stakes | Broadsign opens a "resolution mismatch incident"; Yodeck marks supported modes [S]. A first version needs no image change: the player page reports window size and devicePixelRatio. |
| 2 | 1:1 anchored rendering | Table stakes | Make it a per-screen scaling policy: "fit" (kiosk default) or "1:1, anchored top-left" (LED default), not a separate mode. |
| 3 | Screen profile plus LED wording and presets | Table stakes, cheap | One Display entity with a profile enum (TV/kiosk or LED wall) that only drives defaults and wording. |
| 4 | Device-set output mode via wlr-randr on labwc | Table stakes for LED, highest risk | Stage A: pin a mode from the sink's own EDID list. Stage B: `--custom-mode`. Stage B has no confirmed Pi 5 report [S], so it needs a hardware spike first. |
| 5 | Sender capacity warning | Mild differentiator | A simple rule is worth it. A per-model sender database is over-engineering. |
| 6 | Huidu/NovaStar brightness, power and status adapters | Differentiator | No mainstream CMS has these [S]; CityScreen is a snippet-only exception [S]. |

**Notes on the rows:**
- **Row 1.** Stage two adds, from the supervisor: connector state, active mode and refresh, EDID preferred mode and sink name.
- **Row 2.** On a mismatch, 1:1 fails safe (still aligned if the mode is larger); contain fails unsafe.
- **Row 2, to verify.** Zone boxes should snap to integer pixels, since one basis point of 768 px is 0.08 px. I did not check `layout-boxes.ts`.
- **Row 3.** For LED, ask for "wall size", "HDMI signal" and "position in signal", and derive the canvas and rectangle from them. Those are the terms Yodeck and NovaLCT users know.
- **Row 5.** The simple rule: fits 1920x1080; otherwise needs a custom or 4K input; plus a per-port pixel hint.

**Over-engineering [J]:** a separate LED device type or section (only Samsung MagicINFO has one, for its own hardware [S]), cabinet modelling, generated EDID files on the Pi, multi-HDMI canvases, and genlock.

**Order [J]:** 1 (browser-only) → 2 → 3, together with region-aware pairing and error screens → 4A → 5 (simple rule) → test pattern → 4B after the spike → 6.

## 3. HDMI mode strategy for a Pi 5 into NovaStar/Huidu

**Default [J]: decide by wall size.**

- **Wall fits in 1920x1080:** use 1080p60 plus the wall region at the sender's capture offset, rendered 1:1.
  - It works with every sender; some take only 1080p [S: BrightSign].
  - It needs no custom timings and survives a sender swap or reset.
  - Small walls cannot use a native mode anyway: 320x240@60 is far below the HDMI 25 MHz pixel-clock floor.
  - It is what BrightSign, Broadsign, Yodeck and NovaLCT default to [S].
- **Wall exceeds 1080p in either dimension (3840x480, 640x1344):** set a custom input resolution on the sender through its EDID, in NovaLCT or HDSet.
  - The Pi already follows the EDID preferred mode, so this works today with no image change. The sender is the sink that must accept the timing, so it should own it [S: MCTRL660 "Set Input Resolution" sets the graphics card's output].
  - The Pi then pins and verifies that mode (4A).
- **Pi-forced custom mode (4B):** fallback only, for senders that cannot hold a custom EDID.
- **Generated `drm.edid_firmware`:** not in version 1. Raspberry Pi's own paper calls from-scratch EDIDs "not usually feasible" [S].

**Risks:**
- **No feedback over HDMI.** A forced mode the sender rejects gives a black wall with no signal back to us. Only pin modes in the EDID list by default. Stage B needs an operator "I can see it" confirmation with auto-revert, in the style of info-beamer's 6-minute revert [S].
- **Sender EDID is often wrong.** One sender reported 1024x768 [S: OptiSigns]. Hence pin plus report.
- **Power-cycled walls [J][U].** Walls are often switched off nightly by timers, so the sender disappears and hot-plugs each morning. Test labwc and Chromium with zero outputs and a re-plug. We may need a single static `video=HDMI-A-1:D` word, a much smaller exception than per-device modes.
- **Sender limits.** Huidu T901 is 1280x1024 pixels, widest 3840; MCTRL660 is at most 1920x1200@60 or 3840 wide [S, third-party in our docs]. Custom-input support varies by model.
- **Colour format.** YCbCr over HDMI gives a pink tint on NovaStar inputs [S]. Force RGB full range on the Pi [U].
- **Performance.** A 4K signal for wide walls costs Chromium on a Pi 5 heavily, and the Pi 5 has no H.264 hardware decoder [S]. Prefer a 3840x480 custom mode over 3840x2160.
- **Never switch HDMI off to blank an LED wall [J].** Senders show "no signal" or freeze the last frame. Render black, or use the controller.

## 4. Kiosk vs LED in the UI

Keep one screen model with a profile [J]. Every general CMS read does this [S: Yodeck, Xibo, BrightSign, Broadsign, ScreenCloud, Fusion]; Xibo's community guide recommends a dedicated display profile for LED boards [S]. The best pattern is Broadsign's "Display Type" (resolution, orientation, enforce flag, mismatch incident) plus Play Signage's offset and bounds. The profile switches defaults (1:1 instead of fit, pinned mode, LED wording, capacity hints, later the controller tab). It is not a separate list or entity.

## 5. Things not yet considered [J unless tagged]

- **Region-aware system screens.** The pairing code, "not set up", boot splash and browser-restart flash should repeat the essential text small at the top-left, on a black compositor background with the cursor hidden.
- **Test pattern.** Pushed from the portal: 1 px border, corner markers, coordinate grid and the wall's WxH as text. NoviSign and Fusion users do this by trial and error [S].
- **Screenshots and preview.** Crop them to the content rectangle. Fugo flags preview mismatch as the main drawback of region mapping [S].
- **Media sized to the wall.** The media worker can resize images and transcode video to the wall's exact pixels: sharper downscaling and much lighter decoding. A real differentiator.
- **Authoring guidance by pitch.** Minimum text height in pixels, no 1 px lines, high contrast, and templates at the presets. Rule of thumb: viewing distance in metres is roughly the pitch in millimetres.
- **Brightness schedules** by sunrise/sunset or sensor (Broadsign auto-brightness, ViPlex [S]). Enabling the Huidu HTTP API can stop HDPlayer schedules [R: docs/architecture-and-hardware.md], so TINNOX must be the sole owner.
- **50 Hz vs 60 Hz.** Keep the signal at 60 Hz; panel refresh is the receiving cards' job. 25/50 fps video will judder slightly; accept it. Halving to 30 Hz doubles the per-port capacity on Huidu [S].
- **Multiple players on one wall.** The Pi cannot genlock [S: info-beamer], so seams tear. The rule should be one player per sender, with the sender's ports handling the split.
- **Rotation.** CSS rotation of video in Chromium on a Pi 5 is unverified for smoothness [U].
- **Reusable named sizes** at account level (Yodeck Custom Ratios, Xibo Resolutions [S]). Nice to have, later.
- **Commissioning record per screen:** sender model, input resolution, capture offset and who holds the NovaLCT/HDSet backup. Our hardware doc already asks for this [R: docs/architecture-and-hardware.md, questionnaire items 5-6].

Files read: packages/domain/src/geometry.ts, .../infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/kiosk-browser, .../infra/player-image/recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline, .../docs/architecture-and-hardware.md (grep only).