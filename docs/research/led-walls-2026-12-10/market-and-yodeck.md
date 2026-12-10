# LED walls and custom resolutions: how commercial signage CMSs do it, and what it means for TINNOX

Research date: 10 Dec 2026. READ means I read the vendor page. SNIPPET means I saw only search-result text. [J] marks judgement, and [U] marks something unverified pending runtime.

**Completeness check on Yodeck.** The three key Yodeck questions are answered from pages read in full: does it support LED, how is the custom size set, and who sets the HDMI mode. I ran one more search today on how Yodeck does overscan or custom modes on a Pi 5. Yodeck has no Pi 5 page on either. The custom-mode article is scoped to "RPi 3B+ and earlier" and its link is now dead (https://yodeck.zohodesk.eu/portal/en/kb/articles/define-an-advanced-custom-and-a-4k-resolution-rpi, SNIPPET). Forum reports say Pi 5 KMS ignores the overscan settings in config.txt (https://dietpi.com/forum/t/raspberry-pi-5-overscan-doesnt-work/20477, SNIPPET). Whether Yodeck's LED recipe works on a Pi 5 is still **UNKNOWN**.

## 1. How commercial CMSs normally do it

- **Standard HDMI mode, wall-sized region copied pixel for pixel.** The player sends an ordinary mode, usually 1920x1080. The LED sender takes a wall-sized region from a start X/Y, normally 0,0, with no scaling. The content is authored at the wall's pixel size and placed 1:1 in that region, with black elsewhere.
  - NovaLCT says the graphics card output "must be set to be greater than or equal to the screen resolution". Its "Coordinate" setting sets the start position (manual V5.3.01, READ).
  - Linsn: sender resolution equals the PC's resolution, plus a Start X/Y (LedSet V2.7.6, READ).
  - BrightSign: a standard resolution with a zone sized to the wall, which it says gives "better image quality" (https://docs.brightsign.biz/author/display-a-direct-view-led-presentation, READ).
  - Broadsign: a 1920x1080 Display Type with a 300x200 px frame, recommended as "easier to set up and maintain" (https://docs.broadsign.com/broadsign-control/latest/en/setup-led-screens-diff-aspect-ratios-du.html, READ).
  - Yodeck: the overscan recipe in section 2.
- **The CMS or player sets the content position with offset plus size.**
  - Fusion Signage: Width, Height, Offset Top and Offset Left, because "Most LED panels start at pixel 0,0" (https://support.fusionsignage.com.au/en/articles/12553495-led-and-custom-resolutions, READ).
  - Play Signage: "Adjust offset" and "Adjust bounds" (https://playsignage.com/support/led-screen/, READ).
  - Xibo: display profile, Location tab, Top/Left/Width/Height. This is in a community guide only (https://community.xibo.org.uk/t/using-xibo-with-led-boards/15856, READ).
  - OptiSigns: a pixel zone with Top and Left. Its own worked example places the zone at the **bottom-left** (https://www.optisigns.com/post/displaying-digital-signage-on-an-led-display, READ). So the region is not always at the top-left, and an x,y field is needed.
- **Second route: the player outputs a custom mode equal to the wall.**
  - BrightSign uses a modeline plugin, limited to 640-4096 x 288-2160 and a 25-594 MHz pixel clock (https://docs.brightsign.biz/technical/apply-a-custom-resolution, READ).
  - Fugo recommends this route on Windows, using GPU tools or CRU, and says it does not support sizes below 480 (https://help.fugo.ai/en/articles/12235961-how-to-configure-an-led-wall-with-a-windows-player, READ).
  - info-beamer converts an hdmi_cvt line into a KMS mode on Pi 4/5 (https://community.info-beamer.com/t/solved-i-cant-set-custom-resolutions/1302, READ).
  - Alternatively the sender sets a custom resolution in its EDID; the MCTRL660 "Set Input Resolution" works this way (MCTRL660 manual V1.4.3, READ).
  - Letting the controller scale the picture is a fallback: "Scaling is a fallback, not a best practice" (https://knowledgebase.nowsignage.com/content-management-guide-for-led-screens, READ).
- **Mode control and mismatch alarms.**
  - Broadsign's "Enforce resolution on player" opens a "resolution mismatch incident" when it fails. Broadsign says its Ubuntu players do not support this feature (https://docs.broadsign.com/broadsign-control/latest/en/display-types.html, READ).
  - BrightSign's "Force Resolution" overrides what the display reports (https://docs.brightsign.biz/author/presentation-settings, READ).
  - Yodeck tells users to force the mode for LED (section 2).
- **One screen model.** No general-purpose CMS read has an LED device type. Only Samsung MagicINFO has one, and only for Samsung's own S-Box and cabinets (https://docs.samsungvx.com:443/docs/x/1hyUAw, READ, page version from 2021).
- **LED-controller integration is rare.** None of the mainstream CMSs read documents NovaStar, Colorlight, Huidu or Linsn brightness, power or status control. Broadsign has generic RS-232/TCP device control with auto-brightness and temperature incidents (https://docs.broadsign.com/broadsign-control/latest/en/device-control-configuration.html, READ). CityScreen claims NovaStar MCTRL brightness scheduling (https://docs.cityscreen.cloud/en/Screens/Brightness_&_animation, SNIPPET, page returned 404).

## 2. Yodeck specifically

**LED support: yes, documented as a help recipe rather than a product feature, and for Raspberry Pi based players only.** The article "Support for LED board screens and billboards" was updated 5 Nov 2026 (https://yodeck.com/docs/x/IoACAg, READ). It says "LED displays use only the top-left corner of the input". The player maximum is 3840x2160. The article names no controller brand, only "LED board controller or LED sender card".
- **Android:** the HDMI mode cannot be set from Yodeck: "Resolution and refresh rate can't be changed from Yodeck yet" (https://www.yodeck.com/docs/user-manual/android-limitations/, READ).
- **Pi 5:** the image is in Beta and the Pi 4 is still the default player (https://www.yodeck.com/docs/user-manual/software-support-for-raspberry-pi-5-2, READ). The Pi 5 limitations page says nothing about overscan or resolution (https://www.yodeck.com/docs/user-manual/raspberry-pi-5-limitations/, READ).

**Who sets the HDMI mode:** the Yodeck CMS, per screen, in Screens > edit > Sound/Display > Resolution.
- "Auto" detects the best mode at each boot. Modes the TV supports show a green tick; unsupported ones show a red warning (https://www.yodeck.com/docs/user-manual/sound-display-introduction/, READ, 29 Oct 2026).
- If detection fails, the player falls back to 640x480 or 1024x768 (https://www.yodeck.com/docs/user-manual/changing-the-screen-resolution-on-a-yodeck-player/, READ).
- A forced mode is kept "regardless if you have attached a screen or not" (https://www.yodeck.com/docs/user-manual/why-is-my-player-running-in-vga-resolution-640x480-or-1024x768/, READ).
- The only escape hatch is "Allow Raspberry config.txt Override" (same page, READ). Raspberry Pi says those legacy options "don't work with Raspberry Pi OS Bookworm and later" (https://www.raspberrypi.com/documentation/computers/legacy_config_txt.html, READ).

**Where the canvas lives:** on the **layout**, not the screen.
- Ratio presets are 16:9, 9:16, 1:1 and 32:9.
- "Add Custom Ratio" takes a free width and height in px, up to 4096 by default, and can be saved account-wide in Account Settings > Custom Ratios (https://www.yodeck.com/docs/user-manual/screen-sizes-aspect-ratios-layout-editor/, READ, 3 Dec 2026).

**Rotation:** per screen, in the Basic tab: Normal, Rotated Clockwise, Rotated Counterclockwise. Whether the app or the OS does the rotation is UNKNOWN (https://www.yodeck.com/docs/user-manual/does-your-player-support-portrait-mode/, READ).

**Controller integration:** none found. Screen off is done by switching HDMI off or by CEC (https://www.yodeck.com/docs/user-manual/what-tvs-or-monitors-does-yodeck-support/, READ).

**Video walls:** a separate feature for TV walls: one player per screen, per-video crop percentages and Sync Playback (https://yodeck.com/docs/how-to-articles/create-a-video-wall, READ).

**Worked example: a 768x448 wall whose sender takes 1920x1080 on Yodeck.** The steps follow the LED article (READ). The numbers are my own arithmetic.
1. In Screens > edit > Sound/Display > Resolution, choose 1920x1080, not Auto. Yodeck says "best to set it to forced to ensure it doesn't change".
2. In the Layout Editor, go to Custom > Add Custom Ratio and enter 768 x 448. You can also do this in Account Settings > Custom Ratios. Build the layout in that ratio and assign it to the screen.
3. Under Sound/Display, turn Overscan ON. Set Right = 1920 − 768 = 1152 and Bottom = 1080 − 448 = 632. Top and Left = 0 appear only in the article's screenshots. Save, and the player reboots. If nothing shows within about 5 minutes, contact support.
4. Outside Yodeck: in NovaLCT or HDSet, set the sender's capture region to 0,0 with size 768x448.
5. Brightness and power stay in the controller's own tools.

What Yodeck does not document:
- Whether overscan crops the picture or scales it into the remaining area; the page never says 1:1 [U].
- Whether non-zero Top/Left values work as an x,y offset.
- Whether any of this works on a Pi 5.

## 3. Comparison

| Product | Custom canvas | Scope | HDMI mode owner | Pixel-exact / offset | LED vs kiosk split | Controller integration |
|---|---|---|---|---|---|---|
| Yodeck | Custom Ratio, free W x H up to 4096 | Per layout; saved ratios account-wide | CMS per screen (Auto or forced; Pi only) | Overscan R/B crop to top-left; 1:1 implied, not stated | None | None |
| info-beamer | Package "virtual resolution", 1920x1080 by default | Per setup | Device config pushed from the CMS; hdmi_cvt converted to KMS; 6-min revert | x1/y1/x2/y2 for walls that crop the top-left | None | None |
| Xibo | Named Resolutions W x H | Account list, chosen per layout | OS | Profile Location Top/Left/W/H (community docs only) | None (separate profile advised) | None |
| Screenly | Framebuffer W/H (Pi) | Per screen | OS; dashboard availability contradicted by its own docs | No offset; "Original size" fit on Anywhere only | None | None |
| OptiSigns | Split Screen pixel zone | Per asset | OS; typed custom mode on Pro player | Zone Top/Left/W/H; Scale "None" is 1:1 | None | None |
| ScreenCloud | Channel Custom Size | Per channel | CMS via remote device management, ScreenCloud OS only; otherwise OS | Fit/Fill zones; no offset | None | CEC only |
| Fusion Signage | Custom W/H plus offset top/left | Per player (on device) | OS | Yes, x,y offset | None | Not covered |
| Play Signage | Playlist at exact LED px | Per playlist | OS | Offset plus bounds, real px | None | Not covered |
| Fugo | Design Studio canvas | Per design | Windows GPU or CRU, or controller | Pixel-to-pixel option; no CMS offset field | None | None |
| BrightSign | Zone px; modeline | Per presentation | Presentation; Force Resolution; custom modeline | Zone sized to wall (position not stated) | None | None |
| Broadsign | Display Type W x H, pixel frames | Shared resource per display | CMS "Enforce resolution" with mismatch incident; not on Ubuntu | Pixel frame (top-left inferred) | None | Generic RS-232/TCP, auto-brightness |
| Signagelive | Layout Designer canvas | Per layout | OS; legacy PC WindowSize registry key | Top-left at W x H, no x,y | None | None |
| Navori | Template W x H | Per template | Technical Profile: Full HD or 4K presets | ENGINE_POS x/y/w/h (Stix 3800 only) | None | Display on/off only |
| Samsung MagicINFO | Unknown | – | S-Box is the controller | Unknown | **Yes**, own hardware only | Native, own cabinets only |
| NovaStar ViPlex/VNNOX | Program W x H = LED | Per program | Controller/player | Output Position | LED-only product | Native |
| **TINNOX (audit)** | Free W x H 16-16384 plus presets; content rectangle x,y,w,h; layouts in basis points | **Per screen** | **EDID preferred mode only; `video=` banned; no report back** | Rectangle exists, but the player **always contain-scales and centres** the canvas | One Display entity, no type field | None yet (Huidu/NovaStar planned) |

Sources for the rows without URLs in the text above:
- info-beamer: https://info-beamer.com/raspberry-pi-digital-signage-hd-image-video-player-v2-41863.html (READ)
- Screenly: https://www.screenly.io/docs/screens/settings/display/ (READ) and https://www.screenly.io/docs/screenlyos/overview/multiple-displays/ (READ)
- OptiSigns: https://support.optisigns.com/hc/en-us/articles/360048914673-Edit-Screen-What-does-each-option-do (READ)
- ScreenCloud: https://help.screencloud.com/s/article/Custom-Resolutions-and-Image-Dimensions-Using-Channels-in-ScreenCloud (READ) and https://archelp.screencloud.com/en/articles/15128410-controlling-your-screens-with-remote-device-management-rdm (READ)
- Signagelive: https://support.signagelive.com/en/articles/138036-signagelive-for-legacy-pc-faqs (READ)
- Navori: https://support.navori.com/en/articles/754165-overriding-your-player-s-engine-position-technical-profile (READ)
- NovaStar: https://oss.novastar.tech/uploads/2023/01/ViPlex-Express-Async-Mode-User-Manual-V2.21.0.pdf (READ)

## 4. Where TINNOX aligns, lags and leads

**Aligns:**
- One Display model.
- Rotation 0/90/180/270 set in the CMS (Yodeck, Screenly, ScreenCloud and Broadsign all do the same).
- Contain as the default fit, like Broadsign and Xibo.
- The content rectangle is the same idea as the offset-plus-bounds pattern of Fusion, Play Signage and Xibo, and a superset of Yodeck's overscan.

**Lags:**
1. **The player always contain-scales and centres.** No LED recipe read does this; they all place content 1:1 and anchored. On a mode mismatch, our content is resampled and moved off the sender's capture origin [J].
2. **No control over the output mode.** Yodeck, BrightSign and Broadsign force or enforce it; we take whatever the EDID prefers. Sender EDIDs are often wrong: one sender reported 1024x768 (OptiSigns blog, READ).
3. **No report back.** We have no report of the actual output size and no mismatch alarm. Broadsign raises an incident; Yodeck shows supported modes.
4. **Text and terms.** We have no LED wording or guidance.

**Leads [J]:**
- A per-screen canvas up to 16384 px, against Yodeck's 4096 default.
- Layouts in basis points, so one layout serves any wall. Yodeck, Xibo and ScreenCloud tie the size to each layout.
- We already run a KMS/Wayland Pi 5 stack. Yodeck's LED recipe relies on the legacy firmware path and is undocumented on Pi 5.
- The planned Huidu/NovaStar adapters go beyond every mainstream CMS read.

## 5. Fable's direction, with my view

I agree with Fable's core:
- Keep one Display.
- Add a per-screen scaling policy, "fit" or "1:1 anchored", with LED defaulting to 1:1.
- Report the output size and warn on a mismatch.
- Use LED wording ("wall size", "HDMI signal", "position in signal") that derives the canvas and the content rectangle.
- Keep the `video=` ban and set modes at run time in the compositor instead. info-beamer takes the same stance: the OS owns the cmdline (https://info-beamer.com/doc/device-configuration, READ).
- For walls up to 1920x1080, default to 1080p60 plus a region at the sender's capture X/Y.
- For larger walls, let the sender own a custom EDID; the Pi then follows its preferred mode.
- Never blank an LED wall by switching HDMI off.

Fable was also right to correct "always top-left" and "behind all Pi competitors". Nobody documents a clean, CMS-set mode on Pi 5 under KMS/Wayland.

Where I differ [J]:
- **What "1:1 anchored" means.** It should mean the canvas origin sits at output pixel 0,0 and the content rectangle supplies the offset. It should not mean "top-left" as a separate concept. That keeps one geometry model.
- **Custom modes forced from the Pi (Fable's 4B).** Fable puts this after a spike; I would skip it until a customer's sender cannot hold a custom EDID. There is no confirmed Pi 5 success report for `wlr-randr --custom-mode`. Raspberry Pi's KMS white paper calls EDIDs built from scratch "not usually feasible" (https://pip-assets.raspberrypi.com/categories/1259-audio-camera-and-display/documents/RP-004341-WP-2-Troubleshooting%20KMS%20HDMI%20output.pdf, READ). The sender-EDID route covers 3840x480, and 640x1344 too if the sender allows it: MCTRL660 lists up to 548x3840.
- **Pinning the mode from the EDID list (Fable's 4A).** This is less urgent than Fable implies, because steps 1-2 make a mismatch visible and safe. Pin only modes from the sink's EDID list. Keep the info-beamer-style automatic revert on failure.
- **A browser-only first report is enough to start.** In kiosk mode, window size × devicePixelRatio approximates the output mode [U]. The supervisor's DRM report (active mode, EDID preferred mode) can follow.

Recommended order:
1. Report output size in the heartbeat, plus a portal mismatch warning. **Table stakes.**
2. Per-screen scaling policy: fit, or 1:1 anchored, with zone boxes snapped to integer pixels [U: `layout-boxes.ts` not checked]. **Table stakes.**
3. LED wording, presets and derived canvas/rectangle; system screens that respect the content region (pairing code, "not set up", splash) on a black background. **Table stakes** (the system screens are necessary for usability [J]).
4. A test pattern pushed from the portal: border, corner markers, grid, W x H. **Cheap differentiator.**
5. Pin the mode from the EDID list via wlr-randr on labwc, with automatic revert, and verify the result in the heartbeat. **Table stakes for LED.**
6. A simple warning when the wall is bigger than what the sender accepts: fits 1080p, or needs a custom or 4K input. **Mild differentiator.** A per-model sender database would be **skip**.
7. Huidu/NovaStar brightness, power and status adapters, with TINNOX as the sole owner of brightness schedules. **Differentiator.**
8. Media worker resizes and transcodes to the wall's exact pixels. **Differentiator**, later.
9. Account-level named sizes. **Nice to have**, later.
10. **Skip:** Pi-forced custom modes and generated `drm.edid_firmware` files (unless demand appears), a separate LED device type or section, cabinet modelling, multi-HDMI canvases, genlock.

Hardware risks to test [U]:
- labwc and Chromium surviving a nightly sender power-off and re-plug. A static `video=HDMI-A-1:D` may be needed.
- Forcing RGB full range against the pink tint some NovaStar inputs show over HDMI.
- Chromium on the Pi 5 at 4K signal sizes; the Pi 5 has no H.264 hardware decoder.
- Smoothness of rotated video under CSS rotation.

## 6. Kiosk vs LED in the UI: recommendation

Keep **one Display entity with a profile field** ("TV/kiosk" or "LED wall"). The profile changes only defaults and wording:
- scaling 1:1 instead of fit;
- the output mode is pinned;
- the wall size / signal / position form;
- capacity hints;
- later, a controller tab.

This matches Yodeck, Xibo (a dedicated display profile), BrightSign, Broadsign (Display Type plus enforce and mismatch incident), ScreenCloud and Fusion. A separate LED device type exists only in Samsung MagicINFO, and only because it drives Samsung's own cabinets.

Files referenced: none written.

Sources from the extra search this run:
- [Support for LED board screens and billboards](https://yodeck.com/docs/x/IoACAg)
- [Define an Advanced, Custom and a 4K Resolution for the RPi 3B+](https://yodeck.zohodesk.eu/portal/en/kb/articles/define-an-advanced-custom-and-a-4k-resolution-rpi)
- [Sound/Display Introduction](https://www.yodeck.com/docs/user-manual/sound-display-introduction/)
- [Raspberry Pi 5 overscan doesn't work (DietPi)](https://dietpi.com/forum/t/raspberry-pi-5-overscan-doesnt-work/20477)
- [RetroPie: Raspberry Pi 5 overscan](https://retropie.org.uk/forum/post/294244)