# Hardware test, TB40/TB50 round 1: the Linux player into a NovaStar Taurus in sync mode

Board card: CMS-84. Written 2026-12-11, before this bench was set up; nothing below has been run. It follows the MCTRL300 round (`docs/hardware-test-mctrl300-round-1.md`) and reuses its rig, helpers, patterns, `compare.mts` and pass levels; where a step is the same, this plan points to that one instead of repeating it. If a command fails or a screen looks different from what is written here, write down what you saw and we fix the plan together. That is part of the test.

Sources are labelled as in `docs/architecture-and-hardware.md`: OFFICIALLY DOCUMENTED (the maker's own documents), THIRD PARTY (retailers, distributors, forums) and HARDWARE-DEPENDENT/UNVERIFIED (depends on the unit and firmware, not yet seen). The NovaStar facts come from `docs/research/led-walls-2026-12-10/tb50-with-pi5.md` and `docs/research/led-walls-2026-12-10/controller-specs.md`, which cite the documents; the URLs are in section 9.

## 0. What this round is

**Question:** with a Raspberry Pi 5 on the player's test image, a NovaStar TB40 or TB50 in synchronous (HDMI) mode, a PC monitor on the Taurus's HDMI OUT and a Windows laptop with ViPlex Express, what can we prove about the player feeding a Taurus, and does a Taurus let the canvas equal the signal (decision B of `docs/led-wall-design-note.md` section 4: "set the box's input to the wall size where it allows")?

**Short answer: a useful round, and more of it is visible than on the MCTRL300.** Unlike the MCTRL300, the Taurus has a settable input EDID (so the wall size can reach the Pi as its preferred mode), a real HDMI input (so the Pi drives an HDMI sink, where the RGB range question of gap 5 is live), an HDMI OUT (so a monitor can sit behind it), and its own Android player that can take over the screen. The LED picture itself (crop, scale, Output Position, black level) still needs stage B.

| The bench **can** test (stage A: Pi, Taurus, monitor, ViPlex) | The bench **cannot** test without stage B |
|---|---|
| That the unit stays in sync mode with HDMI as its source, across its own reboots (TB-02) | What the Taurus puts on LEDs: Output Position crop, Scale on or off, the receiving-card mapping (TB-B2) |
| The preset EDID it presents and the mode the Pi picks (TB-03) | Black level and colour on LEDs, so whether a limited-range signal matters (TB-B3) |
| Colour format, bit depth and RGB range as the Pi's kernel sets them for an HDMI sink (TB-04) | What the wall shows on signal loss (TB-B4) |
| A custom EDID at a wall size reaching the Pi, and the player pixel-exact at that mode (TB-05, TB-06) | Flicker and tearing on LEDs |
| What HDMI OUT carries, and whether the monitor's EDID leaks through (TB-07) | |
| What ViPlex offers for Scale and Output Position, and the 1.3 Mpx rule (TB-08, settings only) | |
| Signal loss, hotplug and power order, and whether the Taurus falls back to its own content (TB-09) | |
| What HDMI audio the Taurus advertises, and the 48 kHz rule (TB-10) | |
| A short soak (TB-11) and, if both units are used, a TB50 smoke test (TB-12) | |

**The monitor's place.** It goes on the Taurus's **HDMI OUT** only. The LED OUT ports are Gigabit RJ45 sockets carrying NovaStar's receiving-card protocol, not a picture (OFFICIALLY DOCUMENTED: TB50 specification V1.2.5). NovaStar documents HDMI OUT only as "support for HDMI loop" and for chaining players; a distributor calls it a local preview (THIRD PARTY). Whether it carries the raw input or the Taurus's processed image, and whether it is live with no receiving card connected, is HARDWARE-DEPENDENT/UNVERIFIED; TB-07 finds out. So the monitor is a witness of what reaches the Taurus, never of what the LEDs would show. Where a known-good sink is needed (TB-01), the same cable goes straight from the Pi to the monitor, as in MC-01.

**What "the signal" means here** is as in the MCTRL300 plan, section 0: `grim` reads the compositor's buffer; mode, range and infoframes are read from the kernel; nothing measures the cable.

**Rig:**

```
Mac: SSH to the Pi, portal in a browser, pattern and compare scripts (section 3)
   │ Wi-Fi or Ethernet                          internet: the test environment's API
   ▼
Pi 5, test image ──micro-HDMI to HDMI──►  TB40 / TB50  HDMI IN        LED OUT 1, 2: empty (stage A)
   (HDMI0)                                     │ HDMI OUT ──► PC monitor    LED OUT 1 ─► receiving card ─► module [B]
        └── same cable, swapped ──► PC monitor (reference, TB-01)
                                               │ Ethernet control port or the unit's Wi-Fi AP
                                           Windows laptop: ViPlex Express (and NovaLCT for stage B)
```

**Pass levels:** as in the MCTRL300 plan, section 0. Pixel checks: **Pass** with no differing pixel in the region and no lit pixel outside it, **Marginal** when every difference is at most 2 levels per channel, **Fail** otherwise. The one-pixel smear of 1 to 2 levels seen at scale 1 on the MCTRL300 (MC-06, MC-07; its own card) is expected here too and is Marginal, not a Taurus finding. Recovery checks: **Pass** when the player plays again within 60 s with no one touching the Pi or the Taurus and no browser restart, **Marginal** if the watchdog restarted the browser, **Fail** if it needed a device restart or a person. A Taurus that shows its own content instead of the Pi's is a **Fail** of that case whatever the Pi did.

Allow about **4 hours** for stage A once ViPlex reaches the unit, plus a firmware update if Michael chooses one (section 0.2), then the soak. Stage B adds about 3 hours once its hardware works in NovaLCT.

### 0.1 Model and firmware limits

Read the unit's own model and firmware in TB-00 before any check: several limits depend on them, and the research notes disagree on some figures (`docs/research/led-walls-2026-12-10/review-2026-12-11.md` notes that `code-audit.md` and `controller-specs.md` give different TB40 limits). The unit's own ViPlex screens settle it.

| Limit | Figure | Depends on | Source |
|---|---|---|---|
| HDMI input | HDMI 1.3, up to 1920 × 1200 at 60 Hz stated; the real limit is a **153 MHz pixel clock**; no interlaced input | Model (TB40 and TB50 the same) | OFFICIALLY DOCUMENTED: TB40 V1.2.5, TB50 V1.2.5 specifications |
| Safe modes | 1920 × 1080 at 60 Hz is 148.5 MHz: inside. Generic 1920 × 1200 at 60 Hz is about 154 MHz: just over. Wide modes such as 4096 × 560 at 60 Hz fit under the clock | | Inference from the clock limit |
| Load capacity | **1.3 Mpx** (1,300,000 pixels), at most 4096 wide or high. A full 1920 × 1080 picture (2,073,600 px) cannot be shown one-to-one; a TB60 (2.3 Mpx) can | Model: TB40 and TB50 both 1.3 Mpx | OFFICIALLY DOCUMENTED: TB50 V1.2.5, TB60 V1.2.4 specifications |
| Custom EDID size | 512 to 4096 a side on **firmware V5.1.0 or later**; 800 × 600 minimum on earlier firmware (specification V1.2.4) | Firmware | OFFICIALLY DOCUMENTED: TB50 V1.2.5 specification; firmware V5.1.0 release notes |
| Scaling | Before V5.1.0 the Taurus **only scales down**; **upscaling arrives in V5.1.0**. With Scale on, input width (or the screen width, if larger) × screen height must be at most 1.3 Mpx: with a 1920-wide input, the wall is at most about 677 px high | Firmware | OFFICIALLY DOCUMENTED: HDMI Video Source Scaling Instructions V1.0.1 |
| Both LED outputs | Some units drive both Gigabit outputs only on V5.1.0 or later | Firmware | OFFICIALLY DOCUMENTED: firmware V5.1.0 release notes |
| Configuration export and import | V5.1.0 or later | Firmware | Same |
| Tools for V5.1.0 | ViPlex Express V4.1.1 or later, NovaLCT V5.9.2 or later | Firmware | Same |
| Power | TB40: 12 V external adapter. TB50: built-in AC supply with a switch. Otherwise the same video specification and firmware | Model | OFFICIALLY DOCUMENTED: TB50 V1.2.5 specification |
| Audio over HDMI | The sampling rate must be **48 kHz** | | OFFICIALLY DOCUMENTED: TB50 V1.2.5 specification |

The current product page shows firmware V5.1.0.1301 and specification V1.2.5 (OFFICIALLY DOCUMENTED, NovaStar's TB50 product page). No "TB50-4G" model exists: 4G is an optional module.

**What the limits mean for this round's sizes.** The custom-EDID sizes in TB-05 are chosen to show the firmware's limits on the unit itself: 1376 × 774 (PrecisionPro S1, 1.07 Mpx) fits every firmware; 768 × 576 is above the new 512 minimum and below the old 800 × 600 one, so it tells the firmware generations apart; 768 × 448 (PrecisionLuma S1) is below 512 high on any firmware, so it must sit inside a larger mode with a content rectangle, as decision B already says for very small walls.

### 0.2 Choices for Michael before the round

These change what the round can show; none is taken by this plan.

1. **Which unit.** (a) The TB40 for the full round, then the TB50 for the short smoke test TB-12; this is `controller-specs.md`'s order, because the TB40 is the production-like Taurus and the two share their video specification. (b) The TB50 alone for the full round, as in `tb50-with-pi5.md`. (c) Both for the full round. Recommended: (a), unless only the TB50 is on hand.
2. **Which firmware.** (a) Record the firmware as found, run TB-02 and TB-03 on it, then update to the current V5.1.x and run the rest; this shows both what a unit from stock does and what a current one does. (b) Test as found only: if the unit is older than V5.1.0, TB-05's 768 × 576 case, upscaling in TB-08 and configuration export are expected to fail. (c) Update first. Recommended: (a). A firmware update cannot be assumed to be reversible (no downgrade path was read); if the unit belongs to a product package, it is Michael's call whether it may be updated at all.
3. **Windows (decision G).** ViPlex Express runs on Windows. Every check that changes a Taurus setting needs it; without it the round reduces to TB-01, TB-03 (preset EDID only), TB-04, TB-07 and part of TB-09. ViPlex Handy (Android, iOS) lists Video Control for all Taurus players in its V5.1.0 manual, but whether it sets the input EDID, Scale or Output Position was not read: HARDWARE-DEPENDENT/UNVERIFIED.

## 1. Rules for the bench

The MCTRL300 plan's section 1 applies (a bench unit only; logins by holder, never by value; hand changes to the test device written down). In addition:

- **Save before changing.** If the Taurus came from a product package, record its settings in ViPlex (screenshots of every page this plan changes), and on V5.1.0 or later export its configuration to a file, before any change; restore at the end. Do not change its receiving-card or screen configuration.
- **Do not use ViPlex's "Synchronous playback" toggle.** That is NTP or GPS timed playback across several screens, a different feature from HDMI sync mode (OFFICIALLY DOCUMENTED: Taurus Synchronous Playback Implementation Instructions V1.6.7).
- **The Taurus has its own player.** Remove or note any content scheduled on it before the round; content that appears on HDMI OUT or the LEDs instead of the Pi's picture is a result to record, not something to clear silently.
- **Do not touch the bench Pi's update state** during this round (no player-update trial runs while TB-09 or TB-11 runs; `docs/linux-player-update-design.md` describes the trial clock). Do not let a case of TB-09 cross the 03:30 browser restart.

## 2. Equipment and set-up

### 2.1 Hardware for stage A

| Item | Note |
|---|---|
| Raspberry Pi 5, its 27 W supply, cooler, microSD with the test image | As the MCTRL300 plan, sections 2.1 and 2.2. The same card can be reused |
| **Micro-HDMI to HDMI cable** | The Taurus has a real HDMI input; no DVI adapter |
| TB40 with its 12 V adapter, or TB50 with its AC cord | The unit chosen in 0.2. Power it from a separate socket from the Pi, except in TB-09 (d) |
| PC monitor with an HDMI input, and an HDMI cable | On the Taurus's HDMI OUT; also the reference sink of TB-01. Note its preferred mode |
| Windows laptop with **ViPlex Express V4.1.1 or later** | Ethernet to the Taurus's control port, or its Wi-Fi AP. NovaLCT V5.9.2 or later is needed only for stage B and firmware V5.1.0 |
| Mac | SSH, the portal, the scripts of section 3 |

### 2.2 Software and the CMS

As the MCTRL300 plan, section 2.2: the test image (only it has SSH, `grim` and `wlr-randr`), the test environment's portal, and patterns uploaded as CMS media.

### 2.3 Hardware for stage B (optional)

| Item | Note |
|---|---|
| One NovaStar receiving card, for example the A5s Plus | Loads 512 × 384, 3.3 to 5.5 V DC. Its green LED flashes once a second with video, three times every 0.5 s with Ethernet but no video (OFFICIALLY DOCUMENTED: A5s Plus specifications V1.1.1). That the card pairs with the Taurus is HARDWARE-DEPENDENT/UNVERIFIED |
| One LED module of the production type, with its hub board, ribbon and power leads | Best borrowed from a TINNOX product package with its configuration |
| A 5 V LED supply (for example 5 V 40 A) | Indicative price about US$20 to 35 (THIRD PARTY, search snippet) |
| A Cat5e or Cat6 cable, LED OUT 1 to the card | |
| The module's receiving-card configuration file (`.rcfg`) | From the module's supplier; without it the module will not display correctly. Loaded with NovaLCT V5.9.2 or later |

The same parts serve the MCTRL300's stage B; buy them once.

### 2.4 Before the first check

1. Flash and boot the Pi and open the SSH shell with the helpers `K`, `C` and `D` exactly as the MCTRL300 plan, section 2.4, steps 1 to 4. Use a separate bench folder on the Mac: `~/tinnox-tb` instead of `~/tinnox-mctrl300`.
2. Record the Pi's versions with section 2.4 step 3 of that plan.
3. **TB-00, the unit.** In ViPlex Express, with the laptop on the Taurus: record the model, serial number, firmware version, ViPlex's own version, the current source and whether **HDMI Preferred** is set, the input EDID configuration (preset or custom, and its values), the scaling setting, and any content scheduled on the unit. Check the model and firmware against section 0.1 and write down which limits apply. On V5.1.0 or later, export the configuration.

## 3. Patterns and the compare script (on the Mac)

Make the two scripts of the MCTRL300 plan's section 3 (`make-patterns.mts` and `compare.mts`), in `~/tinnox-tb`. Before running `make-patterns.mts`, change its first size list to the sizes this round uses:

```ts
for (const [w, h] of [[1920, 1080], [1376, 774], [768, 576], [768, 448], [64, 32]]) {
```

and the second (the `levels` patterns) to `[[1920, 1080], [1376, 774], [768, 448], [64, 32]]`. Add the size of the stage B module to both lists if it is not 64 × 32. Then run it as written there.

- [ ] Nine PNGs are listed. Upload all of them on the test environment's **Media** page.
- [ ] The self-check passes: `npx --prefix "$REPO" tsx compare.mts grid-768x448.png grid-768x448.png 0 0` prints 0 and 0.

Screenshots: `$K grim -o HDMI-A-1 /tmp/screen.png` on the Pi, then `scp tinnox@tinnox-player.local:/tmp/screen.png ~/tinnox-tb/TB-06a.png` on the Mac, as in that section.

## 4. Pair the Pi (after TB-03)

As the MCTRL300 plan, section 4, with the screen named `Taurus bench`, the canvas at the mode TB-03 found, and one playlist per pattern of section 3 (fit **Contain**): `TB grid 1920`, `TB grid 1376`, `TB grid 768x576`, `TB grid 768`, `TB levels 1920`, `TB levels 1376`, `TB levels 768`, and `TB soak` (`grid-768x448.png` and `levels-768x448.png`, 10 s each).

- [ ] The Overview tab shows **In sync** within a minute of the first push.

## 5. Checks

Record each in section 6: Pass, Marginal, Fail or Not run, with a note, the evidence named, and a phone photo of the Taurus's front lights where it helps. **[B]** marks a stage B check. "The Taurus's lights" below are the front **SWITCH** light (solid in synchronous mode) and the **RUN** light (flashing every 0.5 s with a video source, every 4 s with none; OFFICIALLY DOCUMENTED: TB50 V1.2.5 specification; the timing may differ by revision, as on the MCTRL300: judge slow against clearly faster).

### TB-01 Reference on the monitor

**Goal:** a known-good baseline, the same as MC-01.

1. Pi straight to the monitor. Run MC-01 of the MCTRL300 plan as written, saving `TB-01.png`.
2. On the screenshot, read the pairing page's background colour: RGB 0,0,0 once the player release with true-black system screens (CMS-84, item 84-15) is on the device; RGB 6,10,9 before it.

- [ ] As MC-01; the background colour recorded.

**Evidence:** `TB-01.png`, the `wlr-randr` output.

### TB-02 Sync mode, HDMI Preferred, and the Taurus's own content

**Goal:** the Taurus shows the Pi, and keeps showing it after its own restarts; its Android player never takes over.

1. In ViPlex: set the unit to synchronous mode with **HDMI Preferred** (Monitor & Control, Current Source; OFFICIALLY DOCUMENTED: ViPlex Express user manual V4.1.1). Cable from the Pi's HDMI0 to the Taurus's **HDMI IN**; monitor on **HDMI OUT**.
2. Watch the SWITCH and RUN lights for 10 s; read ViPlex's **Current Source** (expected "HDMI 1" and a resolution); look at the monitor.
3. Restart the Taurus from ViPlex, then by its power (switch on the TB50, adapter on the TB40). After each, repeat step 2 without touching any setting.
4. If the unit can hold scheduled content: schedule a short programme on it in async content for the next few minutes, wait past its start, and repeat step 2. Remove it afterwards.

- [ ] SWITCH solid; RUN at the fast rate with the Pi's signal and the slow rate with the cable out; ViPlex shows HDMI 1.
- [ ] After each restart, and after the schedule's start: still the Pi's picture, with no one touching the unit. Anything else is a **Fail** and a finding (Major): an LED site would show stale vendor content.
- [ ] Recorded: what the monitor shows (whole Pi picture, Taurus content, nothing).

**Evidence:** phone video of the lights, ViPlex screenshots, a photo of the monitor.

### TB-03 The preset EDID and the mode the Pi picks

**Goal:** what the Taurus presents as found, and what the Pi does with it with no help.

1. With the input EDID as found in TB-00 (preset), on the Pi: run MC-02 step 2 of the MCTRL300 plan, saving `/tmp/taurus-preset.edid`.
2. Fetch and decode it on the Mac as in MC-02 step 3. Keep the raw bytes.

- [ ] `status` reads `connected`; the EDID is 128 or 256 bytes.
- [ ] Recorded from the decode: manufacturer, name, the preferred timing (resolution, refresh, pixel clock), every listed mode including any 50 Hz mode, **whether there is a CTA-861 extension with an HDMI vendor-specific block**, deep-colour flags, the audio block's sample rates, and the range limits.
- [ ] The mode in use (`wlr-randr`, `current`) is the EDID's preferred mode, and its pixel clock is at most 153 MHz. A preferred mode over 153 MHz is a finding.

Expected: an HDMI EDID with a CTA-861 extension (the Taurus has an HDMI input and takes audio), with 1920 × 1080 at 60 Hz preferred or listed. The default preset timings and whether 50 Hz is accepted are not documented: HARDWARE-DEPENDENT/UNVERIFIED.

**Evidence:** `taurus-preset.edid`, the decode, the outputs.

### TB-04 Colour format, bit depth and RGB range into an HDMI sink

**Goal:** what the Pi sends into an HDMI sink, which the MCTRL300 (a DVI sink) never showed. This is bench gap 5 and the "RGB range on HDMI-input senders" item of the design note's section 5.

**Expected, from the kernel's code** (the MCTRL300 plan, MC-04, gives the sources): an EDID with an HDMI vendor-specific block makes an HDMI sink. At a CEA mode such as 1920 × 1080 at 60 Hz, "Broadcast RGB" Automatic gives **limited range** (16 to 235) and an AVI infoframe that says so; at a non-CEA mode (a custom EDID size, 1920 × 1200) it goes out full range. Deep colour in the EDID may raise `output_bpc` above 8.

1. Run MC-04 steps 1 to 3 of the MCTRL300 plan: `drm-state.txt`, the registers (`hdmi0_regs`: HDMI or DVI mode, packets enabled), the ALSA cards.
2. Push `TB levels 1920` (canvas 1920 × 1080, no rectangle) and look at the monitor on HDMI OUT, with a photo. Note whether the near-black bands 4, 8, 16 are distinguishable from 0 and whether 235 to 255 look the same.

- [ ] Recorded: `output_format`, `output_bpc`, `is_limited_range`, `broadcast_rgb`, HDMI or DVI mode in `HDMI_SCHEDULER_CONTROL`, which packets `HDMI_RAM_PACKET_CONFIG` enables.
- [ ] `is_limited_range` y: recorded as a **finding to judge in TB-B3**, not yet a defect. A sink that honours the AVI infoframe expands it back to full; one that ignores it shows grey blacks. Whether the Taurus handles HDMI input as RGB or YCbCr, full or limited, is not documented (HARDWARE-DEPENDENT/UNVERIFIED). The monitor on HDMI OUT is no judge of this: if the loop passes the signal through with its infoframe, the monitor expands it correctly whatever the Taurus does.
- [ ] `output_bpc` above 8: a finding (Major) unless the decode shows the Taurus advertises deep colour.
- [ ] Only if limited range is found, and only as a hand change on the test device: force full range with `modetest` as in MC-04's third bullet, repeat step 1 and keep both results for TB-B3.

**Evidence:** `drm-state.txt`, `hdmi0_regs.txt`, the photo.

### TB-05 Custom EDID at the wall size

**Goal:** decision B's preferred route: the box's input set to the wall size, so the Pi picks it as its mode by itself. This is the Taurus's answer to MC-10a, which the MCTRL300 could not run.

For each size below: in ViPlex, Monitor & Control, Current Source, Input Source EDID Configuration, set a **custom EDID** at that size, 60 Hz; apply. Then on the Pi:

1. `cat $C/modes | head -3`. If unchanged after 30 s: `echo detect | sudo tee $C/status`, read again; then `sudo systemctl restart tinnox-compositor`; then pull and replug the cable. Note which step made the Pi see it (the MCTRL300 plan, MC-10a step 3, explains why).
2. `cat $C/edid > /tmp/taurus-<W>x<H>.edid`, fetch and decode; `$K wlr-randr`.

| Case | Size | Expected |
|---|---|---|
| a | 1376 × 774 | Accepted on any firmware |
| b | 768 × 576 | Accepted on V5.1.0 or later; refused by ViPlex, or clamped, on earlier firmware |
| c | 768 × 448 | Below 512 on any firmware: refused or clamped. Record what ViPlex says |
| d | A wide size of the real package, if known (for example 3840 × 320), at 60 Hz | Accepted if the pixel clock in the decode is at most 153 MHz and the area at most 1.3 Mpx |

- [ ] Per case: did ViPlex accept the size (its message, word for word); did the EDID change; what made the Pi see it (by itself, `detect`, a compositor restart, a replug); the new preferred timing and its pixel clock; did labwc switch to it by itself; did the player redraw with no restart; the Taurus's lights throughout.
- [ ] Recorded: whether the Taurus pulses the hotplug line when its EDID changes. If it never does, an installer's EDID change reaches the Pi only after a replug or a browser restart (at most until 03:30): a line for the install runbook (`docs/led-install-runbook.md`).
- [ ] At the end, set the EDID back to the preset found in TB-00 and check `wlr-randr` is back to TB-03's mode.

**Evidence:** every EDID, the decodes, `wlr-randr` outputs, ViPlex screenshots.

### TB-06 The player pixel-exact at the custom mode

**Goal:** with canvas = EDID size = mode, the player draws at scale 1 (the MCTRL300 plan's MC-06), and a wall smaller than any accepted EDID sits in a content rectangle (MC-07).

| Case | EDID (TB-05) | Canvas, rectangle | Playlist | Compare |
|---|---|---|---|---|
| a | 1376 × 774 | 1376 × 774, none | `TB grid 1376` | `compare.mts TB-06a.png grid-1376x774.png 0 0` |
| b | 768 × 576, if accepted | 768 × 576, none | `TB grid 768x576` | `compare.mts TB-06b.png grid-768x576.png 0 0` |
| c | 1376 × 774 | 1376 × 774, rectangle 0, 0, 768, 448 | `TB grid 768` | `compare.mts TB-06c.png grid-768x448.png 0 0` |
| d | 1376 × 774 | 1376 × 774, none | `TB levels 1376` | `compare.mts TB-06d.png levels-1376x774.png 0 0` |

Before cases a, c and d, set the custom EDID 1376 × 774 in ViPlex as in TB-05 a and confirm `wlr-randr` shows that mode; before case b, set 768 × 576 the same way. Restore the preset found in TB-00 at the end.

Each `compare.mts` runs as `npx --prefix "$REPO" tsx compare.mts ...` in `~/tinnox-tb`.

- [ ] Each case: Pass or Marginal by section 0's levels, with the counts.
- [ ] Recorded: what the monitor on HDMI OUT shows at that mode (some monitors refuse odd modes; that is the monitor, not a finding).

**Evidence:** the screenshots and compare outputs.

### TB-07 HDMI OUT, the loop

**Goal:** what the monitor on HDMI OUT is a witness of.

1. Sync mode, the Pi on HDMI IN at TB-03's mode, `TB grid 1920` playing (canvas 1920 × 1080), **no receiving card connected**. Photo the monitor; note the mode the monitor reports in its own menu.
2. Change the custom EDID to 1376 × 774 (TB-05 a) with `TB grid 1376` playing; repeat.
3. Unplug the monitor from HDMI OUT; on the Pi, `md5sum $C/edid`, then plug the monitor back and read it again. Then swap in a monitor with a different preferred mode, or the same monitor set to another mode, and read it a third time.
4. Switch the unit to async mode for one minute; photo the monitor; switch back to sync with HDMI Preferred.

- [ ] Recorded: is HDMI OUT live with no receiving card; does the monitor show the whole Pi picture at the Pi's mode (a pass-through) or something the Taurus made (another mode, a scaled or cropped picture, an overlay); what it shows in async mode.
- [ ] The three EDID checksums are the same: the monitor's EDID does not reach the Pi. If they differ, it is a finding (Major): a monitor plugged on HDMI OUT on site would change the Pi's mode.

**Evidence:** the photos, the checksums, the monitor's mode readings.

### TB-08 Scale and Output Position (settings only on stage A)

**Goal:** record what ViPlex offers and refuses, so stage B and the install runbook know which settings exist. What the LEDs show is TB-B2.

1. In ViPlex, find the Scale switch and the Output Position (start position of the image; OFFICIALLY DOCUMENTED only as that phrase, ViPlex Express Async Mode user manual V3.0.4). Record the pages, the fields, their ranges, and whether either needs a screen configuration (receiving cards) first.
2. With a screen configuration in place (stage B, or a configuration ViPlex accepts with no card, if it does): with Scale on, try a screen size that breaks the 1.3 Mpx rule at a 1920-wide input (for example 1920 × 720) and one that keeps it (1920 × 672). With a 1376 × 774 input and a 768 × 448 screen (scaling down), then a 768 × 576 input (accepted on V5.1.0 or later, TB-05 b; 800 × 600 on older firmware) and a 1376 × 774 screen (scaling up). 768 × 448 is not an accepted input on any firmware, so it is used only as a screen size.
3. With Scale off, set Output Position to 64, 32.

- [ ] Recorded: each setting's page and range; what ViPlex says for each size in step 2 (scaling up is expected to be refused before V5.1.0); whether HDMI OUT changes with any of them (it tells TB-07's pass-through question).

**Evidence:** ViPlex screenshots.

### TB-09 Signal loss, hotplug and power order

**Goal:** the player and the Taurus recover with no one touching them, and the Taurus does not fall back to its own content. As the MCTRL300 plan's MC-11, with the Taurus in place of the box: canvas at TB-03's mode with rectangle 0, 0, 768, 448, `TB grid 768` playing; for each case note the time, then collect the journal, `status`, `dpms`, `wlr-randr` and a screenshot as MC-11 does, and compare as TB-06 c.

| Case | Do | Watch |
|---|---|---|
| a | Switch the Taurus off for **10 minutes**, then on | Does `status` change; the lights after power-on; HDMI Preferred still in force (the monitor on HDMI OUT shows the Pi, not Taurus content) |
| b | Pull the HDMI cable at the Taurus for **10 minutes**, then plug it in | What the monitor on HDMI OUT shows meanwhile (black, last frame, Taurus content); does Chromium survive and keep reporting |
| c | Taurus off; reboot the Pi; 3 minutes later switch the Taurus on | Does the output come up at the right mode with the kiosk on it |
| d | Pi and Taurus on one power strip; off for 10 s and on, three times | Which mode the Pi picks each time; whether the EDID was read. The Taurus's Android start-up is slower than the Pi's boot: note which comes up first |
| e | Set the custom EDID 1376 × 774 as in TB-05 a and confirm `wlr-randr` shows it; then repeat case d once | Whether the custom EDID survives the Taurus's power cycle and the Pi comes back at 1376 × 774 |

Why 10 minutes in a and b: see MC-11 (the browser watchdog after 60 s with no alive report; three browser restarts in 10 minutes restart the device).

- [ ] Each case: Pass, Marginal or Fail by section 0's recovery levels; seconds from the event to the pattern; any watchdog restart in the journal; and whether the Taurus showed its own content at any point (a Fail of that case).
- [ ] A case that leaves the Pi on a wrong mode or none: a finding. The `video=` hand change of MC-11 is **not** used here (DEC-46 D drops `video=`); record it and stop that case.

**Evidence:** journal per case, screenshots, times, photos of the monitor.

### TB-10 Audio, 48 kHz

**Goal:** what audio the Taurus advertises, and whether the 48 kHz rule matters for the player.

The player plays video muted (`apps/player-web/src/ui/presenter.ts:283`) and the image ships no sound server, so the product sends no audio today. This check records what a later audio feature would meet.

1. From TB-03's decode: the CTA-861 audio block's formats and sample rates. On the Pi: `cat /proc/asound/cards` and `for f in /proc/asound/card*/eld#*; do echo $f; cat $f; done` (the ELD the kernel built from the Taurus's EDID: `sad_count` and each `sad*_rates`).
2. Only if `speaker-test` is on the image (`command -v speaker-test`; it is not expected to be, and installing it is a download and a hand change): `speaker-test -D hdmi:CARD=vc4hdmi0,DEV=0 -c 2 -r 48000 -t sine -l 1` with headphones on the Taurus's 3.5 mm output, then once at 44100.

- [ ] Recorded: the rates the Taurus advertises (expected to include 48 kHz). If 48 kHz is the only rate it advertises, ALSA will refuse other rates rather than resample; if it advertises others too, a later audio feature must force 48 kHz.
- [ ] If step 2 ran: whether 48 kHz plays on the 3.5 mm output in sync mode, and what 44.1 kHz does.

**Evidence:** the ELD and card list; a note of what was heard.

### TB-11 Soak

As the MCTRL300 plan's MC-13, for **4 hours** at TB-05 a's custom mode (first set the custom EDID 1376 × 774 as in TB-05 a and confirm `wlr-randr`; canvas 1376 × 774, rectangle 0, 0, 768, 448, `TB soak`), with the Taurus's lights and the monitor on HDMI OUT checked at the start and end. Extend to 8 hours only if TB-09 showed a problem.

- [ ] As MC-13, plus: the Taurus never showed its own content, and its custom EDID is still in force at the end.

### TB-12 TB50 smoke test (only with choice 0.2 1 (a))

**Goal:** the TB50 behaves as the TB40 (same specification), and a TB40 configuration moves to it.

1. TB-00 on the TB50. On V5.1.0 or later on both: import the TB40's exported configuration.
2. TB-02 steps 1 to 3, TB-03, TB-05 a and TB-09 d on the TB50.

- [ ] The same results as the TB40, or each difference recorded.

### TB-B1 [B] The Taurus forwards video

Connect LED OUT 1 to the receiving card and power the card (no module yet). Load the card's configuration with NovaLCT V5.9.2 or later.

- [ ] With the Pi's signal: the card's green LED flashes once a second (video present); three times every 0.5 s means Ethernet but no video.
- [ ] Recorded: the card's LED with the HDMI cable pulled for 30 s, and whether the Taurus switched to its own content.

First, if the module is new to the bench: a NovaLCT test pattern on the module with the Pi disconnected (Screen Control), to prove the card, module and cabling alone (OFFICIALLY DOCUMENTED: NovaLCT for multimedia players user manual V5.4.4).

### TB-B2 [B] Crop, scale and Output Position on LEDs

Configure a screen of the module's size (for example 64 × 32).

1. **Scale off, Output Position 0, 0.** Canvas at the input mode with rectangle 0, 0, module width, module height and the grid at the module's size. Then Output Position 64, 32 with the CMS rectangle at 64, 32 too.
2. **Scale off, no rectangle**, `grid-1920x1080.png` at 1920 × 1080: which part reaches the module (expected the top-left, from the start position).
3. **Scale on**, the input at the smallest custom EDID the unit accepts that holds the module (for example 768 × 576 on V5.1.0 or later; the EDID minimum is 512 a side, so a module of 64 × 32 cannot be matched exactly), canvas equal to it and the screen at the module's size; then the input at 1376 × 774 with the full grid.

- [ ] Step 1: the white border lit on all four edges, no row or column missing or doubled, corners red, green, yellow, blue clockwise from top-left (red top-left, green top-right, yellow bottom-right, blue bottom-left). PRV-05 on hardware, H2.
- [ ] Step 2: recorded; this answers "where the crop starts with Scale off", still unknown in `controller-specs.md`.
- [ ] Step 3: at equal sizes, the same as step 1 (scale 1, no blur); at 1376 × 774, the whole grid shrunk onto the module. A scaling Taurus needs no 1:1 placement (design note, section 5).

### TB-B3 [B] Black level and colour on LEDs

As the MCTRL300 plan's MC-B3, with `levels` at the module's size, at a CEA mode (1920 × 1080, the content rectangle at the module's size) and at a custom mode (TB-05 a), and with and without TB-04's hand change if it was made.

- [ ] Recorded: which near-black and near-white bands are distinguishable, per mode. Grey blacks at the CEA mode and not at the custom mode mean the Taurus ignores the limited-range infoframe: a finding for CMS-89's image hook (set full range at session start; the design note's gap 5). If both look right, the Taurus honours it and no image change is needed for this unit.

### TB-B4 [B] Signal loss on LEDs

Pull the HDMI cable for 30 s, then replug; then reboot the Pi.

- [ ] Recorded: what the module shows with no signal (black, last frame, the Taurus's own content or a "no signal" picture) and during the Pi's boot; it returns to the pattern with no touch. H9. A black LED screen in sync mode is NovaStar's "HDMI signal is not available" state (OFFICIALLY DOCUMENTED: Taurus Common Problems and Remedies V1.3.2).

## 6. Results

**Versions** (sections 2.4 and TB-00):

| Item | Value |
|---|---|
| Image build (variant, commit or build date) | |
| Pi host name and the HDMI port used | |
| OS, kernel, labwc, Chromium | |
| Firmware and bootloader (`vcgencmd`) | |
| Player release (portal, screen Overview tab) | |
| Taurus model, serial number | |
| Taurus firmware as found; after any update | |
| ViPlex Express version; NovaLCT version (stage B) | |
| Cable used | |
| EDID as found: preferred mode, pixel clock, CTA-861 extension (TB-03) | |
| Stage B: receiving card model and firmware, module, configuration file | |

**Checks:**

| Check | Result | Notes |
|---|---|---|
| Set-up, sections 2 and 3, TB-00 | | |
| TB-01 Reference on the monitor | | |
| TB-02 Sync mode, HDMI Preferred | | |
| TB-03 Preset EDID and mode | | |
| TB-04 Format, depth, range | | |
| TB-05 a b c d Custom EDID | | |
| TB-06 a b c d Pixel-exact at the custom mode | | |
| TB-07 HDMI OUT | | |
| TB-08 Scale and Output Position settings | | |
| TB-09 a b c d e Signal loss, hotplug, power | | |
| TB-10 Audio | | |
| TB-11 Soak | | |
| TB-12 TB50 smoke test | | |
| TB-B1 [B] Forwards video | | |
| TB-B2 [B] Crop, scale, Output Position | | |
| TB-B3 [B] Black level and colour | | |
| TB-B4 [B] Signal loss on LEDs | | |

**The Taurus's EDIDs** (TB-03 and TB-05, `xxd -g1`), kept for later rounds: ___.

**Issues found:** one line each: check reference, what happened, severity (Blocker, Major, Minor or Cosmetic, as defined at the top of `docs/manual-test-plan.md`).

**Hand changes made to the test device:** one line each, and whether it was undone.

**Corrections to this plan found on the bench:** made in place above, and listed here.

**Sign-off:** tester, date, and who reviewed the results. Evidence kept at: ___.

## 7. What the results change

| Result | Changes |
|---|---|
| TB-05: a custom EDID at the wall size reaches the Pi and labwc adopts it, with or without a replug | Decision B's default holds for the Taurus: canvas = wall size, set the box's input to it. The install runbook (`docs/led-install-runbook.md`) gets the ViPlex steps and, if needed, "replug the HDMI cable or restart the player after changing the EDID". CMS-89's image hook is then a fallback for this unit, not its main route |
| TB-05: the EDID changes but the Pi never sees it without a replug | A runbook step; and an input to CMS-89 (re-probe at browser start) |
| TB-05 b refused on the unit's firmware | Installers need V5.1.0 or later for walls between 512 and 800 a side; the runbook says so, or the wall sits in a content rectangle |
| TB-04 limited range and TB-B3 grey blacks | Full range at session start in the next image batch (CMS-89, design note gap 5) |
| TB-02 or TB-09: the Taurus shows its own content | A runbook step to clear its schedule and set HDMI Preferred, and a check in the install's four-corner test; if it still happens, a Major finding against using Taurus units for CMS-driven walls |
| TB-07: the monitor's EDID reaches the Pi | Runbook: nothing on HDMI OUT on site |
| TB-B2: Scale on gives a clean full picture at the wall size | A scaling Taurus needs no 1:1 placement for that set-up (design note, section 5); CMS-87's rule stays for cropping boxes |
| TB-10: the Taurus advertises only 48 kHz | Recorded for any later audio feature |

## 8. Not covered by this round

- The picture on LEDs, unless stage B runs.
- The HDMI cable's signal itself; the kernel's state stands in.
- The Taurus's async mode as a player, VNNOX cloud control, and any LAN control of the unit (decision F).
- The TB60, other Taurus models and the Huidu units (`controller-specs.md` section 2 gives their order).
- The field build, the Compute Module 5 and the production enclosure.

## 9. Sources

All OFFICIALLY DOCUMENTED unless marked; read as listed in `docs/research/led-walls-2026-12-10/tb50-with-pi5.md` and `docs/research/led-walls-2026-12-10/controller-specs.md`.

- TB50 specification V1.2.5: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/TB50%20Multimedia%20Player%20Specifications-V1.2.5.pdf
- TB50 specification V1.2.2: https://oss.novastar.tech/uploads/2025/10/TB50-Multimedia-Player-Specifications-V1.2.2-1.pdf
- TB40 specification V1.2.5: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/TB40%20Multimedia%20Player%20Specifications-V1.2.5.pdf
- TB60 specification V1.2.4: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/TB60%20Multimedia%20Player%20Specifications-V1.2.4.pdf
- Taurus firmware V5.1.0 release notes: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/T30T50TB30TB40TB50TB60.txt
- HDMI Video Source Scaling Instructions V1.0.1: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/HDMI%20Video%20Source%20Scaling%20Instructions-V1.0.1.pdf
- ViPlex Express user manual V4.1.1: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/ViPlex%20Express%20User%20Manual-V4.1.1.pdf
- ViPlex Express Async Mode user manual V3.0.4: https://oss.novastar.tech/uploads/2025/04/ViPlex-Express-Async-Mode-User-Manual-V3.0.4.pdf
- ViPlex Handy user manual V5.1.0: https://oss.novastar.tech/uploads/2024/06/ViPlex-Handy-User-Manual-V5.1.0.pdf
- Taurus Series Application Solution V1.3.2: https://rgb.center/upload/iblock/83c/Taurus%20Series%20Multimedia%20Players%20Application%20Solution-V1.3.2.pdf
- Taurus Series Common Problems and Remedies V1.3.2: https://rgb.center/upload/iblock/2f0/Taurus%20Series%20Multimedia%20Players%20Common%20Problems%20r%20Remedies-V1.3.2.pdf
- Taurus Synchronous Playback Implementation Instructions V1.6.7: https://oss.novastar.tech/uploads/2022/09/Taurus-Series-Multimedia-Players-Synchronous-Playback-Implementation-Instructions-V1.6.7.pdf
- NovaLCT for multimedia players user manual V5.4.4: https://cdn.shopify.com/s/files/1/0282/1616/4457/files/NovaLCT-LED-Configuration-Tool-for-Multimedia-Player-User-Manual-V5.4.4.pdf
- A5s Plus receiving card specification V1.1.1: https://cdn.shopify.com/s/files/1/0797/1156/8172/files/A5s_Plus_Receiving_Card_Specifications-V1.1.1.pdf
- TB50 product page: https://www.novastar.tech/product/detail.html?catid=4&id=46
- THIRD PARTY: a NovaStar distributor on HDMI OUT as a local preview: https://www.ledincloud.com/?p=8103
