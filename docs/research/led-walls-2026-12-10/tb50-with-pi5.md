TB50 + Raspberry Pi 5 + PC monitor: answer for the product owner

Key: READ = NovaStar (or other) document fetched and read. SNIPPET = seen only in search results. [J] = my judgement, not from a document.

1) Will a TB50 work with a Pi 5?

Yes, with conditions.
- The TB50 must be in synchronous mode. The front SWITCH light is solid in that mode, and "In synchronous mode, the HDMI video source works." READ: https://oss.novastar.tech/uploads/2025/10/TB50-Multimedia-Player-Specifications-V1.2.2-1.pdf
- HDMI IN takes HDMI 1.3 up to 1920x1200@60. The pixel clock must be at most 153 MHz. Interlaced input is not accepted. The current sheet supports custom EDID from 512 to 4096 pixels in width and height. READ: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/TB50%20Multimedia%20Player%20Specifications-V1.2.5.pdf
- Have the Pi output 1920x1080@60 (148.5 MHz), or a custom mode under 153 MHz. Standard 1920x1200@60 is about 154 MHz, just over the limit. [J]
- The Pi most likely takes its mode from the EDID the TB50 presents. You set that EDID in ViPlex Express under Monitor & Control > Current Source > Input Source EDID Configuration ("Custom EDID is supported", and a frame rate can be set too). READ: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/ViPlex%20Express%20User%20Manual-V4.1.1.pdf
- Capacity: a TB50 drives at most 1,300,000 pixels (4096 max width or height). A full 1920x1080 picture is 2,073,600 pixels, so it cannot fill a full-HD wall one-to-one; that needs a TB60 (2,300,000 px). READ: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/TB60%20Multimedia%20Player%20Specifications-V1.2.4.pdf
- Scaling depends on firmware. Before V5.1.0 the TB50 only scales down; upscaling arrived in V5.1.0. With scaling on: input width (or screen width, if larger) x screen height must be at most 1.3M. With a 1920-wide input, that limits the wall to about 677 px high. READ: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/HDMI%20Video%20Source%20Scaling%20Instructions-V1.0.1.pdf
- Firmware V5.1.0 needs ViPlex Express V4.1.1 or later and NovaLCT V5.9.2 or later. READ: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/T30T50TB30TB40TB50TB60.txt
- [J] The simplest set-up is to have the Pi render at exactly the wall's resolution, using a custom EDID or a crop window, with scaling off.

2) What the PC monitor can and cannot show

- The monitor can only go on the TB50's HDMI OUT. The LED OUT ports are Gigabit RJ45 sockets that carry NovaStar's own protocol to receiving cards, so a monitor cannot stand in for the LED wall. READ: V1.2.5 sheet above.
- What NovaStar documents about HDMI OUT:
  - It says only "Support for HDMI loop".
  - It is used to chain players (Multi-Screen Mosaic): "The video source only needs to be input at the starting device." READ: ViPlex V4.1.1 above.
  - An older NovaStar application guide shows HDMI OUT of Taurus 1 cabled to HDMI IN of Taurus 2. READ: https://rgb.center/upload/iblock/83c/Taurus%20Series%20Multimedia%20Players%20Application%20Solution-V1.3.2.pdf
- In sync mode, the monitor will most likely show the Pi's whole Chromium picture as it arrives at HDMI IN. No NovaStar document says this about a monitor; it is unverified until tested on the bench. [J]
- A NovaStar distributor (not NovaStar itself) describes the loop as "useful for local preview on a monitor". READ: https://www.ledincloud.com/?p=8103
- In async mode, the monitor will most likely show the TB50's own Android player, not the Pi. [J]
- The monitor can show three things: that the Pi's signal reaches the TB50 and passes through it, which mode and resolution the Pi chose, and whether the picture comes back after the HDMI cable is unplugged.
- The monitor cannot show:
  - what the LED wall would display (the crop or Output Position offset, scaling, receiving-card mapping),
  - LED colour, brightness or gamma,
  - whether HDMI OUT works at all when no receiving cards are connected (UNKNOWN),
  - whether the loop is a raw pass-through or the TB50's processed image (UNKNOWN).
- The monitor's own EDID probably does not reach the Pi; the Pi sees the TB50's preset or custom EDID. [J] UNKNOWN in NovaStar documents.
- An alternative: the Pi 5's second micro-HDMI port can drive a monitor directly ("Dual 4Kp60 HDMI display output"). READ: https://www.raspberrypi.com/news/introducing-raspberry-pi-5/
  - The catch: labwc would extend the desktop across both screens rather than mirror it, and which screen Chromium fills is not fixed.
  - Our test image already ships grim (screenshots) and wlr-randr (lists and sets outputs), so the Pi's rendering can be checked over SSH without a second monitor. READ: infra/player-image/README.md:334 and infra/player-image/recipe/layer/tinnox-test-access.yaml in this repo.

3) Recommended bench set-up

Parts:
- the TB50, updated to firmware V5.1.0 or later;
- the Pi 5 running the test image;
- a micro-HDMI to HDMI cable;
- the PC monitor and an HDMI cable for HDMI OUT;
- a Windows laptop with ViPlex Express V4.1.1+ and NovaLCT V5.9.2+, plus an Ethernet cable to the TB50's control port (or use its Wi-Fi AP);
- one NovaStar receiving card, for example an A5s Plus (loads 512x384, 3.3-5.5 V DC). READ: https://cdn.shopify.com/s/files/1/0797/1156/8172/files/A5s_Plus_Receiving_Card_Specifications-V1.1.1.pdf
- one LED module of the production type, with its hub board, ribbon and power leads;
- a 5 V LED power supply (for example 5 V 40 A);
- a Cat5e/Cat6 cable from LED OUT to the card.
- Ask the module supplier for the receiving-card configuration file (.rcfg) for that module. Without it the module will not display correctly. [J]
- Indicative prices: receiving card about USD 11-28, 5 V PSU about USD 20-35 (SNIPPET: https://www.ebay.com/itm/204394803740). Module price: UNKNOWN.

Tests and what each one proves:
- a) Card and module alone: send a NovaLCT Screen Control test pattern. This proves the card, module and cabling work without the Pi. READ: https://cdn.shopify.com/s/files/1/0282/1616/4457/files/NovaLCT-LED-Configuration-Tool-for-Multimedia-Player-User-Manual-V5.4.4.pdf
- b) Signal lock: with SWITCH lit, check four signs:
  - the RUN LED flashes every 0.5 s (every 4 s means "no video source");
  - ViPlex Current Source shows "HDMI 1" and a resolution;
  - the A5s Plus green LED flashes once a second (video present) rather than three times every 0.5 s (no video);
  - the monitor shows the Pi.
  This proves the Pi to TB50 to card chain carries video. READ: V1.2.5 sheet and the A5s Plus sheet above. A black LED screen in sync mode = "HDMI signal is not available". READ: https://rgb.center/upload/iblock/2f0/Taurus%20Series%20Multimedia%20Players%20Common%20Problems%20r%20Remedies-V1.3.2.pdf
- c) EDID and the mode the Pi picks: on the Pi, read /sys/class/drm/card*-HDMI-A-*/modes and run wlr-randr. Then change the TB50's custom EDID in ViPlex and replug or restart the compositor. This proves the Pi follows the TB50's EDID and which refresh rates are accepted (50 Hz: UNKNOWN). [J]
- d) Custom input resolution: set the EDID to the wall size, for example 1280x720 or an odd size, and check that both the Pi and Chromium render exactly that. This proves we can avoid scaling. [J]
- e) Crop or scale mapping: show a test page with a coordinate grid and corner markers, then:
  - with Scale off, change Output Position and see which part of the picture the module shows;
  - with Scale on, check the result against the firmware's scaling rules.
  This proves how the Pi's pixels map to LEDs. Output Position is documented only as "start position of the image". READ: https://oss.novastar.tech/uploads/2025/04/ViPlex-Express-Async-Mode-User-Manual-V3.0.4.pdf
- f) Signal loss and hotplug: pull the HDMI cable, reboot the Pi, and restart labwc and Chromium. Watch what the wall shows (black, frozen frame, or a switch to the internal source if "HDMI preferred" is set) and whether it recovers without anyone touching the TB50. This proves unattended recovery; the behaviour is UNKNOWN until tested.
- g) Colour format: show full-range ramps and near-black steps (0-20). Check for crushed or lifted blacks, which would mean a limited/full range or RGB/YCbCr mismatch. Then try the Pi's KMS output settings. NovaStar documents do not cover this (UNKNOWN). [J]
- h) Audio: if audio goes over HDMI, force 48 kHz on the Pi. The TB50 says "ensure the audio sampling rate is set to 48 kHz". READ: V1.2.5 sheet.

What a set-up with only the monitor proves: tests b (partly), c, d and f (partly). It does not prove e or g, or anything about LED colour.

4) Caveats and unknowns

- UNKNOWN: what exactly HDMI OUT carries in sync mode, and whether the TB50 locks to HDMI IN and keeps HDMI OUT active with no receiving cards connected.
- UNKNOWN: the default preset EDID timings and whether 50 Hz is accepted. NovaStar documents list only @60Hz examples.
- UNKNOWN: whether HDMI input is handled as RGB or YCbCr, at full or limited range. NovaStar documents do not cover any Raspberry Pi or Linux source.
- Limits vary by sheet revision and firmware: the minimum custom EDID size (800x600 or 512), scaling down only or up as well, the RUN LED timing. Check the unit's own firmware version. READ: V1.2.5 sheet and the release notes above.
- "Synchronous playback" in ViPlex (NTP/GPS timed playback across several screens) is a different feature from HDMI sync mode. Do not use that toggle. READ: https://oss.novastar.tech/uploads/2022/09/Taurus-Series-Multimedia-Players-Synchronous-Playback-Implementation-Instructions-V1.6.7.pdf
- No "TB50-4G" model was found. 4G is an optional module for the TB50, and the product page is current (spec sheet V1.2.5, firmware V5.1.0.1301). READ: https://www.novastar.tech/product/detail.html?catid=4&id=46. Successor models: UNKNOWN.
- docs.vnnox.com could not be reached, so the ViPlex Handy V6.0.0 manual is unverified. ViPlex Handy V4.4.0 limited Video Control to T6/TB4/TB6/TB8, while V5.1.0 lists it for all Taurus players, so use current apps. READ: https://oss.novastar.tech/uploads/2024/06/ViPlex-Handy-User-Manual-V5.1.0.pdf
- [J] Bottom line: a TB50 with the Pi and a monitor is a cheap first check that the HDMI link and EDID work. Before trusting the production design, add one receiving card, one module and a PSU. Choose a TB60 instead if the real wall is over 1.3M pixels.