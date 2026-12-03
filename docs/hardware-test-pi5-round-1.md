# Hardware test, round 1: the web player on a Raspberry Pi 5

Board card: CMS-4. Written 2026-11-23, before the hardware was set up; sections 0 to 10 are kept as written then. It was run from 26 to 28 November 2026, and section 11 summarises the results. As written: if a command fails or a screen looks different from what is written here, write down what you saw and we fix the plan together. That is part of the test.

## 0. What this round is

**Question:** does today's browser player (`apps/player-web`, unchanged) run well enough on a Raspberry Pi 5 under Linux to be the basis of the TINNOX player?

**Rig:** Raspberry Pi 5 8GB, official 27W power supply, official Active Cooler, Kingston 64GB microSD, micro-HDMI adapter and HDMI cable to a PC monitor, Wi-Fi. The MacBook runs the CMS (API, portal, database) exactly as in `docs/manual-test-plan.md`.

**How the pieces connect:**

```
MacBook: API :4000, portal :5173, player files :5174  (all on 127.0.0.1 only)
   │  SSH tunnel over Wi-Fi (section 6)
   ▼
Pi 5: Chromium in kiosk mode opens http://localhost:5174  →  HDMI  →  monitor
```

The tunnel is needed because the API and player only accept connections from the same machine, and the browser only allows the player's offline cache and its file checks on `localhost` or https. Through the tunnel the Pi sees the Mac's ports as its own `localhost`, so nothing in the code changes.

**The Pi 5 stands in for the planned production player** (Compute Module 5, DEC-20): same chip, so playback results carry over. It does not test the CM5's built-in storage, the industrial box, temperatures above room temperature or an LED controller.

**Done by hand in this round** (no Linux player software exists yet): starting the player at boot, restarting Chromium if it exits, and keeping the screen awake.

**Pass levels used below (proposed):** video is a **Pass** with at most 1 % dropped frames and no stutter you can see; **Marginal** at 1 to 5 %; **Fail** above 5 % or with visible stutter. The board is healthy when the temperature stays under 80 °C and the throttle flag reads `throttled=0x0` the whole time.

Allow about **3 hours** for sections 1 to 8, then leave the 24-hour soak (R8) running overnight.

## 1. Prepare the microSD card (on the Mac)

1. Install **Raspberry Pi Imager** from raspberrypi.com/software and open it.
2. Device: **Raspberry Pi 5**. Operating system: **Raspberry Pi OS (64-bit)**, the one *with* desktop (not "Lite": Chromium needs the desktop). Storage: the microSD card in its SD adapter, in the Mac's SD slot.
3. When Imager offers to customise settings, choose to edit them:
   - Hostname: `tinnox-pi`
   - Username `tinnox` and a password of your choice. Keep the password out of every document and screenshot.
   - Wi-Fi: the same network as the Mac. Country AU.
   - Time zone: Australia/Melbourne. Keyboard layout: us.
   - Services: **Enable SSH**, with password authentication.
4. Write the card and wait until Imager says it is finished, then eject it.

## 2. Assemble the Pi

Power stays unplugged until the last step.

1. **Active Cooler:** peel the backing off its thermal pads, line its two push-pins up with the two holes next to the processor and press until they click. Plug its small cable into the 4-pin socket labelled **FAN** near the top edge of the board.
2. Push the microSD card into the slot underneath the board, contacts facing the board.
3. Micro-HDMI adapter into **HDMI 0** (the micro-HDMI port next to the USB-C power port), then the HDMI cable from the adapter to the monitor. If the adapter is too bulky next to the power plug, use HDMI 1. Rest the cable on the desk so it does not pull on the port.
4. Turn the monitor on and select its HDMI input.
5. Plug in the power supply last. The red light turns green, and the first start-up takes a minute or two, sometimes with one automatic restart.

- [ ] The monitor shows the Raspberry Pi desktop without anyone logging in.

## 3. Connect from the Mac and update the Pi

In Terminal on the Mac:

```bash
ssh tinnox@tinnox-pi.local
```

The first time it asks whether to trust the Pi: type `yes`, then the Pi password. The prompt changes to `tinnox@tinnox-pi`. Every command in sections 3 to 5 is typed in this window.

Update everything and restart:

```bash
sudo apt update && sudo apt full-upgrade -y && sudo reboot
```

Wait a minute, connect again with the same `ssh` command, then record the versions:

```bash
grep PRETTY_NAME /etc/os-release; uname -r; (chromium --version || chromium-browser --version) 2>/dev/null; vcgencmd version | head -1; vcgencmd get_throttled
```

- [ ] Versions copied into the results table (section 9).
- [ ] `throttled=0x0`. Anything else at this point usually means the power supply is not delivering enough: stop and tell me.

## 4. Pi settings

```bash
sudo raspi-config
```

Use the arrow keys and Enter; Esc goes back.

1. **System Options → Boot / Auto Login → Desktop Autologin** (the desktop opens without a password after every start).
2. **Display Options → Screen Blanking → No** (the screen never goes dark).
3. **Finish**, and say **No** if it offers to reboot now.

## 5. Kiosk launcher, autostart and the monitor log (on the Pi)

**5.1 The kiosk launcher.** It starts Chromium full screen on the player and starts it again whenever it exits. This loop is a round 1 stand-in for the real Linux player software.

```bash
cat > ~/tinnox-kiosk.sh <<'EOF'
#!/bin/sh
# Round 1 stand-in for a real supervisor: open the player full screen and reopen it whenever Chromium exits.
BROWSER=$(command -v chromium || command -v chromium-browser)
while true; do
  "$BROWSER" --kiosk --noerrdialogs --no-first-run --password-store=basic \
    --disable-session-crashed-bubble --hide-crash-restore-bubble \
    --user-data-dir="$HOME/.config/tinnox-player" \
    --remote-debugging-port=9222 \
    http://localhost:5174
  sleep 2
done
EOF
chmod +x ~/tinnox-kiosk.sh
```

The separate `--user-data-dir` keeps the player's storage apart from the normal browser. `--password-store=basic` stops a keyring password prompt from covering the screen at start-up. `--remote-debugging-port` lets the Mac inspect the player page (section 6.4); it listens on the Pi itself only.

**5.2 Start it at login:**

```bash
mkdir -p ~/.config/autostart && cat > ~/.config/autostart/tinnox-kiosk.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=TINNOX player kiosk
Exec=/home/tinnox/tinnox-kiosk.sh
EOF
```

**5.3 The monitor log.** One line every 30 seconds: time, temperature, throttle flag, system load, Chromium's processor use (100 = one core, 400 = all four) and memory in use.

```bash
cat > ~/pi-monitor.sh <<'EOF'
#!/bin/sh
while true; do
  echo "$(date '+%F %T') $(vcgencmd measure_temp) $(vcgencmd get_throttled) load=$(cut -d' ' -f1 /proc/loadavg) chromium_cpu=$(top -bn1 | awk '/chromium/ {s+=$9} END {print s+0}') mem_used_mb=$(free -m | awk '/Mem:/ {print $3}')"
  sleep 30
done
EOF
chmod +x ~/pi-monitor.sh
```

Do not reboot yet: the CMS has to be running on the Mac first (section 6).

## 6. The Mac side

**6.1 Start the CMS with production builds.** In a new Terminal tab, in the main checkout on the latest `main`, with the prerequisites of `docs/manual-test-plan.md` section 1 already done (setup, infrastructure, migrations, seed):

```bash
npm run start:built
```

`start:built` matters: only the production build of the player has the offline shell that the power-cut test needs. Leave this tab running. Sign in to the portal at http://localhost:5173 as in the manual test plan, section 2.

**6.2 Make the test videos.** These are synthetic moving test patterns, made with the ffmpeg inside the media-worker image (the Mac needs no ffmpeg). In another tab:

```bash
mkdir -p ~/tinnox-pi-test-media && cd ~/tinnox-pi-test-media && bash <<'EOF'
make_clip() {
  docker run --rm --network none --user "$(id -u):$(id -g)" --entrypoint ffmpeg -v "$PWD:/out" tinnox-cms-media-worker:m0 \
    -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=$1:rate=$2:duration=$3" \
    -c:v libx264 -preset veryfast -profile:v high -pix_fmt yuv420p \
    -b:v "$4" -maxrate "$4" -bufsize "$4" -movflags +faststart "/out/$5.mp4"
}
make_clip 768x448   30 60 4M  pi-768x448-30fps
make_clip 1376x774  30 60 6M  pi-1376x774-30fps
make_clip 1920x1080 30 60 8M  pi-1080p-30fps
make_clip 1920x1080 60 60 12M pi-1080p-60fps
make_clip 3840x2160 30 30 20M pi-4k-30fps
EOF
ls -lh
```

- [ ] Five `.mp4` files are listed, none over 200 MB.

Also pick **one real-footage H.264 MP4** of your own, about 1080p, that is not customer content. Test patterns compress more easily than real footage, so this is the more realistic load.

Upload the six videos in the portal's **Media library** and wait until each one is ready.

**6.3 Open the tunnel.** In another tab, and leave it running for the whole test:

```bash
ssh -N -R 4000:127.0.0.1:4000 -R 5174:127.0.0.1:5174 -L 9222:127.0.0.1:9222 tinnox@tinnox-pi.local
```

After the password it prints nothing; that is normal. Closing this tab or pressing Ctrl+C cuts the Pi off from the CMS. R5 does that on purpose.

**6.4 Inspect the player from the Mac (for frame counts).** In Chrome on the Mac open `chrome://inspect`, press **Configure…**, add `localhost:9222` and press Done. Once the player is running (section 7), its page appears under **Remote Target**; **inspect** opens DevTools for the page on the Pi. Close the DevTools window when you are not measuring: it adds a little load to the Pi.

## 7. Start the player

Back in the Pi window (the `ssh tinnox@tinnox-pi.local` tab), with the tunnel open:

```bash
sudo reboot
```

- [ ] Within about a minute the desktop opens by itself, then Chromium covers the whole screen with the player's **pairing code**. No address bar, no keyring prompt, no "restore pages" bubble.

If the page shows "This site can't be reached", the tunnel was not open yet: open it (6.3), then restart Chromium from an `ssh` session with `pkill chromium`. The launcher reopens it within a few seconds.

Then start the monitor log, which keeps running after you disconnect:

```bash
nohup ~/pi-monitor.sh > ~/monitor-$(date +%Y%m%d-%H%M).log 2>&1 &
```

To read it later: `tail -n 20 ~/monitor-*.log`.

In the Mac's DevTools console (6.4) paste this once after each page load. It prints one line every time a video finishes:

```js
document.addEventListener('ended', (e) => { const v = e.target, q = v.getVideoPlaybackQuality(); console.log(`${new Date().toLocaleTimeString()} ${v.videoWidth}x${v.videoHeight} frames=${q.totalVideoFrames} dropped=${q.droppedVideoFrames} (${(100 * q.droppedVideoFrames / Math.max(1, q.totalVideoFrames)).toFixed(2)} %)`); }, true);
```

## 8. Checks

Record each result in section 9: Pass, Marginal, Fail or Not run, with a note and a phone photo where it helps.

### R1 Pair and play

In the portal, **Add a screen** named `Pi 5 test` (canvas Landscape 1920 × 1080). Enter the code shown on the monitor. Make a playlist `Pi basics` with one landscape image, one portrait image (Fit: Cover), a 3-page PDF and the `pi-1080p-30fps` video, assign it and push.

- [ ] Within about 30 seconds the monitor plays the items in order, full screen, video muted.
- [ ] Screen page, Overview tab: **In sync**, and the active item advances.
- [ ] In the DevTools console: `[screen.width, screen.height, devicePixelRatio]` shows the monitor's real size and `1`. Note the values.

### R2 Video smoothness

For each clip: put it alone in a playlist (`Pi video 768`, `Pi video 1376`, and so on), push, watch at least three full plays, then read the console lines and the last lines of the monitor log.

| Clip | What it represents | Expected |
|---|---|---|
| `pi-768x448-30fps` | PrecisionLuma S1 LED canvas | Pass |
| `pi-1376x774-30fps` | PrecisionPro S1 LED canvas | Pass |
| `pi-1080p-30fps` | Ordinary 1080p content | Pass |
| `pi-1080p-60fps` | Smooth-motion 1080p | Unknown: the Pi 5 decodes H.264 in software at about 50 to 60 % processor use |
| real-footage clip | Realistic 1080p load | Unknown |
| `pi-4k-30fps` | Stress test only; 4K is the Android box's job (DEC-20) | Likely Marginal or Fail; a Fail here does not block the Pi |

For each clip record: dropped-frame %, Chromium processor use, highest temperature, the throttle flag, and whether you saw stutter.

### R3 Canvas shapes

On the screen's **Canvas** tab, save and push each in turn, with `Pi basics` assigned:

- [ ] Portrait 1080 × 1920: a tall frame with black bars left and right; the portrait image fills it.
- [ ] 768 × 448 and 1376 × 774 (custom sizes): the frame has those proportions and nothing is cropped.
- [ ] An LED strip inside the HDMI frame: canvas 1920 × 1080, tick **Limit content to a rectangle inside the canvas**, Left `0`, Top `420`, Content width `1920`, Content height `240`. Content appears only in that band, black above and below.

Set it back to Landscape 1920 × 1080 afterwards.

### R4 Update while playing

- [ ] Change `Pi basics` (remove the PDF) and push. The monitor switches at an item boundary, with no blank moment and no reload.

### R5 Server unreachable

Close the tunnel tab (Ctrl+C). Wait 5 minutes.

- [ ] The monitor keeps playing from the Pi's own storage.
- [ ] About a minute later the portal shows the screen as stale (no report for 60 seconds).
- [ ] Open the tunnel again: within about a minute the portal shows **In sync** again, with no action on the Pi.

### R6 Power cut

With the tunnel closed (the CMS unreachable), pull the Pi's power plug during a video. Wait 10 seconds, plug it back in, and time how long it takes until content plays.

- [ ] Content plays again without the tunnel and without a new pairing code: the player loads from its offline shell and cache. Seconds until content: ___ (the pilot target in `docs/acceptance-tests.md` OFF-03 is 90 s).
- [ ] Open the tunnel: the portal returns to **In sync**.
- [ ] `vcgencmd get_throttled` after the restart reads `throttled=0x0`.

Repeat five times. The full acceptance test asks for 20 power cuts; that belongs to the production player.

### R7 Chromium crash

From `ssh`: `pkill chromium`.

- [ ] The launcher reopens the player within about 10 seconds, and it resumes without re-pairing. (This tests the round 1 launcher plus the player's resume. Real crash handling is Linux player work.)

### R8 24-hour soak

Assign a mixed playlist (images, the PDF, `pi-1080p-30fps` and the real-footage clip) and push it. Leave the Pi, the CMS and the tunnel running overnight. Keep the Mac awake with `caffeinate -dis` in a spare tab; if the Mac sleeps, the Pi keeps playing but the portal shows it as stale.

- [ ] After 24 hours the monitor is still playing, with smooth video.
- [ ] Monitor log: temperature never above 80 °C, `throttled=0x0` on every line, and memory in use roughly the same at the end as after the first hour (steady growth means a leak).
- [ ] The portal shows **In sync** and no errors on the screen's Overview tab.

### R9 Storage

In the DevTools console:

```js
[await navigator.storage.persisted(), await navigator.storage.estimate()]
```

- [ ] Record whether storage is persisted (`true` or `false`), the usage and the quota. A `false` means Chromium may delete the player's cache under storage pressure; the Linux player work has to deal with that.

## 9. Results

**Versions** (from section 3):

| Item | Value |
|---|---|
| Raspberry Pi OS | |
| Kernel | |
| Chromium | |
| Firmware (`vcgencmd version`) | |
| Player build (portal, screen Overview tab) | |
| Monitor size and `devicePixelRatio` (R1) | |

**Checks:**

| Check | Result | Notes |
|---|---|---|
| Setup sections 1 to 7 | | |
| R1 Pair and play | | |
| R2 768 × 448 at 30 fps | | dropped % / CPU / max °C / flag |
| R2 1376 × 774 at 30 fps | | |
| R2 1080p at 30 fps | | |
| R2 1080p at 60 fps | | |
| R2 real footage | | |
| R2 4K at 30 fps (stress) | | |
| R3 Canvas shapes | | |
| R4 Update while playing | | |
| R5 Server unreachable | | |
| R6 Power cut (×5) | | seconds to content each time |
| R7 Chromium crash | | |
| R8 24-hour soak | | |
| R9 Storage | | |

**Issues found:** one line each: check reference (for example R2), what happened, severity (Blocker, Major, Minor or Cosmetic, as defined at the top of `docs/manual-test-plan.md`).

## 10. Not covered by round 1

- The production hardware: CM5 with built-in storage, the industrial box, heat above room temperature, the RTC battery.
- An LED controller (NovaStar or Huidu) and custom HDMI modes: `docs/hardware-next-step.md`.
- A physically rotated monitor (R3 draws portrait inside a landscape screen).
- Real Linux player software: start on boot without a desktop, supervision, read-only system, remote updates.
- HEVC video and mpv playback (DEC-22): the CMS accepts only H.264 today.
- A deployed https server: this round uses the Mac's local CMS through the tunnel.

## 11. Results (added 2026-12-01)

Run from 26 to 28 November 2026. The full report, with the filled tables of section 9, is the CMS-4 report: https://claude.ai/artifact/JadWJ7VHzjPtu2vfVBDEUB. This section is its summary, as carried into `docs/linux-player-build-plan.md` section 1.

**Rig as run:** Raspberry Pi 5 8 GB, Kingston 64 GB microSD, Wi-Fi, Raspberry Pi OS with desktop (Debian 13), Chromium 156.

The check names in the first column (R2, R6, R8, R9) were matched to the findings by the editor of this section, from the checks of section 9; the CMS-4 report and the build plan list the findings without them.

**Outcome:** the browser player passed eight of the nine checks. R6 (power cut) failed: in 2 of 5 cuts the screen needed a visit.

| Check | Finding |
|---|---|
| R2 Video smoothness | H.264 in one zone passed at every size up to 4K: at most 0.19 % dropped frames, peak 58.2 °C, no throttling |
| R8 Soak | Ran 29.5 hours: 0.033 % dropped frames, memory in use 935 MB then 973 MB, no creep |
| Overnight | Chromium restarted once by itself overnight, cause unknown; the launcher of section 5.1 reopened it in 3 s |
| R9 Storage | Chromium refused persistent storage on 26 November and granted it on 28 November |
| R6 Power cut | Cut 3: the Pi stayed in standby until its power button was pressed (CMS-44) |
| R6 Power cut | Cut 5: Chromium's storage folder for the player was missing at start-up, so the pairing and the media were lost. Cause not established |
| Setup | Wi-Fi power saving is on by default |

**What follows from it.** DEC-36 (`docs/decisions-2026-11.md`) and `docs/linux-player-build-plan.md`: the pairing, the credential and the media move out of the browser into files a supervisor writes on the device, and the device image starts and restarts Chromium by itself. Two to four video zones (test T1), the power-on after a cut (T2) and the CM5 are untested.
