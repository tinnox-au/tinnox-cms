# Hardware test, MCTRL300 round 1: the Linux player into a NovaStar MCTRL300

Board card: CMS-84. Written 2026-12-10, before the bench was set up; stage A was run from the evening of 2026-12-10, and a first part of stage B on the evening of 2026-12-11 with a borrowed cabinet (section 2.3); the results are in section 6. Steps that turned out wrong on the bench are corrected in place and listed under "Corrections to this plan" in section 6. If a command fails or a screen looks different from what is written here, write down what you saw and we fix the plan together. That is part of the test.

Sources are labelled as in `docs/architecture-and-hardware.md`: OFFICIALLY DOCUMENTED (the maker's or project's own documents and source code, also from a verbatim mirror), THIRD PARTY (retailers, forums, other sites) and HARDWARE-DEPENDENT/UNVERIFIED (depends on the unit and firmware, not yet seen).

## 0. What this round is

**Question:** with the bench we have (a Raspberry Pi 5 on the player's test image, a NovaStar MCTRL300 and a PC monitor), what can we prove about the web player (`apps/player-web`) and the Linux image (`infra/player-image`) feeding a NovaStar sending box?

**Short answer: yes, a useful round, on the Pi's side of the cable.** The bench can test everything up to and including the DVI handshake. It cannot show what the LEDs would show, because there are no LEDs and the MCTRL300 has no video output.

| The bench **can** test (stage A, no extra hardware) | The bench **cannot** test without the add-on of stage B |
|---|---|
| The EDID the MCTRL300 presents and the mode the Pi picks from it | What the box does with the picture: the crop from its start coordinate, the mapping onto LED pixels |
| Whether the box locks to the Pi's signal (its RUN LED) | Ruler alignment at the panel edges (PRV-05 on hardware, H2 of `docs/hardware-next-step.md`) |
| DVI or HDMI mode, colour format, bit depth and RGB range as the Pi's kernel sets them | Whether the blacks and whites on LEDs are right (H6) |
| The player rendering pixel-exact at that mode: whole canvas, a content rectangle inside a 1080p frame, a rotated canvas (read back with `grim`) | What the box shows on signal loss (Prestore Screen, H9) |
| Today's behaviour when canvas and mode differ (a known gap) | Flicker, refresh, tearing on LEDs |
| Whether a NovaLCT input-resolution change reaches the Pi, and whether `wlr-randr` modes lock | Whether the portal's active item matches the LEDs (H10) |
| Recovery after hotplug, box power-off and power order, with no one touching the Pi | |
| The pairing screen against the LED-sized area (a known gap) | |
| An 8-hour soak into the box, with heartbeats | |

**The PC monitor cannot sit behind the MCTRL300.** The box's connectors are DVI IN and AUDIO in, two Gigabit RJ45 outputs to receiving cards, USB-B to NovaLCT, UART IN/OUT and a light sensor; there is no loop or monitor output (OFFICIALLY DOCUMENTED: MCTRL300 specification V2.4.3, connector table, https://en-website001.oss-us-east-1.aliyuncs.com/uploads/2025/12/MCTRL300%20LED%20Display%20Controller%20Specifications-V2.4.3.pdf; revision 2.1.0 lists the same). The larger MCTRL660 has a DVI OUT and an HDMI OUT for cascading; the MCTRL300 has nothing like them. The RJ45 ports carry NovaStar's receiving-card protocol, not a picture. So the monitor serves in two ways only:

- **As a reference sink, swapped in for the MCTRL300** on the same cable (MC-01 and the eye checks of MC-07). It shows what the player draws at a mode we choose, as a real sink sees it.
- **On the Pi's second micro-HDMI port** (MC-12 only). labwc extends to a second output rather than mirroring it, and the kiosk window lands on one output; which one is HARDWARE-DEPENDENT/UNVERIFIED. So the monitor on the second port does not show what the box receives.

A DVI/HDMI splitter in front of the box would show the box's signal on the monitor, as `docs/hardware-next-step.md` item 5 suggests, but a splitter presents its own or a merged EDID, so the Pi no longer reads the MCTRL300's. Run MC-02 to MC-11 without a splitter.

**What "the signal" means here.** `grim` reads the compositor's buffer, not the cable. The RGB range conversion, DVI or HDMI mode and the timing happen after `grim`, in the kernel and the HDMI block. MC-02 to MC-04 read those from the kernel instead. Nothing on this bench measures the cable itself.

**Stage B, an optional add-on.** One NovaStar receiving card, one LED module, a 5 V supply and the module's configuration file turn the bench into the HDMI-route test of `docs/hardware-next-step.md` section 5 at a small size. Stage B checks are marked **[B]** and run only when that hardware is on the bench (section 2.3). Everything else is stage A.

**Rig:**

```
Mac: SSH to the Pi, portal in a browser, pattern and compare scripts (section 3)
   │ Wi-Fi or Ethernet                         internet: the test environment's API (section 2.2)
   ▼
Pi 5, test image ──micro-HDMI to DVI-D──►  MCTRL300  DVI IN          OUT1, OUT2: empty (stage A)
   (HDMI0)          single link               │ USB-B                   OUT1 ─► MRV208-1 ─► module [B]
        └── same cable, swapped ──► PC monitor (reference)
                                           Windows laptop: NovaLCT
```

**Pass levels used below (proposed):** a pixel check is a **Pass** with no differing pixel in the region and no lit pixel outside it; **Marginal** when every difference is at most 2 levels per channel (colour handling, not geometry); **Fail** for anything else. A recovery check is a **Pass** when the player plays again within 60 s (the `grim` screenshot shows the pattern and the RUN LED shows input; nothing on stage A sees the LEDs) with no one touching the Pi and no browser restart; **Marginal** if it needed a browser restart by the watchdog; **Fail** if it needed a device restart or a person.

Allow about **4 hours** for stage A (sections 1 to 4 and MC-01 to MC-12), then leave the 8-hour soak (MC-13). Stage B adds about 3 hours once its hardware works in NovaLCT.

## 1. Rules for the bench

- **A bench unit only.** No customer display, and no MCTRL300 taken out of a live installation.
- **Save before changing.** If the MCTRL300 came from a product package, save its screen configuration to a file from NovaLCT before any change, note where the file is kept, and restore it at the end (`docs/hardware-next-step.md` section 4). Do not change receiving-card or topology settings of a package's unit.
- **Logins are recorded by holder, never by value.** NovaLCT's advanced login has a password; the operator types it. Keep it out of this document, notes and screenshots.
- **Hand changes to the test device are written down.** Some checks need one (mounting debugfs in section 2.4, the Broadcast RGB tool in MC-04, the diagnostics overlay in MC-06, the `video=` fallback in MC-11). The root is an overlay in RAM, so most are gone at the next reboot; anything done through `sudo overlayroot-chroot` or on `/boot/firmware` stays and must be undone (`infra/player-image/README.md:579`, `:665`). A device with a hand change is no longer the flashed image; say so in the results.

## 2. Equipment and set-up

### 2.1 Hardware for stage A

| Item | Note |
|---|---|
| Raspberry Pi 5, its 27 W supply, cooler, microSD | As round 1 (`docs/hardware-test-pi5-round-1.md` section 0) |
| **Micro-HDMI to DVI-D (single link) cable**, or micro-HDMI to HDMI cable plus a passive HDMI to DVI-D adapter | The MCTRL300 ships with a DVI-DVI cable only (specification, accessories). A passive adapter carries the hotplug line; a cheap cable may lack it (OFFICIALLY DOCUMENTED: Raspberry Pi whitepaper RP-004341 "Troubleshooting KMS HDMI output", p. 6, https://pip-assets.raspberrypi.com/categories/1259-audio-camera-and-display/documents/RP-004341-WP-2-Troubleshooting%20KMS%20HDMI%20output.pdf) |
| MCTRL300, its power cord and USB cable | Power it from a separate socket from the Pi, except in MC-11(d) |
| Windows laptop with NovaLCT, USB to the MCTRL300's USB-B port | NovaLCT is a Windows tool (its manuals show Windows display settings). Every MCTRL300 setting goes through it: the box has no front panel or menu |
| PC monitor with an HDMI input, and an HDMI cable | Reference sink. Note its preferred mode; if it is not 1920 × 1080, MC-01 sets 1920 × 1080 by hand |
| Mac | SSH, the portal, the scripts of section 3 |

### 2.2 Software and the CMS

1. **The test image**, built with your key and the test site's file host: `TINNOX_SSH_PUBKEY=~/.ssh/id_ed25519.pub TINNOX_FILE_HOST=https://player-releases.test.tinnox-one.com.au TINNOX_WIFI_FILE=none infra/player-image/build.sh test` (`build.sh` stops without `TINNOX_FILE_HOST`: `infra/player-image/README.md:31`, `:1034`; Wi-Fi then comes from the card's `tinnox-setup.txt`, step 1 of section 2.4), flashed as in `infra/player-image/README.md` section 3 (`infra/player-image/README.md:23`, `:703`). Only the test build has SSH (user `tinnox`, key only), passwordless sudo, `grim` and `wlr-randr` (`infra/player-image/recipe/config/tinnox-test.yaml:16-25`; `infra/player-image/recipe/layer/tinnox-test-access.yaml:40-46`; `infra/player-image/README.md:126`, `:334`). The field build has no login, so it cannot be observed on this bench. No image has `edid-decode`, `modetest` or `kmsprint`; the EDID is read from sysfs and decoded on the Mac.
2. **The CMS.** The device bundle's API is baked in as `https://app.test.tinnox-one.com.au`, and the device pairs only when that API accepts the origin `http://127.0.0.1:7421` (`infra/player-image/README.md:767`, `:771`). So the Pi needs internet to the test environment, and the portal used is the test environment's.
3. **Patterns reach the screen as CMS media.** The kiosk opens only `http://127.0.0.1:7421` and `data:` addresses (`infra/player-image/README.md:810`), so a pattern page on a laptop cannot be shown. Upload the PNGs of section 3 on the portal's **Media** page. The media worker only inspects images and the API serves the original file, so a PNG reaches the player byte for byte (`apps/media-worker/src/main.ts:60-61`; `apps/media-worker/src/inspect.ts:1-6`). PNG, JPEG and MP4 are accepted (`packages/contracts/src/media.ts:24`).

### 2.3 Hardware for stage B (optional)

| Item | Note |
|---|---|
| One NovaStar receiving card, for example the MRV208-1 | A general receiving card: up to 256 × 256 at 60 Hz, eight HUB75E connectors, DC 3.3 to 5.5 V at 0.5 A rated. Its green Running LED shows the link on its own: once every 1 s = normal with a video source; once every 3 s = Ethernet abnormal; 3 times every 0.5 s = Ethernet normal but no video (OFFICIALLY DOCUMENTED: MRV208-1 specifications V1.0.2, https://cdn.shopify.com/s/files/1/0150/7190/3844/files/MRV208-1_Receiving_Card_Specifications-V1.0.2.pdf). Marketplace prices of about US$11 to 18 were seen in search snippets only (THIRD PARTY, unverified). That the MRV208-1 pairs with the MCTRL300 is HARDWARE-DEPENDENT/UNVERIFIED; no document names the pair |
| One HUB75 LED module | **Best: one module (or cabinet) and its receiving card borrowed from a TINNOX product package,** with its configuration file: it is the real hardware and settles the configuration. Otherwise a hobby 64 × 32 panel; the Adafruit 2.5 mm one is US$44.95, wants up to 4 A per panel at 5 V, and has green and blue swapped against standard HUB75 (OFFICIALLY DOCUMENTED: Adafruit's product page, https://www.adafruit.com/product/5036). Whether the receiving card's firmware drives a hobby panel's driver chips is HARDWARE-DEPENDENT/UNVERIFIED |
| A 5 V supply, at least 4 A per 64 × 32 module plus the card | |
| An Ethernet cable, MCTRL300 OUT1 to the receiving card | |
| The module's configuration file | From the module's supplier, in the file type the supplier gives, or worked out in NovaLCT's Smart Settings on the Receiving Card tab. The file types NovaLCT loads and what Smart Settings needs were not re-read in the manual (NovaLCT user manual V5.3.0, https://www.rentex.com/wp-content/uploads/2018/02/NovaLCT-LED_Synchronous_Control_System_User_Manual_V5.3.01.pdf): HARDWARE-DEPENDENT/UNVERIFIED |

A receiving card alone, with no module, already proves that the box forwards video (MC-B1). It is the cheapest first step.

**As run on 2026-12-11** (a bench note; the plan above is unchanged): no MRV208-1 and no hobby panel. A borrowed TINNOX LED cabinet took their place: 128 × 128 pixels, its receiving card and power supply inside, mains in, its configuration already on the card. One Cat6 patch lead from the MCTRL300's OUT 1 to the cabinet's data input, nothing in between. NovaLCT V5.9.4 ran in a Windows 11 on Arm virtual machine (VMware Fusion 25.0.0) on the Mac, the MCTRL300's USB passed through to it. The box's USB is a Silicon Labs CP2102 (VID 0x10C4, PID 0xEA60). The device had no driver until Silicon Labs' CP210x Universal Windows Driver 11.6.0.420, which carries an ARM64 build, was installed by hand: COM3, and NovaLCT found the box on it. The driver installers NovaLCT's setup offered (a legacy Silicon Labs CP210x installer and NovaStar's own) were cancelled, not tried. NovaLCT's **advanced login rejected the default password** from its manual, most likely because whoever set up the box changed it, so its screen configuration (input source and resolution, Screen Connection readback) was not read.

### 2.4 Before the first check

1. Flash the test image. Before its first boot, on the card's `BOOT` volume, make a plain-text `tinnox-setup.txt` with the line `TINNOX_DEVICE_NAME=tinnox-player`, and the lines `WIFI_SSID=` and `WIFI_PASSWORD=` with the bench network's name and password if the Pi has no Ethernet (WPA2; `infra/player-image/README.md:930`). Without the name line the Pi answers at `tinnox-` plus the last eight hex digits of its serial number, `.local`, not at `tinnox-player.local` (`infra/player-image/README.md:85`, `:926`, `:948`). Put the micro-HDMI cable in **HDMI0** (the port next to the USB-C power port; the kernel calls it `HDMI-A-1`), its other end in the **PC monitor** for now. Power the Pi.
2. On the Mac: `ssh tinnox@tinnox-player.local` (with `-i` and the private half of the key the image was built with). A freshly flashed card has a new host key, so an older entry for `tinnox-player.local` in `~/.ssh/known_hosts` makes SSH refuse; a separate known-hosts file for the bench (`-o UserKnownHostsFile=~/tinnox-mctrl300/known_hosts`) avoids editing yours. Every Pi command below is typed there. Define three helpers in that shell (they last until you log out):

   ```sh
   K="sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) WAYLAND_DISPLAY=wayland-0"
   C=/sys/class/drm/card1-HDMI-A-1
   D=/sys/kernel/debug/dri/1
   ```

   `$K` runs a command as the kiosk user in its Wayland session, as `infra/player-image/README.md:409` does for `grim` (`wlr-randr` needs the same). Check `C` with `ls -d /sys/class/drm/card*-HDMI-A-*` and `cat /sys/class/drm/card*-HDMI-A-*/status`: the earlier bench's monitor was on `HDMI-A-2` (`infra/player-image/README.md:374`), so if the connected port is not `card1-HDMI-A-1`, change `C`, and use that output name wherever `HDMI-A-1` appears below.
3. Record the versions (section 6):

   ```sh
   grep PRETTY_NAME /etc/os-release; uname -r; dpkg-query -W labwc chromium grim wlr-randr; vcgencmd version | head -1; vcgencmd bootloader_version | head -1
   ```

   Expected from the image's README: Debian 13 (trixie), Raspberry Pi kernel 6.18.65, labwc 0.20.2 (`infra/player-image/README.md:7`, `:359`, `:538`).
4. Make sure debugfs is readable (MC-04 needs it): `sudo sh -c 'ls -d /sys/kernel/debug/dri/*/HDMI-A-*'`. `$D` itself is root's only: list or read inside it with `sudo` (`sudo ls $D`), never with a glob your own shell expands. If nothing is listed because `/sys/kernel/debug` is empty, `sudo mount -t debugfs none /sys/kernel/debug` (a hand change, lost at reboot) and list again. Whether the hardened image allows it is unverified; if it refuses, MC-04 reads less and says so. Set `D` to the folder that holds `HDMI-A-1` (expected `/sys/kernel/debug/dri/1`).
5. In NovaLCT on the laptop, with the MCTRL300 on USB: record NovaLCT's version and the MCTRL300's firmware or hardware version wherever NovaLCT shows them (where it shows them was not read in the manuals).

## 3. Patterns and the compare script (on the Mac)

Two small scripts use the repository's PNG writer and reader (`tests/support/png.ts`: `encodePng`, `decodePng`). Run from the repository root of an up-to-date checkout with `npm ci` done (the scripts run with its `tsx`):

```sh
REPO=$PWD; mkdir -p ~/tinnox-mctrl300 && cat > ~/tinnox-mctrl300/make-patterns.mts <<EOF
import { writeFileSync } from 'node:fs';
import { encodePng, type Rgb } from '${REPO}/tests/support/png.ts';

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const GREY: Rgb = [96, 96, 96];
// Corners: top-left red, top-right green, bottom-left blue, bottom-right yellow. Shows a flip or a turn.
const CORNER: Rgb[] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];

function grid(w: number, h: number): Buffer {
  return encodePng(w, h, (x, y) => {
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) return WHITE;
    const right = x >= w - 9;
    const bottom = y >= h - 9;
    if ((x <= 8 || right) && (y <= 8 || bottom)) return CORNER[(right ? 1 : 0) + (bottom ? 2 : 0)]!;
    if (x % 16 === 0 || y % 16 === 0) return GREY;
    return BLACK;
  });
}

// Four bands: a 0-255 ramp; near-black 0, 4, 8, 16, 32; near-white 223, 235, 245, 250, 255; red, green, blue, white.
function levels(w: number, h: number): Buffer {
  const dark = [0, 4, 8, 16, 32];
  const light = [223, 235, 245, 250, 255];
  const prime: Rgb[] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], WHITE];
  return encodePng(w, h, (x, y) => {
    const band = Math.floor((y * 4) / h);
    if (band === 0) { const v = Math.floor((x * 256) / w); return [v, v, v]; }
    if (band === 1) { const v = dark[Math.floor((x * 5) / w)]!; return [v, v, v]; }
    if (band === 2) { const v = light[Math.floor((x * 5) / w)]!; return [v, v, v]; }
    return prime[Math.floor((x * 4) / w)]!;
  });
}

for (const [w, h] of [[1920, 1080], [1376, 774], [768, 448], [448, 768], [64, 32]]) {
  writeFileSync('grid-' + w + 'x' + h + '.png', grid(w!, h!));
}
for (const [w, h] of [[1920, 1080], [768, 448], [64, 32]]) {
  writeFileSync('levels-' + w + 'x' + h + '.png', levels(w!, h!));
}
EOF
cat > ~/tinnox-mctrl300/compare.mts <<EOF
// compare.mts screen.png source.png left top [90]: the source must sit at left,top in the screen
// (turned clockwise with 90), and every other pixel of the screen must be black.
import { readFileSync } from 'node:fs';
import { decodePng } from '${REPO}/tests/support/png.ts';

const [screenFile, sourceFile, leftArg, topArg, rotArg] = process.argv.slice(2);
const screen = decodePng(readFileSync(screenFile!));
const source = decodePng(readFileSync(sourceFile!));
const left = Number(leftArg ?? 0);
const top = Number(topArg ?? 0);
const turned = rotArg === '90';
const w = turned ? source.height : source.width;
const h = turned ? source.width : source.height;
let differing = 0;
let worst = 0;
let litOutside = 0;
for (let y = 0; y < screen.height; y += 1) {
  for (let x = 0; x < screen.width; x += 1) {
    const got = screen.pixel(x, y);
    const rx = x - left;
    const ry = y - top;
    if (rx < 0 || ry < 0 || rx >= w || ry >= h) {
      if (got[0] + got[1] + got[2] > 0) litOutside += 1;
      continue;
    }
    const want = turned ? source.pixel(ry, source.height - 1 - rx) : source.pixel(rx, ry);
    const d = Math.max(Math.abs(got[0] - want[0]), Math.abs(got[1] - want[1]), Math.abs(got[2] - want[2]));
    if (d > 0) differing += 1;
    if (d > worst) worst = d;
  }
}
console.log('screen ' + screen.width + 'x' + screen.height + ', region ' + w + 'x' + h + ' at ' + left + ',' + top);
console.log('differing pixels in the region: ' + differing + ', largest channel difference: ' + worst);
console.log('lit pixels outside the region: ' + litOutside);
EOF
cd ~/tinnox-mctrl300 && npx --prefix "$REPO" tsx make-patterns.mts && ls
```

- [ ] Eight PNGs are listed. Upload all of them on the test environment's **Media** page.
- [ ] Check the script on a pattern itself: `npx --prefix "$REPO" tsx compare.mts grid-768x448.png grid-768x448.png 0 0` prints `differing pixels in the region: 0` and `lit pixels outside the region: 0`.

To take a screenshot on the Pi and fetch it (full scale: no `-s`, unlike `infra/player-image/README.md:409`):

```sh
$K grim -o HDMI-A-1 /tmp/screen.png                                   # on the Pi
scp tinnox@tinnox-player.local:/tmp/screen.png ~/tinnox-mctrl300/MC-07a.png   # on the Mac
```

If `decodePng` refuses the file ("unsupported PNG variant"), `grim` wrote a format it does not read; note it and compare by eye in Preview at 800 %.

## 4. Pair the Pi (after MC-01 to MC-05)

MC-05 needs the pairing screen, so pair only after it. In the portal: **Add screen**, Name `MCTRL300 bench`, canvas preset **Landscape 1920 × 1080**, and in the pairing step type the code from the `grim` screenshot into **Pairing code shown on the player**. Make one playlist per pattern, each with its one image and its Fit set to **Contain**: `MC grid 1920` (`grid-1920x1080.png`), `MC grid 1376`, `MC grid 768`, `MC levels 768`, `MC grid 448x768` (`grid-448x768.png`, for MC-09), and `MC soak` (`grid-768x448.png` and `levels-768x448.png`, 10 s each, for MC-13). An image exactly the size of its area is drawn at scale 1 under either fit (`packages/domain/src/geometry.ts:128-137`).

Below, "assign" means choosing the playlist for the screen on its **Overview** tab, and "push" means **Push to screens** in the portal's header. A change on the **Canvas** tab (**Save changes**) does not change what is showing until the next push (`apps/portal/src/features/displays/detail/CanvasTab.tsx:301-302`).

- [ ] The Overview tab shows **In sync** within a minute of the first push.

## 5. Checks

Record each in section 6: Pass, Marginal, Fail or Not run, with a note, the evidence named, and a phone photo of the RUN LED where it helps. **[B]** marks a stage B check.

### MC-01 Reference on the monitor

**Goal:** a known-good baseline on a real sink before the MCTRL300 is involved.

1. With the Pi on the monitor: `cat $C/status $C/dpms $C/modes | head -20` and `$K wlr-randr`.
2. If the current mode is not 1920 × 1080 and the list has it: `$K wlr-randr --output HDMI-A-1 --mode 1920x1080@60.000000Hz`, with the refresh copied as `wlr-randr` lists it (it lasts until the next hotplug or compositor restart).
3. Look at the monitor, then take a screenshot (section 3) and fetch it as `MC-01.png`.

- [ ] The monitor shows the pairing page, full screen, no cursor or bar; the screenshot matches what you see.
- [ ] Recorded: the monitor's preferred mode, the mode in use, `status` `connected`, `dpms` `On`.

**Evidence:** `MC-01.png`, the `wlr-randr` output.

### MC-02 The MCTRL300's EDID and the mode the Pi picks

**Goal:** what the box presents, and what the Pi does with it with no help.

1. Power the MCTRL300 and let it settle. Move the cable from the monitor to the box's **DVI IN**.
2. On the Pi:

   ```sh
   cat $C/status $C/enabled $C/dpms; cat $C/modes
   cat $C/edid > /tmp/mctrl300.edid; wc -c /tmp/mctrl300.edid
   $K wlr-randr
   ```

3. On the Mac: `scp tinnox@tinnox-player.local:/tmp/mctrl300.edid ~/tinnox-mctrl300/` and decode it. `edid-decode` is not on the image and not in Homebrew (it now ships inside the `v4l-utils` sources, https://git.linuxtv.org/v4l-utils.git); on the bench a small decoder (`decode-edid.mts`, kept with the evidence) read the fields below, and `xxd` keeps the raw bytes.

- [ ] `status` reads `connected`, and the EDID is 128 or 256 bytes. An empty file means no EDID was read: stop and record it.
- [ ] Recorded from the decode: manufacturer, the preferred timing (resolution, refresh, pixel clock), every listed mode, **whether there is a CTA-861 extension with an HDMI vendor-specific block**, and any deep-colour flags.
- [ ] The mode in use (`wlr-randr`, marked `current`) is the EDID's preferred mode. Expected 1920 × 1080: the specification's change history says V2.4.0 "changed the default resolution after initialization to 1080p" (OFFICIALLY DOCUMENTED: MCTRL300 specification V2.4.3, change history V2.4.0). The same entry says the default *screen configuration* after a factory reset is 128 × 128, which is the LED screen, not the input. Whether that default resolution is what the EDID advertises, and at what refresh rate, is not documented (HARDWARE-DEPENDENT/UNVERIFIED); a unit that was configured before may present anything.

**Evidence:** `mctrl300.edid` (the raw file), the decode, the outputs above. Keep the raw EDID: later rounds compare against it.

### MC-03 Signal lock

**Goal:** the box accepts the Pi's signal.

1. Watch the box's **RUN** LED for 10 s with the cable in, then pull the cable for 10 s, then put it back. Film it with a phone.
2. In NovaLCT: open the Sending Card page of screen configuration (V5.3.0: Settings, Screen Configuration, Configure Screen, Sending Card tab; the screen configuration needs the advanced login, which the operator types) and press Refresh. Record every value it shows for resolution and input source. Then open Monitoring and press Refresh data: record the sending card's video-source status icon and its colour (green, yellow, red or grey; NovaLCT V5.3.0, section 7.2.1, whose example is an MCTRL660 Pro).

- [ ] RUN blinks slowly with no input and clearly faster with the Pi's signal. The rates differ by document: V2.4.3 says once in 2 s for no input, 4 times a second with input, 30 a second for the start-up image; revision 2.1.0 says 2 s on and 2 s off, and about twice a second with input. A third-party page gives yet other rates for NovaStar senders in general; use the MCTRL300's own documents. Judge only slow against clearly faster, and note a fast (start-up image) state if seen.
- [ ] Recorded: NovaLCT's values. **Do not read them as the Pi's mode.** "Sending Card Resolution" is the image resolution saved in the box, a setting; "Graphics Output Resolution" is defined as the output of the computer's graphics card, and NovaLCT's procedure assumes the PC that runs NovaLCT is the DVI source. Here that PC is the laptop, so the field may show the laptop's own display, not the Pi's (OFFICIALLY DOCUMENTED: NovaLCT user guide V5.2.1, section 7.1.1.1, https://www.omegaled.it/wp-content/uploads/2021/10/NovaLCT-Manuale.pdf; the V5.3.0 manual likewise asks for the PC graphics card's resolution to be at least the screen's). The MCTRL300's change history (V2.4.0) fixes a "displayed resolution" that became 0 × 0, so some software shows a resolution, but no document says which field or whether it is measured on DVI IN. HARDWARE-DEPENDENT/UNVERIFIED. The Pi's own record (MC-02) is the authority.
- [ ] Recorded: whether Monitoring shows a video-source status for the MCTRL300 at all, with no receiving card (HARDWARE-DEPENDENT/UNVERIFIED).
- [ ] Recorded: whether the box locks with both RJ45 ports empty (HARDWARE-DEPENDENT/UNVERIFIED; the specification says nothing either way).

**Evidence:** the video, NovaLCT screenshots.

### MC-04 DVI or HDMI mode, colour format, range, audio

**Goal:** the Pi sends what an 8-bit RGB 4:4:4 DVI input takes, in full range.

**Expected, from the kernel's code (OFFICIALLY DOCUMENTED: Raspberry Pi kernel rpi-6.18.y, `drivers/gpu/drm/drm_edid.c`, `drivers/gpu/drm/display/drm_hdmi_state_helper.c` and `drivers/gpu/drm/vc4/vc4_hdmi.c`, https://github.com/raspberrypi/linux/tree/rpi-6.18.y):** the EDID alone decides DVI or HDMI mode; a passive cable or adapter does not. An EDID with no HDMI vendor-specific block is a DVI sink: RGB at 8 bits per channel, no infoframes, no audio, full range (0 to 255). An EDID with that block is an HDMI sink: at a CEA mode such as 1920 × 1080 at 60 Hz, "Broadcast RGB" Automatic gives **limited** range (16 to 235), which a DVI input that ignores the infoframe shows as grey blacks. A non-CEA mode (1920 × 1200, a custom width, a `wlr-randr` custom mode) goes out full range either way. An HDMI sink that advertises deep colour may also get more than 8 bits per channel (the Pi 5 allows up to 12), which the MCTRL300's 8-bit input does not take. The image's kernel is Raspberry Pi's 6.18.65 (`infra/player-image/README.md:538`).

1. `sudo cat $D/state > /tmp/drm-state.txt`, and fetch it. In the `HDMI-A-1` connector block read `broadcast_rgb`, `is_limited_range`, `max_requested_bpc`, `output_bpc`, `output_format`; in the CRTC block, the mode.
2. `sudo find $D/HDMI-A-1/infoframes -type f -exec sh -c 'echo "$1"; od -An -tx1 "$1"' _ {} \;` prints the infoframes the kernel last built. **These files are not proof of what is sent:** on the bench they still held the monitor's bytes, unchanged, after the cable moved to the MCTRL300 (a DVI sink). What the HDMI block sends is in its registers: `sudo grep -E 'SCHEDULER_CONTROL|RAM_PACKET_CONFIG' $D/hdmi0_regs`. Bit 0 of `HDMI_SCHEDULER_CONTROL` set is HDMI mode, clear is DVI; in `HDMI_RAM_PACKET_CONFIG`, bit 16 enables the packet RAM and bits 0 to 15 each enable one packet (OFFICIALLY DOCUMENTED: rpi-6.18.y `drivers/gpu/drm/vc4/vc4_regs.h:819`, `:862-866`; `vc4_hdmi.c:1602-1616`). `hdmi0_regs` is the HDMI0 port's block.
3. `cat /proc/asound/cards`.

- [ ] DVI EDID (MC-02): `output_format` RGB, `output_bpc` 8, `is_limited_range` n, no AVI infoframe. Pass.
- [ ] HDMI EDID: `output_bpc` above 8 is a **finding** (Major).
- [ ] HDMI EDID at a CEA mode: `is_limited_range` y is a **finding** (Major): the image has no way to set the range, and `wlr-randr` cannot set it. Then, only as a hand change on the test device: install `modetest` into the RAM overlay (`sudo apt-get update && sudo apt-get install --no-install-recommends libdrm-tests`, a download), `sudo systemctl stop tinnox-compositor` (the browser stops with it), `sudo modetest -M vc4 -c | grep HDMI-A` (the first column is the connector id), `sudo modetest -M vc4 -w <id>:"Broadcast RGB":1`, `sudo systemctl start tinnox-compositor`, then step 1 again. Setting the property needs the display to itself, hence the stop. Whether the value survives labwc's first commit is HARDWARE-DEPENDENT/UNVERIFIED (wlroots never writes it). Its effect on LEDs is MC-B3.
- [ ] Recorded: whether an HDMI audio card is listed. The MCTRL300's AUDIO input is analogue and the Pi 5 has no analogue output (OFFICIALLY DOCUMENTED: Raspberry Pi whitepaper "Choosing an audio option"); feeding it would need a USB audio device, and audio into the box is not tested this round.

**Evidence:** `drm-state.txt`, the infoframe dumps.

### MC-05 The pairing screen against the LED area

**Goal:** confirm a known gap: the pairing, waiting and unregistered screens fill the window, not the canvas, and ignore the content rectangle (`apps/player-web/src/styles.css:116-133`).

1. Before pairing (section 4), with the Pi on the box: take a screenshot `MC-05.png`.
2. Open it on the Mac and draw, or note, the rectangle 0,0 to 768,448: the part a 768 × 448 LED screen cropped from the box's top-left would show.

- [ ] Recorded: whether the pairing code is inside that rectangle, wholly, partly or not at all, and at what text height in pixels.
- Expected: not inside; the code is centred in the 1920 × 1080 window. A technician could then not pair the screen from the LEDs. See section 7, gap 2.

**Evidence:** `MC-05.png` with the rectangle marked.

### MC-06 Whole canvas equal to the mode

**Goal:** the player is pixel-exact when the canvas equals the output mode (scale 1; `packages/domain/src/geometry.ts:139-155`).

1. Canvas tab: preset Landscape 1920 × 1080, **Limit content to a rectangle inside the canvas** not ticked, **Rotation** None. **Save changes**, assign `MC grid 1920`, push.
2. Screenshot `MC-06.png`; on the Mac: `npx --prefix "$REPO" tsx compare.mts MC-06.png grid-1920x1080.png 0 0`.
3. Optional, a hand change: the diagnostics overlay (key `d`, `apps/player-web/src/index.ts:13-15`) is unreachable on the image because no key reaches the kiosk (`infra/player-image/recipe/config/tinnox-common.yaml:65`; the udev rule `/usr/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules`). To see it, mask the rule until reboot (`sudo ln -s /dev/null /etc/udev/rules.d/90-tinnox-kiosk-no-keys.rules`, `sudo udevadm control --reload`, unplug and replug a USB keyboard, `sudo systemctl restart tinnox-compositor`; unverified), press `d`, screenshot it. Do not press the keyboard's Power key: on the test build it powers the Pi off (`infra/player-image/recipe/config/tinnox-test.yaml:11`). It shows the manifest's canvas, content rectangle and rotation, but no window size or output mode (`apps/player-web/src/app.ts:995-1120`).

- [ ] The screenshot is 1920 × 1080; 0 differing pixels; 0 lit pixels outside. RUN LED still shows input.

**Evidence:** `MC-06.png`, the compare output.

### MC-07 An LED area inside a 1080p frame (the content rectangle)

**Goal:** the configuration a cropping sending box needs: a 1080p frame, the LED-sized area at the box's start coordinate, black elsewhere. Round 1 showed it by eye on a monitor (`docs/hardware-test-pi5-round-1.md` R3); this is the pixel check.

For each row: Canvas tab, **Width (px)** `1920`, **Height (px)** `1080`, tick **Limit content to a rectangle inside the canvas**, then **Left offset (px)**, **Top offset (px)**, **Content width (px)**, **Content height (px)** as given; **Save changes**, assign the playlist, push, wait for **In sync**, screenshot, compare (each `compare.mts` below runs as `npx --prefix "$REPO" tsx compare.mts ...` in `~/tinnox-mctrl300`).

| Case | Left, Top, width, height | Playlist | Compare |
|---|---|---|---|
| a | 0, 0, 768, 448 (PrecisionLuma S1) | `MC grid 768` | `compare.mts MC-07a.png grid-768x448.png 0 0` |
| b | 0, 0, 1376, 774 (PrecisionPro S1) | `MC grid 1376` | `compare.mts MC-07b.png grid-1376x774.png 0 0` |
| c | 64, 32, 768, 448 (an offset start, matched in MC-B2) | `MC grid 768` | `compare.mts MC-07c.png grid-768x448.png 64 32` |
| d | 0, 0, 768, 448 | `MC levels 768` | `compare.mts MC-07d.png levels-768x448.png 0 0` |

Then **eye check on a real sink:** move the cable to the monitor (the box cannot show it), set 1920 × 1080 with `wlr-randr` as in MC-01 if needed, and look at case a: the 1-pixel white border shows on all four sides, corners red, green, yellow, blue clockwise from top-left (red top-left, green top-right, yellow bottom-right, blue bottom-left). Move the cable back.

- [ ] Each case: 0 differing pixels, 0 lit pixels outside.
- [ ] The eye check agrees with the screenshot.

**Evidence:** the four screenshots and compare outputs, a phone photo of the monitor.

### MC-08 Canvas not equal to the mode (today's scaling)

**Goal:** document a known gap. The player contain-fits the canvas into the window, centred, scaling up as well as down (`packages/domain/src/geometry.ts:139-155`). Box edges are rounded to thousandths of a pixel, not to whole pixels (`apps/player-web/src/core/layout-boxes.ts:41-53`).

1. Canvas 768 × 448, rectangle not ticked, `MC grid 768`, push. Screenshot `MC-08.png`.

- [ ] Recorded as seen. Expected: scale min(1920/768, 1080/448) = 2.41; the grid drawn about 1851 × 1080, starting about 34 px from the left; 1-pixel lines blurred. A box that crops 768 × 448 from 0,0 would show the black left margin and the top-left of a magnified grid: wrong on LEDs. Not a defect of this round: it is why MC-07 exists. See section 7, gap 1.

**Evidence:** `MC-08.png`.

### MC-09 Rotation

**Goal:** a module mounted on its side, inside the 1080p frame, still pixel-exact.

1. Case a. Canvas preset Portrait 1080 × 1920, **Rotation** 90° clockwise, content rectangle **Left offset (px)** `0`, **Top offset (px)** `0`, **Content width (px)** `448`, **Content height (px)** `768`, `MC grid 448x768`. Push, screenshot `MC-09a.png`; `compare.mts MC-09a.png grid-448x768.png 1152 0 90`.
2. Case b, the area at the box's default start 0, 0. The same with **Top offset (px)** `1152`. Push, screenshot `MC-09b.png`; `compare.mts MC-09b.png grid-448x768.png 0 0 90`.

- [ ] Expected by the code (`packages/domain/src/geometry.ts:161-184`): the layout is turned 90° clockwise onto the 1920 × 1080 window, so canvas pixel (x, y) lands at window pixel (1919 − y, x). Case a lands at the **top right**, x 1152 to 1919, y 0 to 447; case b at the **top left**, x 0 to 767, y 0 to 447; both turned clockwise. Each: 0 differing pixels, 0 lit outside.
- [ ] Recorded: the start coordinate the box would need for each (1152, 0 and 0, 0).

**Evidence:** `MC-09a.png`, `MC-09b.png`, the compare outputs.

### MC-10 Changing the mode: NovaLCT, then `wlr-randr`

**Goal:** can the output mode follow the LED size, so the canvas can equal the mode without a content rectangle? This decides between two designs (section 7, gap 1).

**(a) The box's input resolution, set in NovaLCT.** NovaLCT's sending-card resolution is the image resolution saved in the sending card. After setting it, the guide has the operator switch the PC's display mode so the graphics card updates the sending card's information without replugging the DVI cable, and it says to set the sending card to the final DVI video's resolution when that differs from the configuring PC's (OFFICIALLY DOCUMENTED: NovaLCT V5.2.1, section 7.1.1.1, steps 2 to 4 and the note). That suggests the box's EDID changes, but the MCTRL300's documents and NovaLCT's manuals never say EDID: HARDWARE-DEPENDENT/UNVERIFIED, and this step tests it. The MCTRL300 has no front panel, so NovaLCT is the only way (the MCTRL660's "EDID Resolution" menu is on that model's own panel). Custom input goes up to 3840 wide (3840 × 600) or 3840 high (548 × 3840) at 60 Hz (specification V2.4.3); other copies give other limits (the MSD300 card's specification V2.2.0 says at most 1920 high).

1. Keep the 1920 × 1080 EDID from MC-02.
2. NovaLCT, Sending Card tab, Source Configuration: custom resolution 1376 × 774, 60 Hz, 8 bit; Send; save to the hardware. Note what NovaLCT says. (With a receiving card on the bench, stage B, NovaLCT says to send the Receiving Card tab's performance parameters again after any refresh-rate change.)
3. On the Pi: `cat $C/modes | head -3`. The Pi 5 notices a sink only through the hotplug line, with no polling (OFFICIALLY DOCUMENTED: rpi-6.18.y `vc4_hdmi.c` sets `DRM_CONNECTOR_POLL_HPD` for BCM2712), so a box that changes its EDID without pulsing that line goes unnoticed. If the list is unchanged after 30 s: `echo detect | sudo tee $C/status`, then read it again. If still unchanged: `sudo systemctl restart tinnox-compositor` (labwc probes again when it starts; the browser restarts with it). If still unchanged: pull and replug the cable.
4. `cat $C/edid > /tmp/mctrl300-1376.edid`, fetch and decode; `$K wlr-randr`; screenshot.
5. If the mode is now 1376 × 774: Canvas tab 1376 × 774, rectangle not ticked, `MC grid 1376`, push, screenshot `MC-10a.png`, `compare.mts MC-10a.png grid-1376x774.png 0 0`.
6. Restore 1920 × 1080 in NovaLCT, force the detect again, and check `wlr-randr` is back to 1920 × 1080.

- [ ] Recorded: did the EDID change; what made the Pi see it (by itself, `detect`, a compositor restart, a replug); did labwc switch mode by itself; did the player redraw at the new size with no restart; RUN LED throughout.

**(b) A mode forced at the Pi with `wlr-randr`.** labwc keeps no runtime mode: a hotplug, a compositor restart or a reboot returns to the EDID's preferred mode (OFFICIALLY DOCUMENTED: labwc 0.20.2 `reuseOutputMode` default `no`, https://raw.githubusercontent.com/labwc/labwc/0.20.2/docs/rc.xml.all). A custom mode is built as CVT without reduced blanking; at 1920 × 1080 at 60 Hz that is about 173 MHz, over single-link DVI's 165 MHz (OFFICIALLY DOCUMENTED: wlroots 0.20 `backend/drm/util.c`).

1. A listed mode other than the current one, if MC-02 found any: `$K wlr-randr --output HDMI-A-1 --mode <W>x<H>@<R>Hz`, with the refresh as `wlr-randr` lists it. Watch the RUN LED, screenshot.
2. A custom mode under 165 MHz: `$K wlr-randr --output HDMI-A-1 --custom-mode 1376x774@60`. Watch, screenshot.
3. `sudo systemctl restart tinnox-compositor` (the browser restarts with it) and `$K wlr-randr`.

- [ ] Recorded per step: does the box lock; does the player redraw at the new window size; after the restart the mode is the EDID's preferred one again.

**Evidence:** both EDIDs, `wlr-randr` outputs, screenshots, the RUN LED video.

### MC-11 Hotplug and power order

**Goal:** the player recovers from what happens on site, with no one touching it. Canvas 1920 × 1080 with content rectangle 0,0,768,448 and `MC grid 768` playing. For each case, note the time, then afterwards on the Pi:

```sh
journalctl -b --since -20min -u tinnox-compositor -u tinnox-browser -u tinnox-supervisor -u tinnox-watchdog-browser -u tinnox-watchdog-reboot --no-pager > /tmp/mc11.log
cat $C/status $C/dpms; $K wlr-randr; $K grim -o HDMI-A-1 /tmp/screen.png
```

and compare the screenshot as in MC-07a. Also watch the portal's Overview tab.

| Case | Do | Watch |
|---|---|---|
| a | Switch the MCTRL300 off for **10 minutes**, then on | Does `status` change (the box may hold the hotplug line or not)? RUN LED after power-on |
| b | Pull the DVI cable for **10 minutes**, then plug it in | labwc loses its only output. Does Chromium survive, and does the page keep reporting? |
| c | Box off; reboot the Pi (`sudo reboot`); 3 minutes later switch the box on | Does the compositor start with no sink (in QEMU, with no display, it restarted in a loop: `infra/player-image/README.md:699`), and once the box is on, is the output enabled at the right mode with the kiosk drawn on it (`wlr-randr`, the screenshot, the RUN LED)? |
| d | Pi and box on one power strip; switch the strip off for 10 s and on, three times | Which mode the Pi picks each time; whether the EDID was read (Raspberry Pi warns that a Pi booting faster than its display may read none: whitepaper RP-004341, "EDID problems") |

Why 10 minutes in a and b: the supervisor restarts the browser after 60 s with no alive report from the page, and the device after three browser restarts in 10 minutes (`apps/player-supervisor/src/watchdog.ts:31-37`); the page reports every 10 s (`packages/player-state/src/alive-route.ts:20`) from a page timer (`apps/player-web/src/platform/device-platform.ts:116-122`). Chromium is started without flags against background throttling (`infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/kiosk-browser`), and Chromium throttles hidden pages hard after 5 minutes. labwc 0.20.2 never tells a window it is suspended, so whether Chromium treats the page as hidden with no output is HARDWARE-DEPENDENT/UNVERIFIED. labwc 0.20.2 keeps a window whose output goes and puts it back when the output returns (OFFICIALLY DOCUMENTED: labwc 0.20.2 `src/output.c`, `src/view.c`). The browser restart at 03:30 (MC-13) must not fall inside a case.

- [ ] Each case: Pass, Marginal or Fail by the recovery levels of section 0; seconds from the event to the pattern on the screenshot; any watchdog restart in the journal.
- [ ] Case c or d leaves the Pi on a wrong mode or no output: a finding. Only then, as a hand change on the test device, add `video=HDMI-A-1:1920x1080@60D` to the end of the one line of `cmdline.txt` and repeat the case: `sudo mount -o remount,rw /boot/firmware`, `sudo sed -i '1s/$/ video=HDMI-A-1:1920x1080@60D/' /boot/firmware/cmdline.txt`, `cat /boot/firmware/cmdline.txt`, `sudo reboot` (`infra/player-image/README.md:665`). The image's build check allows only listed words on the command line, so it refuses this one (and `drm.edid_firmware=`) in a shipped image (`infra/player-image/recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline:43-65`); nothing checks it at run time. Remove it afterwards: remount as before, `sudo sed -i 's/ video=HDMI-A-1:1920x1080@60D//' /boot/firmware/cmdline.txt`, reboot.

**Evidence:** `mc11.log` per case, screenshots, times.

### MC-12 A monitor on the second port

**Goal:** what happens if a technician plugs a monitor into the free port of a player that feeds a box.

1. Box on HDMI0, the monitor on **HDMI1** (`HDMI-A-2`). `sudo reboot`.
2. `$K wlr-randr`; `$K grim -o HDMI-A-1 /tmp/a.png`; `$K grim -o HDMI-A-2 /tmp/b.png`.
3. Unplug the monitor; repeat step 2 for HDMI-A-1.

- [ ] Recorded: both outputs enabled or not, their modes and positions, which output shows the player and what the other shows, and whether the player moves back to the box after the monitor goes. A player that lands on the monitor and leaves the box's output (`HDMI-A-1`) without it is a finding (Major). Nothing on stage A shows what the box would put on LEDs; the screenshot of `HDMI-A-1` stands in.

**Evidence:** the `wlr-randr` outputs, both screenshots.

### MC-13 Soak, 8 hours

Canvas 1920 × 1080 with content rectangle 0,0,768,448, and `MC soak` (`grid-768x448.png` and `levels-768x448.png`, 10 s each). Leave the Pi on the box for 8 hours. If it crosses 03:30 local time, the browser restarts at the nightly timer (`infra/player-image/README.md:811`); that one restart is expected. Every hour, or at the start and the end:

```sh
date; vcgencmd measure_temp; vcgencmd get_throttled; cat $C/status $C/dpms; free -m | awk '/Mem:/ {print $3}'
```

- [ ] At the end: the pattern still on the screenshot (compare as MC-07a for the grid), RUN LED showing input, the portal **In sync**, no watchdog restart in the journal other than the nightly one, `throttled=0x0` throughout, memory roughly level.

**Evidence:** the log lines, the final screenshot, the journal of the run.

### MC-B1 [B] The box forwards video

Connect MCTRL300 OUT1 to the receiving card, power the card (no module yet).

- [ ] With the Pi's signal: the card's Running LED blinks once a second ("normal, with a video source"; MRV208-1 specification; other cards differ), and its red power LED is on.
- [ ] Recorded: the Running LED with the DVI cable pulled for 30 s. Either "once a second" (the box keeps sending its Prestore Screen picture) or "3 times every 0.5 s" (Ethernet normal, no video) is possible; which one is HARDWARE-DEPENDENT/UNVERIFIED. "Once every 3 s" (Ethernet abnormal) at any time is a fault in the link.

### MC-B2 [B] Start-position crop and the panel edges

Connect the module, load its configuration in NovaLCT (supplier file, or Smart Settings), and configure a screen of the module's size (for example 64 × 32) at start coordinate 0, 0.

1. CMS: canvas 1920 × 1080, content rectangle 0, 0, module width, module height, the grid at the module's size (for example `grid-64x32.png`).
2. Then NovaLCT start coordinate 64, 32 and the CMS content rectangle at 64, 32 too.
3. Then canvas 1920 × 1080 with no content rectangle and `grid-1920x1080.png` (expected: only its top-left corner on the module).

- [ ] Steps 1 and 2: the white border lit on all four edges of the module, no row or column missing or doubled, corners red, green, yellow, blue clockwise from top-left (red top-left, green top-right, yellow bottom-right, blue bottom-left) (the Adafruit panel swaps green and blue unless corrected). PRV-05 on hardware, H2.
- [ ] Step 3: recorded as seen.

### MC-B3 [B] Black level and colour

`levels` at the module's size in the content rectangle; the same pattern on the monitor (MC-07d set-up) beside it.

- [ ] Recorded: which near-black bands (0, 4, 8, 16, 32) are distinguishable from 0 and which near-white bands (223 to 255) from 255, on the module and on the monitor. Expected with full range: 0 black and the steps distinguishable as far as the module's gamma and grey depth allow (HARDWARE-DEPENDENT/UNVERIFIED). Grey blacks, or 235 to 255 looking the same, mean a range mismatch: compare with MC-04. If MC-04 set Broadcast RGB by hand, repeat with and without it. H6.

### MC-B4 [B] Signal loss and Prestore Screen

1. In NovaLCT, Settings, Prestore Screen: note the current choice for no DVI signal (black, last frame or a stored picture), the start-up picture and its duration, and the separate choice for a disconnected Ethernet cable (OFFICIALLY DOCUMENTED: NovaLCT V5.3.0, section 8.3; it shows only on LED output, so stage A sees it at most as the RUN LED's fast "start-up image" state).
2. Pull the DVI cable for 30 s, then replug. Then `sudo reboot` the Pi and watch the module from shutdown to the pattern.

- [ ] Recorded: what the module shows with no signal, and during the Pi's boot (black, firmware or kernel text, labwc's empty output); the module returns to the pattern with no touch. H9.

### MC-B5 [B] Playback and report against reality

A playlist of the grid, the levels and a short H.264 MP4 at the module's size; 30 minutes.

- [ ] Items change at their boundaries with no visible tearing (by eye); at three spot checks the portal's active item is the one on the module. H5 and H10, checked by a person.

## 6. Results

**Versions** (from section 2.4):

| Item | Value |
|---|---|
| Image build (variant, commit or build date) | Test build of `b5725bd` (this branch, clean), built on the Mac 2026-12-10 22:56 with `TINNOX_FILE_HOST=https://player-releases.test.tinnox-one.com.au` and `TINNOX_WIFI_FILE=none`; Wi-Fi from `tinnox-setup.txt`. Factory release `b5725bdfff13`, sequence 1 (`/opt/tinnox/factory/release.json`) |
| Pi host name and the HDMI port used (`card1-HDMI-A-1` or other) | `tinnox-player`; HDMI0, `card1-HDMI-A-1` (the port beside USB-C power). The cable was first in HDMI1 by mistake, which the kernel calls `HDMI-A-2`; moved with the Pi running, the pairing page followed to `HDMI-A-1` with no restart |
| OS, kernel, labwc, Chromium | Debian 13 (trixie); `6.18.65+rpt-rpi-2712`; labwc `0.20.2-1~bpo13+1`; Chromium `1:156.0.8078.129-1~deb13u1+rpt1`; grim `1.4.0`, wlr-randr `0.4.1` |
| Firmware and bootloader (`vcgencmd`) | Firmware 2026/05/11 12:20:02, version `66f33f7e`; bootloader 2026/05/11 12:20:02 |
| Player release (portal, screen Overview tab) | Factory release `b5725bdfff13` (from the device); the portal's view: see section 4's result |
| NovaLCT version | V5.9.4 (2026-12-11), in a Windows 11 Pro on Arm VM (26H2, VMware Fusion 25.0.0) on the Mac; COM3 through Silicon Labs' CP210x Universal Windows Driver 11.6.0.420 (section 2.3) |
| MCTRL300 firmware / hardware version | Not read: NovaLCT without the advanced login showed only "MCTRL300" on COM3 and a serial number beginning 200221003000. The EDID's own date is week 16 of 2013 (MC-02) |
| Cable or adapter used | Micro-HDMI to HDMI cable plus a passive HDMI to DVI-D adapter with no markings; the same cable without the adapter to the monitor |
| EDID: preferred mode, DVI or HDMI (MC-02) | **1440 × 900 at 60 Hz** (89.76 MHz), DVI: 128 bytes, no CTA-861 extension. No 1920 × 1080 mode listed |
| Stage B: receiving card model and firmware, module, configuration file | A borrowed TINNOX cabinet, 128 × 128 pixels, its receiving card inside (model not yet read off its label; the card reported 4.20 V), configuration already on it. NovaLCT Monitoring, read without login: screen "COM3-Screen1" of **two cells side by side, 256 × 128**: port 1 at 0,0, 128 × 128, card **Normal** (this cabinet); port 2 at 128,0, 128 × 128, card **Fault** (nothing connected). Who configured the box, and when, is unknown |

**Checks:**

| Check | Result | Notes |
|---|---|---|
| Set-up, sections 2 and 3 | Pass, with corrections | The build needed `TINNOX_FILE_HOST` (now in 2.2). Section 3's scripts ran as written: eight PNGs, and the self-compare printed 0 and 0. The rotation path of `compare.mts` was checked on a 90° clockwise turn made by macOS `sips -r 90` of `grid-448x768.png`: 0 and 0. debugfs was already mounted, and `D=/sys/kernel/debug/dri/1` holds `HDMI-A-1`. Added on the bench: `grid-1440x900.png` (the grid at the box's mode, MC-02) |
| MC-01 Reference on the monitor | Pass | Dell AW2723DF, preferred 2560 × 1440 at 59.951 Hz; set by hand to 1920 × 1080 at 60.000 Hz with `wlr-randr`. `connected`, `On`. The pairing page full screen, no cursor or bar, by eye and on `MC-01.png` (1920 × 1080). Reference read while there: RGB, 8 bpc, full range (`is_limited_range=n`) and an AVI infoframe with VIC 0 and Q = full: the kernel did not treat the mode it was given as a CEA mode, so the plan's "limited at a CEA mode" was not exercised (`drm-state-monitor.txt`, `infoframes-monitor.txt`). The page's background is RGB 6,10,9, not 0,0,0. Evidence: `MC-01.png`, `MC-01-wlr-randr.txt`, `monitor.edid` |
| MC-02 EDID and mode | **Fail against the plan's expectation; finding** | `connected`, 128-byte EDID, checksum good. Manufacturer `NOV`, product 0x0405, name "MARS DISPLAY", serial text "NOVASTARM3", week 16 of 2013, EDID 1.3, digital. **Preferred 1440 × 900 at 60.000 Hz**, 89.76 MHz, total 1600 × 935. Range limits 48 to 123 Hz, 28 to 200 kHz, pixel clock up to 170 MHz. Established modes only besides it: 720 × 400 at 70; 640 × 480 at 60, 67, 72, 75; 800 × 600 at 56, 60, 72, 75; 832 × 624 at 75; 1024 × 768 at 60, 70, 75. No standard timings, **no CTA-861 extension, so no HDMI vendor-specific block and no deep colour**. The Pi took 1440 × 900 at 60 Hz by itself (`wlr-randr`: preferred, current). The plan expected 1920 × 1080 from the V2.4.0 change history; this unit presents 1440 × 900, so either its firmware predates V2.4.0 or it was configured before (unknown until NovaLCT reads it). Evidence: `mctrl300.edid`, `mctrl300.edid.hex`, `mctrl300.edid.txt`, `MC-02-pi.txt` |
| MC-03 Signal lock | RUN LED part: Pass. NovaLCT part: Partial: Monitoring read; the Sending Card page needs the advanced login (section 2.3) | Counted by the tester over a timer: with the Pi's 1440 × 900 signal 10 to 12 blinks in 5 s (about 2 a second); with no input 5 in 10 s (once in 2 s). Revision 2.1.0's "about twice a second" with input matches; V2.4.3's "4 times a second" does not; both give the no-input rate. No start-up-image state seen. Locks with both RJ45 ports empty. NovaLCT Monitoring at about 20:00 on 2026-12-11 showed the sending card's **Source Signal: Abnormal**, the Pi's state at that time was not checked (it was rebooted at about 21:23); not read again with the Pi's signal. Pulled for about 10 s and replugged: fast again, and the Pi was back on `HDMI-A-1` at 1440 × 900 with the pairing page, no compositor or browser restart in the journal (`MC-03-pi.txt`, `MC-03-after-replug.png`). Before the cable reached the box (it was on the monitor's side by mistake), a forced-on output (`echo on > $C/status`, a hand change) at 1024 × 768 and then a 1920 × 1080 custom mode left RUN at once in 2 s: no cable, no lock, as it should be (`MC-02-forced-on.txt`) |
| MC-04 Mode, format, range | Pass | `broadcast_rgb=Automatic`, `is_limited_range=n`, `max_requested_bpc=8`, `output_bpc=8`, `output_format=RGB`, TMDS 89.76 MHz. DVI mode in the hardware: `HDMI_SCHEDULER_CONTROL = 0x000cb008` (bit 0, `MODE_HDMI`, clear) and `HDMI_RAM_PACKET_CONFIG = 0x00010000` (no packet enabled), so no infoframe is sent. The debugfs infoframe files still held the monitor's bytes (step 2 corrected). ALSA lists `vc4hdmi0` and `vc4hdmi1` whatever the sink; the ELD says "no CEA EDID Timing Extension block present". Evidence: `drm-state.txt`, `MC-04.txt`, `hdmi0_regs.txt` |
| MC-05 Pairing screen | Confirmed gap (section 7, gap 2) | At 1440 × 900, the code is drawn at rows 418 to 509 (92 px high) and columns 307 to 1119. A 768 × 448 area at 0,0 holds only rows 418 to 447 of its left half: **partly, unreadable**. Under a 1920 × 1080 mode it would sit further out still. Evidence: `MC-05.png`, `MC-05-marked.png` (the area in magenta) |
| Section 4, pairing and playlists | Pass | Done from the portal on 2026-12-11 by Claude in the app's browser, signed in by the tester. The patterns were uploaded as `MC-grid-1440x900.png`, `MC-grid-1376x774.png`, `MC-grid-768x448.png`, `MC-grid-448x768.png`, `MC-levels-768x448.png`, `MC-grid-1920x1080.png`: the browser pane cannot pick local files, so the same generator ran in the page and its PNGs were read back pixel for pixel before upload (0 differing). Screen `MCTRL300 bench`, canvas **1440 × 900** (the box's mode, not the plan's preset), paired with the code read from `grim`. Playlists `MC grid 1440` (new, for MC-06), `MC grid 1376`, `MC grid 768`, `MC levels 768`, `MC grid 448x768`, `MC soak`, fit Contain from the screen default. **In sync** within a minute of the first push |
| MC-06 Canvas equal to mode | Marginal | Run at the box's mode: canvas 1440 × 900, `MC grid 1440`. 1440 × 900 screenshot; 6466 differing pixels, largest difference 2; 0 lit outside. The differences are a one-pixel smear right and down at 1 or 2 levels: the bottom row and right column of the white border read 254, the black column after each grid line and after the left border reads 1 (`diffstat.mts`, `where.mts`). Geometry is right; it is not scale 1 to the last level. RUN fast throughout. Evidence: `MC-06.png`, `MC-06.compare.txt` |
| MC-07 a b c d Content rectangle | Marginal (all four) | Frame 1440 × 900, not 1920 × 1080 (MC-02). a: 0,0,768,448 `MC grid 768`: 2457 differing, largest 2, **1216 lit outside at level 1** (row 448 and column 768, the smear's spill; repeated exactly later in `MC-11-base.png`). b: 0,0,1376,774 `MC grid 1376`: 5359 differing, largest 2, 0 outside. c: 64,32,768,448: 2748 differing, largest 2, 768 outside at level 1 (row 480). d: 0,0,768,448 `MC levels 768`: 1566 differing, largest 2, 1872 outside at level 1, including row 480 from case c: **pixels outside the content area are not always repainted** when the layout changes. Every edge and corner is where the plan puts it. Eye check on the monitor: not yet run (needs the tester, morning of 2026-12-11). Evidence: `MC-07a.png` to `MC-07d.png`, their `.compare.txt`, `outside-summary.txt` |
| MC-08 Canvas not equal to mode | Recorded, as expected (gap 1) | Canvas 768 × 448, no rectangle, at the 1440 × 900 mode: scale min(1440/768, 900/448) = 1.875; the grid is drawn 1440 × 841 at y 30 to 870 (expected 1440 × 840 at y 30), 131 colours where the source has 7: blurred. A crop of 768 × 448 at 0,0 would show 30 black rows and a magnified top-left. Evidence: `MC-08.png`, `MC-08.bbox.txt` |
| MC-09 a b Rotation | Marginal (both); geometry Pass | Adapted to the mode: canvas **900 × 1440** (the plan's 1080 × 1920 would be scaled by 0.75 into 1440 × 900), Rotation 90° clockwise, rectangle 448 × 768. a: at 0,0, lands at **top right**, x 672 to 1439, y 0 to 447, turned clockwise: `compare.mts MC-09a.png grid-448x768.png 672 0 90`: 2905 differing, largest 2, 768 outside at level 1. b: top offset **672** (= 1440 − 768), lands at **top left**, x 0 to 767, y 0 to 447: 3403 differing, largest 2, 1216 outside at level 1. Start coordinates the box would need: 672, 0 and 0, 0. Evidence: `MC-09a.png`, `MC-09b.png`, `MC-09b-later.png`, compare outputs |
| MC-10a NovaLCT input resolution | Not run: blocked by NovaLCT's advanced login | NovaLCT now runs (section 2.3), but the Sending Card page, which holds the input resolution, needs the advanced login, and the default password from NovaLCT's manual was rejected. Nothing was written to the box; it was not reset, which would also wipe the configuration under test. Needs the password from whoever set up the box |
| MC-10b `wlr-randr` modes | Pass | From 00:24:11 on 2026-12-11, RUN watched by the tester. (1) `--mode 1024x768@60.004002Hz`, a listed mode: current within 5 s, RUN fast, the player redrew at once with no restart, contain-scaled (the 768 × 448 area drawn 546 × 320 at y 64, blurred). (2) `--custom-mode 1376x774@60`: 86.25 MHz, inside single-link DVI; RUN fast; redrew, scale 0.86 (area at x 69 to 729, y 0 to 385). (3) `systemctl restart tinnox-compositor`: labwc back at the EDID's 1440 × 900 within 3 s, RUN fast, the pattern back and matching the baseline. The 1920 × 1080 custom mode (173 MHz) was not sent to the box: it is above the EDID's 170 MHz limit. Evidence: `MC-10b.txt`, `MC-10b-1.png` to `MC-10b-3.png`, `MC-10b-3-later.png` |
| MC-11 a b c d Hotplug and power | Pending: needs the tester (box power, cable, power strip), morning of 2026-12-11 | Baseline before the cases: `MC-11-base.png`, identical to MC-07a |
| MC-12 Second port | Not run: no second micro-HDMI cable on the bench | |
| MC-13 Soak 8 h | Pass by the logs; RUN LED and the portal's **In sync** at the end still to be read by the tester | Run 2026-12-11 00:32 to 08:42 (8 h 10 min), canvas 1440 × 900, rectangle 0,0,768,448, `MC soak`. All 50 log lines (every 10 min, `/tmp/soak/soak.log`, journal tag `mc13`): `throttled=0x0`, `connected`, `On`, 1440 × 900; 45.5 to 48.8 °C. Memory used 652 MB at the start, 631 MB just after the 03:30 browser restart, 677 MB at the end: about 2 MB an hour, roughly level. No reboot (uptime unbroken, every Mac poll answered, no Wi-Fi outage in the window). The journal has one browser restart, the nightly one at 03:30:06 (`tinnox-browser-nightly`), and the player was `playing` again 12 s later; `NRestarts=0` on every `tinnox-*` unit, no watchdog restart, no supervisor error after 00:33. All 17 half-hourly screenshots (`soak/0032.png` to `soak/0832.png`) match one of the two items at 0,0: grid 3342 differing, levels 1566 (336 at 03:32), largest difference 2 in every case; lit pixels outside 1216 before the restart, 1104 after. The portal check needs the tester's sign-in, which had expired. Evidence: `soak-mac.log`, `soak/soak.log`, `soak/compare-all.txt`, the screenshots |
| MC-B1 [B] The box forwards video | Video forwarded: Pass; the card's LED code recorded. DVI pull: Not run | Run 2026-12-11 from 21:23, the borrowed cabinet on OUT 1, the Pi at 1440 × 900 playing `MC soak` (rectangle 0,0,768,448). The cabinet showed the top-left 128 × 128 of the Pi's picture at once (photo `MC-B-first-light.jpg`, the Pi's own `MC-B-first-light-pi.png`). RUN fast, the same rate as in MC-03. The cabinet card's running LED blinked 2 to 3 times a second with the picture showing, counted by the tester: not the MRV208-1's "once a second", so the MRV208-1 code table does not apply to this card; its own table needs the card's model. The DVI pull of this check was not run (the tester asked to leave cable and power tests for later) |
| MC-B2 [B] Crop and panel edges | Step 3: Pass on LEDs. Step 1: geometry Pass on LEDs, Marginal on the Pi; one corner's colour to check by eye. Step 2: Not run | No screen was configured in NovaLCT: the box already held the two-cell layout (versions table), so the module's size is 128 × 128 at start 0, 0. Run at the box's mode, canvas 1440 × 900 (MC-02). **Step 3**, a picture larger than the module, run as MC-B1's set-up (`MC soak`, rectangle 0,0,768,448; not the plan's whole-frame `grid-1920x1080.png`): the 768 × 448 grid put exactly its top-left 128 × 128 on the cabinet: the white border on the top and left edges, the red corner at top-left, 8 × 8 cells of 16 × 16 LEDs each, no border on the right or bottom (`MC-B-first-light.jpg`). So the box crops from 0,0, unflipped and unturned. **Step 1**: rectangle 0,0,128,128 and `MC-grid-128x128.png` (`LED grid 128`): on the Pi 465 differing, largest 2, 256 lit at level 1 just past the right and bottom edges (MC-07's spill) (`MC-B2-grid128-pi.png`, `MC-B2-grid128.compare.txt`); on the cabinet (tester's photo, 2026-12-12, `MC-B2-grid128-photo.jpg`): the white border lit on all four edges, 8 × 8 cells with no row or column missing or doubled, red at top-left, green at top-right, blue at bottom-left, so no flip or turn. The bottom-right corner, yellow in the file, looks yellow-green on the photo, and the white lines look slightly blue: a phone's white balance or the cabinet's colour, which MC-B3 settles by eye. **Step 2**, start coordinate 64, 32, needs the advanced login |
| MC-B3 [B] Black level and colour | Not run: needs the tester's eye on the cabinet | `MC-levels-128x128.png` played in MC-B5 and matched on the Pi (largest difference 2), but nobody looked at the cabinet while it showed. On the first-light photo, the grid's grey lines (level 96) look almost as bright as its white border (255): a phone photo, so not a measurement; MC-B3 settles it |
| MC-B4 [B] Signal loss, Prestore Screen | Partial | Seen once, not set up as the check: with the cabinet and box on, before the Pi's signal reached the box (the Pi was rebooted at about 21:23; its output before that was not checked), the **whole cabinet was lit a uniform warm white** (photo `MC-B-before-signal.jpg`; whether the box or the card sets it was not read), and NovaLCT had reported Source Signal: Abnormal at about 20:00. So this box's no-signal picture, as configured, looks like a warm white field, not black. On a real wall that would likely mean a bright screen whenever there is no input; the DVI pull and the reboot that would confirm it were not run, and the current was not measured. The Prestore Screen settings themselves were not read (advanced login) |
| MC-B5 [B] Playback against reality | Marginal on the Pi's side, 90 min (largest difference 2, as MC-06). H10: recorded, up to about 20 s behind (issues). Tearing by eye: Not run | Canvas 1440 × 900, rectangle 0,0,128,128, fit Contain. `LED mix 128`, a 1:35 loop: `MC-grid-128x128.png`, `MC-levels-128x128.png`, `MC-photo-128x128.jpg` (10 s each), `MC-photo-1920x1080.jpg` (10 s), `MC-video-128x128.mp4` (H.264, 128 × 128, 10 s), `TINNOX-FINAL-1080p.mp4` (1920 × 1080, 44.8 s). Run unattended 2026-12-11 22:42 to 2026-12-12 00:12. **The screen**: 919 `grim` samples, every 5 to 8 s (mostly 6), classified against the sources (`analyze.mts`); the Pi answered every time, and every sample but one (23:43:45, a nearly black frame of the 1080p video) matched a source. Grid and levels: largest difference 2 in every sample (91 grid samples, 103 levels samples). The 128 × 128 photo: mean difference 2.3 against an sRGB-converted decode (issues, colour profile). The 1920 × 1080 photo and video under Contain: exactly 128 × 72 at y 28 to 99 in every sample. **No pixel lit outside the rectangle** in any sample, besides MC-07's level-1 spill on row and column 128. The 13 all-black samples are all at the end of the 1080p video, whose last 0.8 s are black in the file itself. **Item changes**, from 3391 captures of the 130 × 130 corner at about 34 a second for 100 s: images 10.0 s each, the 128 × 128 video 10.16 s, the 1080p video 43.9 s plus its own 0.8 s of black; no added black between items at that resolution. A 56 ms black flash 12.5 s into the 1080p video is in the file too (checked frame by frame on the Mac). **Pi**: no restart of the browser, the supervisor or the Pi; `throttled=0x0` throughout; 49.4 to 58.7 °C; memory used 728 to 995 MB, rising and falling with no trend; output 1440 × 900 throughout. **H10, the portal's Active item** (read every second from the screen page, 229 changes): it always named the item the Pi was showing or had shown in the 25 s before; at the 5 to 8 s resolution of the samples, 6 to 11 s behind at the median and up to about 17 to 23 s; 91 of its 229 changes jumped over a 10 s item, so a short item may never appear there. **Cover**, set as the screen's default fit for 3 min from 00:13: the 1920 × 1080 photo and video filled the 128 × 128 area, cropped equally left and right; the 128 × 128 items were unchanged. **The LEDs**: after the rectangle was fixed, the tester reported in chat that the cabinet showed the whole 4K video (`TINNOX-FINAL.mp4`, Contain; the Pi drew it at x 0 to 127, y 28 to 99 from 22:04:11, `MC-B5-video4k-rect-pi.png`); not photographed. The run itself was not watched, so tearing or flicker by eye is not judged. Evidence: `stageb-run/run.log`, `stageb-run/vitals.log`, `stageb-run/burst-runs.txt`, `stageb-run/h10.txt`, the samples, `stageb-run/cover-*-crop.png` |

**The MCTRL300's EDID** (MC-02, `xxd -g1`), kept for later rounds:

```
00000000: 00 ff ff ff ff ff ff 00 39 f6 05 04 30 00 45 69
00000010: 10 17 01 03 81 1e 17 aa ea c1 e5 a3 57 4e 9c 23
00000020: 1d 50 54 bf ee 00 01 01 01 01 01 01 01 01 01 01
00000030: 01 01 01 01 01 01 10 23 a0 a0 50 84 23 30 30 20
00000040: 36 00 cb 28 11 00 00 18 00 00 00 ff 00 4e 4f 56
00000050: 41 53 54 41 52 4d 33 00 00 00 00 00 00 fc 00 4d
00000060: 41 52 53 20 44 49 53 50 4c 41 59 00 00 00 00 fd
00000070: 00 30 7b 1c c8 11 00 0a 20 20 20 20 20 20 00 5b
```

**Issues found:** one line each: check reference, what happened, severity (Blocker, Major, Minor or Cosmetic, as defined at the top of `docs/manual-test-plan.md`; Observation for behaviour that is correct but worth knowing).

- MC-02: the MCTRL300 presents 1440 × 900 at 60 Hz as its only wide mode, and no 1920 × 1080. With no mode setting in the image (gap 4), a player on this box runs at 1440 × 900, so a canvas set to the plan's 1920 × 1080 frame is scaled by 0.75, never pixel-exact, with nothing on the portal to say so (gap 3). Major for LED installs; the box's input resolution is set in NovaLCT (MC-10a, not run).
- MC-05: the pairing code is outside a 768 × 448 LED area at the box's top-left (gap 2, as expected). Major for pairing on site.
- MC-01, MC-05: the pairing and waiting pages' background is RGB 6,10,9, not black: on LEDs a faint glow around the LED area's unused part. Cosmetic.
- MC-06, MC-07, MC-09: images drawn at scale 1 are not exact: a one-pixel smear right and down of 1 or 2 levels, and with a content rectangle the row and column just past its right and bottom edges are lit at level 1. Pixels outside the content area that a previous layout lit are not always cleared (MC-07d kept MC-07c's row 480). Invisible on a monitor; on LEDs level 1 sits below most panels' first visible step, but a box that crops exactly the area takes none of it. Cause not traced (Chromium's compositing or the image layer's sampling; `apps/player-web/src/styles.css` draws the layers). Minor.
- MC-B, pairing on LEDs (gap 2, now on hardware): the player was revoked in the portal and paired again on 2026-12-11. The revoked page ("This player was unregistered", with a **Reset this player** button) and then the pairing code are drawn in the middle of the 1440 × 900 picture, wholly outside the cabinet's 128 × 128 corner, which on the Pi's screenshots holds only the page background (RGB 6,10,9; no photo of the cabinet was taken) (`MC-B-pairing-pi.png`, `MC-B-pairing-box-pi.png`). The tester's Tab and Enter on a USB keyboard did not press the button (a text selection appeared, no reset); the image is meant to keep keys from the kiosk (the udev rule of MC-06 step 3), not traced further. The cable was moved to the reference monitor (the Dell of MC-01) to see the page, and with no mouse at hand one click was sent from SSH through a temporary uinput pointer (hand changes, below). On site this means a revoked or reset player on an LED wall that shows only a corner of the output cannot be seen, and its button cannot be pressed without a monitor and a pointer at the player. Pairing at staging on a monitor is already decided (DEC-46 E; CMS-86 adds a top-left code); new here is that recovering a revoked player needs a pointer, which neither covers. Major for LED installs.
- MC-B, canvas against content rectangle: asked to "set it to 128 × 128", the tester set the canvas to 128 × 128 instead of the rectangle. The player contain-fitted that canvas into the 1440 × 900 window (gap 1): the video landed at x 270 to 1170, y 197 to 703, and the cabinet stayed black. The portal gave no warning, since it does not know the output size (gap 3). The tester's next try had the right canvas but offsets 128, 128: one cabinet right and one down, outside both cells the box maps. A first-time user can easily make this mistake; CMS-87's LED wall preset is meant to remove it and has not yet been seen on LEDs (it needs the next player release). Major.
- MC-B, a pushed change of layout waits for the playing item: the new rectangle was active at 22:03:42 but drawn only at 22:04:11, when the 45 s video ended. With a long video a push looks as if it failed. Minor.
- MC-B, the log: each time a video element drops a media stream early (the player's probe after a download, a video being replaced), the supervisor logs `request_failed` and a `GET` with route `refused`, status 500, code `internal`. No 500 is sent: the 206 headers and part of the body went out, and the socket is destroyed after the client left. The catch-all in `apps/player-supervisor/src/server.ts:270-275` labels any error after the headers that way, hiding the real route (`media_element_read`); the stream rejects in `apps/player-supervisor/src/reply.ts:90` (`pipeline`, Node's `ERR_STREAM_PREMATURE_CLOSE`). Traced by reading the code; the same on `b5725bd` and `main`. Playback was not affected. Minor (misleading log, and needless journal writes on the Pi's microSD card).
- MC-B5, H10: the portal's Active item runs up to about 20 s behind the screen and skips short items, as expected from its 5 s refresh and the player's report interval. Right for "is it playing", not for "what is on the wall now". Observation.
- MC-B, photos with a colour profile: the test photos carry a Display P3 profile, and Chromium converts them to sRGB before they reach the box, so the pixels differ from the file's raw values (mean difference 18 levels against an unconverted decode, 2 against an sRGB-converted one). Correct browser behaviour, but the LED path has no colour management after the player: content for LED walls should be made in sRGB. Observation.
- MC-B4, the no-signal picture: this box and cabinet showed a warm white field before the Pi's signal arrived, not black. On a wall, likely a bright screen whenever the player is off or its cable is out (a pull and a Pi reboot not yet tried). Set in NovaLCT (Prestore Screen or the card's settings) by the installer; a step for `docs/led-install-runbook.md`. Major for LED installs, a setting, not code.
- Bench, not the player: the Pi's Wi-Fi stopped answering the Mac for 20 to 60 s four times in an hour (23:57, 00:06, 00:10, 00:13 and 00:26 on 2026-12-11, `wifi-outages.txt`), with no disconnect in the Pi's journal; the portal showed reports late, never stale. Signal −63 dBm. Not investigated further.

**Hand changes made to the test device:** one line each, and whether it was undone.

- MC-01: `wlr-randr --mode 1920x1080@60.000000Hz` on the monitor. Undone by the hotplug to the box.
- MC-02 (cable not yet at the box): `echo on > $C/status`, then `wlr-randr --custom-mode 1920x1080@60` (CVT, 173 MHz), then `echo off` and `echo detect`. Undone: `detect` returns the connector to hotplug detection; the box's own mode was then taken from its EDID.
- MC-B, 2026-12-11: to press the revoked page's **Reset this player** with no mouse, one left click at 50 % across and 59.6 % down the screen was sent through a temporary uinput pointer created over SSH (`uclick.py`, run as root, device removed at once). Nothing persists.
- MC-B, in the portal: the player was revoked and paired again (a new device credential on the same screen `MCTRL300 bench`); the canvas got the rectangle 0,0,128,128 and playlists `LED grid 128` and `LED mix 128` were added. Not undone: the bench screen keeps them.

**Corrections to this plan found on the bench** (made in place above):

- 2.2: `build.sh test` also needs `TINNOX_FILE_HOST`; the Wi-Fi can come from `tinnox-setup.txt`.
- 2.4: a new card has a new host key; `$D` is readable by root only.
- MC-02: `edid-decode` is not in Homebrew.
- MC-04 step 2: the debugfs infoframe files keep the last bytes built and are not what is sent; read `hdmi0_regs`.
- MC-02 expected 1920 × 1080; the unit gave 1440 × 900. MC-06, the frame of MC-07, MC-09 (canvas 900 × 1440, case b top offset 672) and MC-11 and MC-13 are run at the box's mode, 1440 × 900; `grid-1440x900.png` was added for MC-06.
- Section 4: in the app's browser, files are uploaded by generating the PNGs in the page; a tester at the portal uploads the files of section 3 as written.
- MC-11 and the eye check of MC-07 come after MC-13 this time: the tester was away overnight.

Not yet folded into the plan (stage B, 2026-12-11):

- 2.3: stage B ran with a borrowed TINNOX cabinet instead of an MRV208-1 and a module, and NovaLCT in a Windows on Arm VM on the Mac with Silicon Labs' universal CP210x driver; NovaLCT's advanced login is needed for its screen configuration.
- MC-B1: the MRV208-1's LED codes are that card's; the cabinet's card blinks 2 to 3 times a second with video.
- MC-B2: the box was already configured (two cells, 256 × 128), so no screen was set up in NovaLCT; run at the box's mode, 1440 × 900.

**Sign-off:** tester, date, and who reviewed the results. Evidence (screenshots, EDIDs, journals, videos) kept at: ___. Stage B evidence is in the same bench folder (`stage-b-notes.md` has the timeline of 2026-12-11).

## 7. Known gaps this round expects to confirm, and what would change the design

| # | Gap | Where | Result that changes the design |
|---|---|---|---|
| 1 | The player contain-fits the canvas into the window; it is pixel-exact only when the canvas, or the content rectangle, sits in a window of the same pixel size | `packages/domain/src/geometry.ts:139-155`; `apps/player-web/src/core/layout-boxes.ts:41-88` | If MC-10a shows NovaLCT's input resolution reaching the Pi and labwc adopting it: "canvas = LED size = mode" becomes a supported set-up, with a NovaLCT step for installers. If not: the content rectangle inside a 1080p frame (MC-07) is the only pixel-exact route for a cropping box, and the portal should lead installers to it (a preset "LED area in a 1080p frame" and the box's start coordinate) |
| 2 | Pairing, waiting and unregistered screens fill the window and ignore the content rectangle; the canvas is unknown before pairing | `apps/player-web/src/styles.css:116-133`; `apps/player-web/src/app.ts:1041` | If MC-05 shows the code outside the LED area: pairing on an LED screen needs another path (pre-provisioned players, PRV-03, or pairing at staging on a monitor), or a pairing layout drawn in the top-left corner |
| 3 | The heartbeat carries no output size or mode, so the portal cannot see a mode mismatch | `packages/contracts/src/player.ts:111-148` | If MC-10 or MC-11 show the mode changing silently (a fallback after a hotplug, a NovaLCT change): add the output mode, and the window size, to the heartbeat or diagnostics |
| 4 | The image sets no mode: labwc has no output configuration, and the build's command-line check, an allow-list, refuses `video=` and `drm.edid_firmware=` | `infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/share/tinnox/labwc/rc.xml`; `infra/player-image/recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline:43-65` | If MC-11 c or d end on a wrong mode or none, or MC-02's preferred mode is not the one needed: a persistent mode setting is needed (an output rule at session start, or an allowed `video=` word per screen), decided by the owner |
| 5 | No control of the RGB range | MC-04; nothing in `infra/player-image` names "Broadcast RGB" | If MC-04 shows limited range into the box: set Full at session start |
| 6 | The watchdog may restart the browser while the sink is gone | `apps/player-supervisor/src/watchdog.ts:31-37`; `packages/player-state/src/alive-route.ts:20` | If MC-11 a or b show restarts: start Chromium with background throttling off, or make the watchdog aware of a missing output |
| 7 | A second output can take the kiosk | MC-12 | If the player lands on the monitor: pin the kiosk to one output, or switch the second port off |
| 8 | No remote screenshot: MON-02 is not built, and the diagnostics overlay is unreachable on the image and shows no window size | `docs/acceptance-tests.md:145`; `infra/player-image/recipe/config/tinnox-common.yaml:65`; `apps/player-web/src/app.ts:995-1120` | `grim` over SSH on the test image stands in here. If this round finds the mode or the window size matter on site, MON-02 and the overlay should report them |

## 8. Not covered by this round

- The picture on LEDs beyond the stage B checks run so far (2026-12-11 and 12: MC-B1 without its DVI pull, MC-B2 steps 1 and 3, part of MC-B4, MC-B5 on the Pi's side). Still open: MC-B2 step 2 and the yellow corner's colour, MC-B3, the rest of MC-B4, MC-B5's tearing check by eye, and a wall of more than one cabinet.
- The DVI cable's signal itself: no analyser; the kernel's state stands in.
- Audio into the MCTRL300 (analogue input; the Pi 5 has no analogue output).
- The field build: no login, so nothing can be observed on it.
- Any other NovaStar or Huidu model, a VX processor that scales, and the controller-native route (`docs/hardware-next-step.md` section 6).
- The Compute Module 5 and the production enclosure.
