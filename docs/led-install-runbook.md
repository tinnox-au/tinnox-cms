# LED wall install runbook

Date: 2026-12-11. Card: CMS-88. Decision: DEC-46 (a wall-size test image published as an ordinary playlist, in place of a pushed test pattern).

**What is verified:** Stage A used screenshots from a Raspberry Pi 5 driving one NovaStar MCTRL300. Stage B ran for one evening on one borrowed 128 × 128 LED cabinet. The box forwarded the picture and cropped it from 0,0 without a flip or turn. A 128 × 128 rectangle at 0,0 lined up on all four edges. The TB40, TB50 and Huidu steps come from vendor documents only. Section 9 lists what is not verified.

This runbook draws on three documents: the design note [led-wall-design-note.md](led-wall-design-note.md), the bench round [hardware-test-mctrl300-round-1.md](hardware-test-mctrl300-round-1.md) (checks MC-02 to MC-13 and MC-B1 to MC-B5, results in its section 6) and the controller comparison [research/led-walls-2026-12-10/controller-specs.md](research/led-walls-2026-12-10/controller-specs.md). Vendor manuals are listed in section 10.

**What you need:**
- A portal sign-in with a role that edits screens, media and playlists.
- The sending box's vendor tool: NovaLCT on a Windows PC over USB for the MCTRL300, ViPlex Express for the TB40 and TB50, HDSet for Huidu.
- The wall's pixel size, width × height.
- A monitor, for staging.
- A mouse, to reset a player removed in the portal.
- A checkout of this repository with `npm ci` done, to make the test image (section 6), or the image made beforehand.

## 1. Identify the box and its input

| Family | Input | How it places the picture | Tool |
|---|---|---|---|
| NovaStar MCTRL300 | Single-link DVI, 8-bit RGB only; no HDMI port | Crops 1:1 from a start coordinate; no scaler | NovaLCT (Windows, USB); the box has no front panel |
| NovaStar TB40, TB50 | HDMI 1.3 | Scale on: scaled to fit. Scale off: no documented setting for where the crop starts. Input EDID settable from 512 to 4096 a side (the 512 minimum needs firmware V5.1.0+). Must be set to "HDMI Preferred", or its own content shows | ViPlex Express |
| Huidu T901, T901B, T902B | DVI only | Not documented | HDSet (USB) |
| Huidu VP210, VP210H | HDMI (also DVI, VGA, CVBS) | Full-screen scaling, or point-to-point with a horizontal and vertical offset | Front-panel menu or HDSet |
| Huidu A6 family | HDMI IN | Scales automatically | Front buttons choose the source |
| Huidu async cards (C16H, C16L, C08L, D16, A3L) | None (HUB75) | A Pi cannot drive them | n/a |

**The rule:**
- A **cropping** box (MCTRL300; VP210 point-to-point) needs the wall's pixels placed exactly in the signal. The rest of this runbook is for that case.
- A **scaling** box (TB40/TB50 with Scale on, A6) is not covered by the bench. Where the box allows it, set its input or EDID to the wall size, and set the screen's canvas to that size with no content rectangle. Unverified.

DVI boxes need a micro-HDMI to DVI-D (single link) cable, or a micro-HDMI to HDMI cable and a passive HDMI to DVI-D adapter. The bench used the second. There is no audio over DVI.

The box must also carry the wall: the MCTRL300 drives about 1.3 Mpx in total (650k px per port).

## 2. Read the signal size

The signal size is the mode the Pi sends. **The box's EDID decides it, not the CMS.** The bench MCTRL300 offered 1440 × 900 at 60 Hz as its preferred mode and listed no 1920 × 1080 at all (MC-02). Never assume 1920 × 1080.

**On any player release**, on a player flashed with the test build of the device image (SSH as `tinnox`, key only), with the Pi on the box:

```sh
K="sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) WAYLAND_DISPLAY=wayland-0"
$K wlr-randr
```

The mode marked `current` is the signal size. The field image has no login, so for a field player read the size at staging with a test-build card on the same box model and settings, or use the size already found for that box model and settings.

Do not read the size anywhere else:
- A monitor at staging shows the monitor's own mode, not the box's (the bench monitor's was 2560 × 1440).
- NovaLCT's resolution fields are not the Pi's mode. "Sending Card Resolution" is a setting saved in the box, and "Graphics Output Resolution" describes the PC that runs NovaLCT (MC-03, NovaLCT V5.2.1 section 7.1.1.1).

**In player 0.10.0 and later** (CMS-86), the pairing screen draws the signal size under a small pairing code at the window's top-left. The corner appears only in a window of at least 480 × 320. It has not been seen on LED modules.

**The wall must fit inside the signal.** If it is larger, set the box's input to the wall size in its tool (step 5; whether that reaches the Pi is MC-10a, not run), or wait for CMS-89. A very small wall (below about 640 × 480) cannot be a mode at all; it sits inside a larger one.

Write the signal size down. Steps 4 and 6 use it.

## 3. Pair the screen

**On a player release without CMS-86:** pair at staging on a monitor. In the portal, **Add screen**, and in the pairing step type the code from the monitor into **Pairing code shown on the player**. Then move the player to the box. Do not try to pair from the wall: the code is drawn in the middle of the signal (rows 418 to 509 at 1440 × 900), so a 768 × 448 wall cropped from 0,0 shows only a sliver of it (MC-05).

**In player 0.10.0 and later** (CMS-86), read the small code at the top-left of the wall itself. Its legibility on real modules is not verified.

**If the player was removed in the portal**, look for a small **Unregistered** at the top-left of the wall with the signal size under it. This corner appears only in a player window of at least 480 × 320.

1. Move the player's cable from the box to a monitor.
2. Connect a mouse to the player. A keyboard cannot press the reset button.
3. Click **Reset this player**. Wait one second. If the button reads **Press again to reset this player**, click it again within ten seconds of the first click.
4. In the portal, open the screen's **Pairing** tab. Type the code from the monitor into **Pairing code shown on the player**. Press **Pair player**.
5. Move the cable back to the box.

## 4. Set the screen

On the screen's **Canvas** tab the fields are **Width (px)**, **Height (px)**, **Limit content to a rectangle inside the canvas**, **Left offset (px)**, **Top offset (px)**, **Content width (px)**, **Content height (px)** and **Rotation**, then **Save changes**. A canvas change shows only after the next **Push to screens**.

### 4a. Canvas equal to the signal

This set-up works on every player release, before and after CMS-87. The Pi's screenshots showed the placement in MC-06, MC-07 and MC-09. On LEDs, the 128 × 128 rectangle at 0,0 filled the cabinet (MC-B2). The rotated set-up below was checked only in screenshots.

1. **Width (px)** and **Height (px)**: the signal size from step 2, exactly.
2. Tick **Limit content to a rectangle inside the canvas**.
3. **Left offset (px)** and **Top offset (px)**: the box's start coordinate, normally 0 and 0.
4. **Content width (px)** and **Content height (px)**: the wall size.
5. **Save changes**.

Example: a 768 × 448 wall on the bench box. Canvas 1440 × 900, rectangle at 0, 0, content 768 × 448; box start 0, 0 (MC-07a).

If the canvas does not equal the signal, a player before 0.10.0 scales the whole canvas to fit and centres it. Later players do so without a content rectangle, or when the wall does not fit the signal (4b). A 768 × 448 canvas on the 1440 × 900 signal was drawn at 1.875 times, blurred and 30 rows down (MC-08), so a cropping box shows the wrong part. A later mode change rescales and moves it again (MC-10b).

**A rotated wall** (modules on their side): turn the canvas and set **Rotation** to 90° clockwise. On the bench: canvas 900 × 1440 for the 1440 × 900 signal, rectangle 448 × 768 (the wall as the content sees it).
- Rectangle at 0, 0: it lands at the signal's top right, so the box's start must be 672, 0 (MC-09a).
- **Top offset (px)** 672: it lands at 0, 0, the box's default start (MC-09b).

The rule for 90° clockwise, on a W × H signal with canvas H × W: a rectangle at left x, top y, width w, height h lands at signal x = W − y − h, y = x, with size h × w. Bench check: 1440 − 0 − 768 = 672, and 1440 − 672 − 768 = 0. Other rotations were not run on the bench: use the test image (step 6) and read where it lands.

### 4b. The LED wall preset (CMS-87)

This preset works in player 0.10.0 and later. It has not been seen on LED modules. The Add screen wizard and the **Canvas** tab have an **LED wall** preset:
- Canvas = the wall size; content rectangle = the whole canvas; box start 0, 0.
- The wall is drawn 1:1 from signal 0,0 on any signal at least as large as the wall, so the canvas no longer has to equal the signal.
- A rotated wall lands at 0,0 too.
- If the wall does not fit the signal, the player fits it as before and adds "LED area does not fit" to its errors list, shown on the screen's **Overview** tab.

In player 0.10.0 and later, a screen set up as in 4a keeps the picture in the same place. With a smaller canvas and a content rectangle, the picture can move from scaled and centred to scale 1 at the top-left. After a player upgrade, check each LED screen again with the test image (step 7).

## 5. Set the box

Set four things in the vendor tool.
- Set the screen (receiving-card) configuration for the wall's size.
- Set the start coordinate to where step 4 puts the wall (0, 0 by default).
- Set the input resolution or EDID where the box has one.
- Set the picture shown with no signal to **black**. In NovaLCT, open **Settings**, **Prestore Screen**. Have NovaLCT's advanced login ready: without it, the bench did not get to that page. The whole cabinet lit up warm white once before the Pi's signal arrived (MC-B4).

If the box came from a product package, save its screen configuration to a file first, and keep that file.

**NovaStar MCTRL300, NovaLCT.** The box has no front panel, so NovaLCT over USB is the only way. The screen configuration is under Settings, Screen Configuration, Configure Screen, with a Sending Card tab (V5.3.0; it needs the advanced login, typed by the person who holds it). The crop start coordinate is set in NovaLCT (NovaLCT V5.9.2); the bench has not seen where. The source resolution is on the Sending Card tab under Source Configuration. Custom input goes up to 3840 × 600 or 548 × 3840 at 60 Hz (MCTRL300 spec V2.4.3). Whether an input resolution set here changes the EDID the Pi sees is not known (MC-10a, not run). After any change, read the signal size again (step 2).

**NovaStar TB40, TB50, ViPlex Express.** Set the input EDID in Monitor & Control > Current Source > Input Source EDID Configuration, and set the source to **HDMI Preferred** (ViPlex Express V4.0.1). Check the firmware first: V5.1.0+ is needed for the 512 px minimum, for enlarging and on some units for both output ports.

**Huidu T901, T902B, HDSet.** HDSet sets the resolution and the 60 or 30 Hz mode (HDSet V2.0). How the T901 places the picture is not documented.

**Huidu VP210H.** EDID from the front-panel menu or HDSet "EDID settings" (VP210H manual §5.9). Choose point-to-point with its horizontal and vertical offset, and set the source to HDMI so the USB player cannot take over. If the picture looks green, the Pi is sending YCbCr: turn on "HDMI correction color cast".

**Huidu, before you start:** check HDSet for an engineering, trial or "debt collection" lock and clear it. A lock set by the seller can blank the screen.

NovaLCT ran on the bench. Monitoring showed the cabinet, but the Sending Card page needed the advanced login. No setting in this section was changed. No other box was tested.

## 6. Publish the test image

Make pictures and videos for the wall in sRGB.

1. From the repository root, make the image at the content rectangle's size from step 4 (for a rotated wall the turned size, for example 448 × 768):

   ```sh
   npm run led-test-image -- 768 448 --out ~/led-test-768x448.png
   ```

   It writes the file named after `--out` (`scripts/led-test-image.ts`; without `--out`, `led-test-768x448.png` in the current folder, which git ignores): black, a 1 px white border, corner squares (red top-left, green top-right, blue bottom-left, yellow bottom-right), a grey grid every 16 px and the size as text in the centre. A side is at most 8192 px, the largest image the portal accepts. On a very small wall (under about 13 px high, or about 35 px wide) the size text does not fit and is left out; the command says so.
2. Upload it on **Media**. A PNG reaches the player byte for byte.
3. Make a playlist with that one image, Fit **Contain**. An image exactly the size of its area is drawn at scale 1.
4. On the screen's page, in the **Content** card, choose that playlist: **Assign playlist**, or **Change** and then **Choose a playlist…**. Press **Assign only**: step 6 pushes it.
5. Check the screen's **Working hours** tab. Outside its working hours the wall is black and the status reads **Standing by**, not **In sync**. Do the check inside working hours, or clear them for the visit, note what they were, and put them back in section 8.
6. Press **Push to this screen**. Wait for the status in the summary card to read **In sync**. The wall changes only when the playing item ends. A long video can make the push look as if it failed.

## 7. Check the four corners

At the wall:
- [ ] The white border is lit on all four edges, with no row or column missing or doubled.
- [ ] Going clockwise from the top-left: red, green, yellow, blue (red top-left, green top-right, yellow bottom-right, blue bottom-left), as the viewer sees it, a rotated wall included.
- [ ] The size text reads the wall's size, upright and sharp (on a very small wall there is none: step 6.1).
- [ ] The grid lines are evenly spaced and one pixel wide.
- [ ] Nothing is lit outside the wall's area.

| What you see | What to change |
|---|---|
| The border missing on one or two sides, or the picture shifted | The start coordinate (step 5) and the offsets (step 4) disagree |
| Blurred lines, an uneven grid, soft text | The canvas does not equal the signal (steps 2 and 4a), or the box scales |
| Only a corner of a magnified picture, or black bars | The same |
| Colours swapped (green and blue, say) | The module's configuration in the receiving-card settings (the supplier's file, or NovaLCT Smart Settings), not the CMS. Some panels swap green and blue |
| The picture turned or mirrored | **Rotation** (step 4), or the receiving-card map |
| The whole wall one bright warm white | Check for a missing signal at the box. The bench cabinet lit up this way before the signal arrived (step 5) |
| The old picture stays after a push | Wait for the playing item to end (step 6) |
| A dark wall with **Unregistered** at the top-left | Pair the player again with a monitor and mouse (step 3) |
| The wall black while the box's RUN LED shows input | A canvas or offsets that put the picture outside the wall (step 4), the wrong region in the box, the playlist not pushed, or the screen outside its working hours (the status reads **Standing by**) |
| Grey blacks | The RGB range on an HDMI-input sender. Open, not tested |

The MCTRL300's RUN LED blinks slowly (once in 2 s) with no input and clearly faster with the Pi's signal (about twice a second on the bench, MC-03).

A known Minor from the bench: a one-pixel smear of 1 to 2 levels at the right and bottom edges, and pixels at level 1 just outside the rectangle (MC-06, MC-07, MC-09). It is invisible on a monitor and expected to be invisible on LEDs; unverified.

Record, for the site's file:
- [ ] Box model and firmware; vendor tool and its version.
- [ ] Signal size; canvas; content rectangle; rotation; the box's start coordinate.
- [ ] A photo of the wall showing the test image.

## 8. Restore the content

Make pictures and videos for the wall in sRGB.

1. In the screen's **Content** card choose the real playlist or schedule, and press **Assign only**: step 3 pushes it, once the working hours are back.
2. If you cleared the working hours in step 6.5, set them again on the **Working hours** tab and **Save working hours**.
3. Press **Push to this screen**. Wait for the status to read **In sync** (or **Standing by** outside working hours). The wall changes only when the playing item ends. A long video can make the push look as if it failed.
4. Look at the wall.

Keep the test playlist, unassigned, for later visits.

## 9. Not verified, and what changes when

| Item | Status | What changes |
|---|---|---|
| Stage B on LEDs (MC-B1 to MC-B5) | Partly run. The box forwarded video and cropped from 0,0 without a flip or turn. All four edges lined up on one 128 × 128 cabinet | Still open on LEDs are a wall of more than one cabinet, another start coordinate, rotation, black level and colour, signal loss on a DVI pull or Pi reboot, tearing and flicker |
| MC-10a: does NovaLCT's input resolution reach the Pi | Not run. The Sending Card page needs the advanced login | Step 2's "wall larger than the signal" and step 5 |
| MC-11: power order and hotplug | Not run | Whether box and Pi may share a power strip, and the order to switch them on |
| MC-12: a monitor on the Pi's second port | Not run | Until then, do not plug a monitor into the player's free port on site |
| TB40, TB50 and Huidu boxes | Vendor documents only | Sections 1 and 5 |
| Pairing code legibility on modules | Not verified | Step 3 after CMS-86 |
| RGB range on HDMI-input senders | Open | Section 7, grey blacks |
| CMS-86, pairing code at the top-left with the signal size under it | In player 0.10.0 and later (PR 161). Not seen on LED modules | Steps 2 and 3: read both on the wall |
| CMS-87, 1:1 placement and the **LED wall** preset | In player 0.10.0 and later (PR 162). Not seen on LED modules | Step 4: 4b is the default set-up, 4a still works |
| CMS-89, a display-mode key in the image | Later | Step 2: a wall larger than the box's mode |

## 10. Sources

- [led-wall-design-note.md](led-wall-design-note.md): DEC-46, CMS-86 to CMS-89, the placement rule.
- [hardware-test-mctrl300-round-1.md](hardware-test-mctrl300-round-1.md): sections 2 to 7, checks MC-02 to MC-13 and MC-B1 to MC-B5, results in section 6.
- [research/led-walls-2026-12-10/controller-specs.md](research/led-walls-2026-12-10/controller-specs.md): the box table and "How the HDMI picture is placed".
- MCTRL300 specification V2.4.3: https://en-website001.oss-us-east-1.aliyuncs.com/uploads/2025/12/MCTRL300%20LED%20Display%20Controller%20Specifications-V2.4.3.pdf
- NovaLCT user manual V5.3.0: https://www.rentex.com/wp-content/uploads/2018/02/NovaLCT-LED_Synchronous_Control_System_User_Manual_V5.3.01.pdf
- NovaLCT user guide V5.2.1: https://www.omegaled.it/wp-content/uploads/2021/10/NovaLCT-Manuale.pdf
- NovaLCT manual V5.9.2: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/NovaLCT%20LED%20Configuration%20Tool%20for%20Synchronous%20Control%20System%20User%20Manual-V5.9.2.pdf
- ViPlex Express manual V4.0.1: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/ViPex%20Express%20User%20Manual-V4.0.1.pdf
- Taurus firmware V5.1.0 release notes: https://en-website001.oss-us-east-1.aliyuncs.com/Specification/T30T50TB30TB40TB50TB60.txt
- HDMI source scaling instructions V1.0.1 (TB40/TB50 Scale): https://en-website001.oss-us-east-1.aliyuncs.com/Specification/HDMI%20Video%20Source%20Scaling%20Instructions-V1.0.1.pdf
- HDSet manual V2.0: https://eagerled.com/Huidu%20Technology/Instruction%20manual/Full%20Color%20Instruction%20Manual/Manual%20for%20HDSet%20software%20V2.0.pdf
- HD-VP210H user manual V1.0: https://huidu-software.oss-cn-shenzhen.aliyuncs.com/huidu.cn/WebFiles/Instruction/VP/en/HD-VP210H%20User%20Manual%20V1.0.pdf
- HD-VP210 spec V3.0 and user manual: https://cdn.shopify.com/s/files/1/0150/7190/3844/files/HD-VP210_Spec._V3.0_and_User_Manual.pdf
