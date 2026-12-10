## LED sending units on hand: comparison and test order (2026-12-10)

[J] marks my own judgement; everything else comes from the vendor documents in the footnotes. The figures come from the verified findings: where the verifier corrected a figure, the corrected one is used.

### 1. Comparison

| Unit | Type | Video input | Max input | Custom EDID + tool | Load capacity | Built-in player | LAN control |
|---|---|---|---|---|---|---|---|
| NovaStar TB40 | Android 11 player with a sync mode (HDMI) and an async mode (internal content) [1] | 1x HDMI 1.3 (a real HDMI port, no adapter needed); HDCP 1.4/1.3 [1] | 1920x1200@60 is the stated figure; the real limit is a 153 MHz pixel clock, so wide custom modes such as 4096x560@60 also work [1][2] | Yes: 512–4096 x 512–4096 (the 512 minimum needs firmware V5.1.0+; spec V1.2.4 said 800x600). Set in ViPlex Express > Monitor & Control > Current Source > Input Source EDID Configuration [1][4][6] | 1.3 Mpx, 4096 x 4096; ultra-long screens up to 23,040 wide; 2x GbE outputs (some units drive both ports only on firmware V5.1.0+) [1][6] | Yes. HDMI shows only when "HDMI Preferred" is set [4] | Ethernet and Wi-Fi to ViPlex or VNNOX. No public LAN API for Taurus was found [1][30]; third-party tools exist, untested [31] |
| NovaStar TB50 | Same as TB40 [3] | Same [3] | Same [3] | Same [3] | Same [3] | Yes [3] | Same [3]. Only difference: built-in AC power supply with a switch, instead of TB40's 12 V external adapter [3] |
| NovaStar MCTRL300 | Pure sync sending box [7] | 1x single-link DVI, 8-bit RGB 4:4:4 only; separate audio input; no HDMI port [7][8] | 1920x1200@60; custom up to 3840x600 or 548x3840 [7] | None documented: "EDID" does not appear in the sheet or the NovaLCT manual. NovaLCT (Windows, over USB) sets the source resolution [7][9] | 650k px per port, about 1.3 Mpx in total, e.g. 2048x668 [7][8] | No [7] | None: USB-B and NovaLCT only [7][9] |
| Huidu T901 / T901B / T902B / T902x | Pure sync sender (card or box) [11][13][14] | DVI only, plus a 3.5 mm audio input [11][12][14] | Mode list ends at 1920x1200@60 (T902B); T901 examples include 1920x640@60; anything wider than 1920 needs a video processor in front [11][13] | UNKNOWN. HDSet (USB) sets resolution and 60/30 Hz mode [20] | T901: 1.3 Mpx, 3840 wide x 2048 high; T902B: 2.3–2.6 Mpx; T902x2: 5.2 Mpx [11][13][14] | No [11] | None. USB-B with HDSet; an add-on Y1 card gives relay power and a light sensor [20] |
| Huidu T08 / T16 | Pure sync sender, 1U rack [15][16] | HDMI 2.0 or DP 1.4 (one at a time); HDMI OUT [15][16] | 4096x2160@60; custom 8192x1080 or 1080x8192 [15] | "Customizable resolution" is listed; the tool is not named [15] | T16 8.84 Mpx; T08 5.2 Mpx [16] | No [15] | RS232, Wi-Fi, IR, USB-B; the command set is unpublished [15] |
| Huidu VP210 / VP210H / VP410H | Video processor with a built-in 2-port sender [17][19] | HDMI 1.3 (VP210) or 2x HDMI 1.4 (H models); also DVI, VGA, CVBS [17][18][19] | ≤1920x1080@60 [17][18] | Yes. Front-panel menu, or HDSet "EDID settings" (VP210H §5.9) [17][18] | VP210 1.3 Mpx, 3840 wide (VP210H: 2500 high); VP410 2.6 Mpx [18][19] | Only from a USB stick, if that source is selected [17] | None documented. USB-B with HDSet, a Wi-Fi app, RS232, IR [18] |
| Huidu A6 / A6L / A5L / A4L / H6 / H8 | Android dual-mode player (sync plus async) [21][22][24] | HDMI 1.4 IN (scales automatically); the A6L and H models also have HDMI LOOP, which takes any resolution and can splice [22][24] | UNKNOWN [22] | UNKNOWN | A6L 2.62 Mpx; A5L 1.3; A4L 0.66; H8 5.24; H6 3.93 [23][24] | Yes. Front buttons choose HDMI LOOP, HDMI IN or ASYNC [22] | LAN port and cloud through HDPlayer or LedArt; no public API [22][27] |
| Huidu C16H / C16L / C08L / D16 / A3L | Async HUB75 card (no video input) [25][26][23] | None [25][26] | n/a | n/a | D16: 65,536 px, 1024 wide [26] | Yes | No official API published [27]. A community-documented protocol (TCP 10001, "SDK 2.0") covers brightness, screen on/off and status [28]. D16 is also sold as an "SDK Version" [29]. The "key-gated HTTP API" is not confirmed |

**How the HDMI picture is placed on the LED wall**
- **TB40/TB50:** with Scale on, the picture is scaled to fit (enlarging needs firmware V5.1.0+). The screen width x height must fit the 1.3 Mpx limit, so with a 1920-wide input the wall can be at most 677 px high [5]. With Scale off, there is no documented setting for where the crop starts [4].
- **MCTRL300:** shows pixels 1:1, cropped from a start coordinate set in NovaLCT. There is no scaler [9].
- **VP210:** either full-screen scaling, or point-to-point with a horizontal and vertical offset [17].
- **A6:** scales automatically [21].

### 2. Recommended test order of the units on hand [J]

**0. Identify the Huidu unit first (5 minutes).** Its family decides where it goes in the order (section 3).

**1. MCTRL300.** It is the simplest unit: no Android layer, no async mode, no scaler, so nothing can replace the Pi's picture.
- **Proves:** Pi → sending box → receiving cards → modules works end to end; 1:1 crop from a start coordinate; what the wall shows when there is no signal (NovaLCT Prestore Screen: black, last frame or a stored picture) [9].
- **Also proves:** the "Pi forces the mode" path. The Pi sets the output size itself (kernel `video=` setting or the display configuration), because this box documents no custom EDID.
- **Needs:** a micro-HDMI-to-DVI-D cable, Pi output forced to RGB full range, a Windows laptop with NovaLCT on USB.
- **Limits:** no audio over DVI; about 1.3 Mpx, so a 1920x1080 desktop shows only a strip about 1920 x 670–712 [8].

**2. TB40.** This is the production-like NovaStar Taurus.
- **Proves what step 1 did not:**
  - The wall size comes through EDID, so the Pi picks the right mode itself.
  - Scale on/off behaviour.
  - Sync and async on one box, and that "HDMI Preferred" holds after reboots and schedule changes [4].
  - Whether audio reaches the 3.5 mm jack in sync mode (bench test).
  - Remote management over Ethernet.
- **Check first:**
  - Firmware version: V5.1.0+ is needed for enlarging, the 512 px EDID minimum and both output ports [6].
  - Avoid generic 1920x1200@60 reduced-blanking timing: at about 154 MHz it is over the 153 MHz limit (inference). Use 1080p60 (148.5 MHz) or the exact timing in the EDID.

**3. TB50.** Short smoke test only. Its video specs and firmware are identical to the TB40 [3].
- **Proves:** only the AC power model, and that a configuration exported from the TB40 imports cleanly (export/import needs V5.1.0) [6].

**4. Huidu unit.** Its slot depends on the family (section 3). Huidu is the main vendor, so any Huidu unit with a video input moves ahead of the TB50 and possibly the TB40.
- **Before testing:** check for and clear any engineering, trial or "debt collection" lock in HDSet. A seller-set lock can blank the screen [18][20].
- **Before testing:** if the picture looks green, the Pi is sending YCbCr: force RGB on the Pi or turn on "HDMI correction color cast" on VP-series units [18].

**No custom code per sending card for the picture itself [J].** The Pi sends standard HDMI or DVI. What differs per vendor is:
- one-time configuration: resolution or EDID, the pixel mapping, and choosing the sync or HDMI source;
- an optional LAN control adapter for brightness, power and status, written per vendor family.

### 3. Identifying the Huidu unit and where it slots in

Read the label for "HD-xxx". If there is no label, use the ports:

| Ports | Family | Slot [J] | Why |
|---|---|---|---|
| PCI gold-finger edge, DVI, 2x RJ45, USB-B | T901 card | 2, right after the MCTRL300 (or test the two side by side) | The same pure DVI-sync pattern as the MCTRL300, from the main vendor. Shows how far the mapping is the same across vendors |
| AC box, DVI, 2 or 4 RJ45, 3.5 mm audio | T901B / T902B | 2 | Same reason |
| 1U rack, HDMI + DP, 8 or 16 RJ45 | T08 / T16 | 2, ahead of the TB40 | Native HDMI 2.0, 1:1 mapping, custom wide modes; the most capable pure sender [15] |
| Front LCD and knob; rear HDMI/DVI/VGA/CVBS/USB-A; 2 LAN ports | VP210 / VP210H | 2, ahead of the TB40 | Native HDMI, a settable EDID, and 1:1 with an H/V offset: the clearest crop control of any unit here [17][18]. Set the source to HDMI so the USB player cannot take over |
| Wi-Fi antenna, HDMI IN + OUT (+ LOOP), 1 input RJ45 + 4–8 output RJ45, SIM slot | A6 / A6L / H6 / H8 | 3, right after the TB40 | Huidu's counterpart to the Taurus. Tests the same async-override risk, plus HDMI IN (scaled) vs HDMI LOOP (any resolution) [22] |
| HUB75 pin headers, no HDMI | C16x / C08L / D16 / A3L | Last, as a separate track | A Pi cannot drive it over HDMI. Useful only to prototype the LAN control adapter (TCP 10001) [28] |

### Sources (READ = document read; SNIPPET = search-result text only)

1. TB40 spec V1.2.5 — https://en-website001.oss-us-east-1.aliyuncs.com/Specification/TB40%20Multimedia%20Player%20Specifications-V1.2.5.pdf — READ
2. TB40 spec V1.2.1 — https://oss.novastar.tech/uploads/2024/11/TB40-Multimedia-Player-Specifications-V1.2.1.pdf — READ
3. TB50 spec V1.2.5 — https://en-website001.oss-us-east-1.aliyuncs.com/Specification/TB50%20Multimedia%20Player%20Specifications-V1.2.5.pdf — READ
4. ViPlex Express manual V4.0.1 — https://en-website001.oss-us-east-1.aliyuncs.com/Specification/ViPex%20Express%20User%20Manual-V4.0.1.pdf — READ
5. HDMI source scaling instructions V1.0.1 — https://en-website001.oss-us-east-1.aliyuncs.com/Specification/HDMI%20Video%20Source%20Scaling%20Instructions-V1.0.1.pdf — READ
6. Taurus firmware V5.1.0 release notes — https://en-website001.oss-us-east-1.aliyuncs.com/Specification/T30T50TB30TB40TB50TB60.txt — READ
7. MCTRL300 spec V2.4.3 — https://en-website001.oss-us-east-1.aliyuncs.com/uploads/2025/12/MCTRL300%20LED%20Display%20Controller%20Specifications-V2.4.3.pdf — READ
8. MCTRL300 product page — https://www.novastar.tech/tpl/MCTRL300.html — READ
9. NovaLCT manual V5.9.2 — https://en-website001.oss-us-east-1.aliyuncs.com/Specification/NovaLCT%20LED%20Configuration%20Tool%20for%20Synchronous%20Control%20System%20User%20Manual-V5.9.2.pdf — READ
10. (not used in this report)
11. HD-T901 spec (Huidu PDF on a reseller site) — https://led-mall.com/specifications/HD-T901_Specification.pdf — READ
12. HD-T901 official product page — https://www.hdwell.com/Product/index16.html — READ
13. HD-T902B spec V1.0 — https://eagerled.com/Huidu%20Technology/Specifications/Full%20Color%20Specifications/HD-T902B%20Specification%20V1.0.pdf — READ
14. T902x official product page — https://www.hdwell.com/Product/index18.html — READ
15. HD-T16 spec v1.0 — https://cdn.shopify.com/s/files/1/0150/7190/3844/files/HD-T16_Specification_v1.0.pdf — READ
16. T16/T08 official product page — https://www.hdwell.com/Product/index95.html — READ
17. HD-VP210 spec V3.0 and user manual — https://cdn.shopify.com/s/files/1/0150/7190/3844/files/HD-VP210_Spec._V3.0_and_User_Manual.pdf — READ
18. HD-VP210H user manual V1.0 — https://huidu-software.oss-cn-shenzhen.aliyuncs.com/huidu.cn/WebFiles/Instruction/VP/en/HD-VP210H%20User%20Manual%20V1.0.pdf — READ
19. VP410H/210H official product page — https://www.hdwell.com/Product/index91.html — READ
20. HDSet manual V2.0 — https://eagerled.com/Huidu%20Technology/Instruction%20manual/Full%20Color%20Instruction%20Manual/Manual%20for%20HDSet%20software%20V2.0.pdf — READ
21. HD-A6 spec — https://cdn.shopify.com/s/files/1/0150/7190/3844/files/eData_File_Specifications_Full_color_A_Series_HD-A6_Specification_V2.0.pdf — READ
22. HD-A6L spec — https://led-mall.com/specifications/HD-A6L_Specification.pdf — READ
23. A6L/A5L/A4L/A3L official product page — https://www.hdwell.com/Product/index28.html — READ
24. H6/H8 official product page — https://www.hdwell.com/Product/index115.html — READ
25. C16H/C16L/C08L official product page — https://www.hdwell.com/Product/index11.html — READ
26. D16 official product page — https://www.hdwell.com/Product/index13.html — READ
27. Huidu official download page — https://www.hdwell.com/Download/ — READ
28. Community Go library for the Huidu SDK 2.0 protocol (third-party) — https://github.com/alparslanahmed/huidu-led — READ
29. D16 "SDK Version" listing (reseller) — https://www.sinaplug.com/products/huidu-hd-d16-full-color-asynchronous-control-card — READ
30. NovaStar COEX API (COEX series, not Taurus) — https://api.coex.novastar.tech/en/doc-7530630 — SNIPPET
31. Third-party NovaStar control tools: https://www.npmjs.com/package/@novastar/screen and https://smarterlct.pages.dev/ — SNIPPET

### Still UNKNOWN, needs a bench test
- TB40 with Scale off: where the crop starts (top-left or settable).
- TB40: YCbCr or RGB, and full or limited range.
- MCTRL300 and T901/T902: what EDID they advertise.
- A6L: maximum HDMI input.
- Whether any official Huidu HTTP API exists.
- Firmware versions on the units in hand.