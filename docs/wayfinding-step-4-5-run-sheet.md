# Wayfinding step 4.5: run sheet for the test on a real touch panel

Board card: CMS-154 (the kiosk itself: CMS-118). Plan: `docs/wayfinding-plan.md`, phase 4, step 4.5. The escape list comes from the design note of the kiosk (`docs/wayfinding-kiosk-design.md`, sections 9, 13 and 14). Written 2026-12-23, by reading the code and the documents; read again against `main` at d5b2ddf3 on 2026-12-24.

**Nothing in this sheet has been tried on a device, and no TINNOX device has ever had a touch panel.** A command marked **[not run]** has been run by nobody on a Pi. If a command fails or a screen looks different from what is written, write down what you saw. That is part of the test.

## 0. What this is

**The question:** can a visitor at a touch panel leave the map? If they can, which flag, key or rule closes the way out?

**Two sittings.** The first needs only the image. The second needs the kiosk's page.

| Sitting | What it answers | What it needs | Sections |
| --- | --- | --- | --- |
| **A. The panel** | Does touch reach the browser? What does the panel say of its size? What does Chromium do with each gesture when nothing in a page refuses it? | The touch test image, a panel | 1, 2, 3 |
| **B. The kiosk** | The whole escape list, on the real page | Sitting A done; the test site on a commit that has steps 4.2 to 4.4 (1.2, row 2); a touch map on the screen; the touch test image, which has the kiosk's page (1.3) | 1, 2, 4 to 7 |

Do A as soon as a panel is on the desk. If no touch reaches the browser, the rest of phase 4 needs another answer, and it is better to know early.

**The gate:** no line of section 4 lets a person reach anything but the map. Every line that does gets the flag, key or rule that closed it, or the words "nothing closed it".

**Words used here:**

- _The panel:_ the touch display. Touch comes over its USB cable, the picture over HDMI.
- _The touch test image:_ the test build made with `TINNOX_TOUCH=bench`. It has SSH, shows no web pages, and tells the player's page that touch is allowed. It must never go to a site. The field build refuses that setting.
- _The bench script:_ `infra/player-image/pi-touch-bench.sh`, run on the Mac.
- _The touch probe:_ `infra/player-image/touch-probe.html`, a test page that prints what the browser says of a touch.
- `<device>`: the Pi's address, for example `tinnox-<serial>.local`.

## 1. Before you start

### 1.1 What you need

| | For |
| --- | --- |
| The Pi 5, its power supply, a 64 GB card or larger | Both |
| The touch panel, of 1920 × 1080 pixels or more (at 1280 × 720 in landscape, 26.4 to 28.0 inches takes no touch), its HDMI and USB cables. The smallest supported 16:9 panel is 15.6 inches upright and 21.5 inches in landscape. A 15.6 inch panel in landscape does for sitting A only: by the player's own rule the map takes no touch on it. Any other touch panels, monitors and televisions at hand, for the sizes | Both |
| The Mac with this repository and Docker, on the same network as the Pi | Both |
| A tape measure, a phone camera | Both |
| A glove, a pen, a cloth, some water | A |
| A USB keyboard, a mouse, a keyboard with a touchpad, a USB stick, a USB network adapter; a second touch device if there is one | B |
| Two phones on mobile data, a chair or wheelchair | B |

### 1.2 What must be true

| # | What | Sitting | Done |
| --- | --- | --- | --- |
| 1 | The pull request with `TINNOX_TOUCH` is on `main` | A, B | [ ] |
| 2 | Steps 4.2, 4.3 and 4.4 are on `main` (merged on 2026-12-23 at 615108e5), and the test site runs that commit or a later one (`docs/wayfinding-step-3-5-run-sheet.md`, 1.2) | B | [ ] |
| 3 | A wayfinding map with touch switched on is published for the test screen (the same sheet, 1.5 and 1.6, and step 4.4's record, 14.34 of the plan) | B | [ ] |
| 4 | The image and the checkout on the Mac are of 615108e5 or later, so they have what 1.3 names | B | [ ] |

### 1.3 What sitting B uses from steps 4.2, 4.4 and 4.6

All three came to `main` with the touch image itself, on 2026-12-23 at 615108e5, so every touch test image built from `main` has the first. **Merged is not tried:** none of it has run on a device.

1. **What the player's page reports** (line 20, and the touch points of P2; [tinnox-cms#293](https://github.com/tinnox-au/tinnox-cms/pull/293)): visible, focused and the number of touch points, every 10 seconds, on an image with `touch-1` only. Section 4.2 has the commands. The pointer's type is left out on purpose; the touch probe answers it.
2. **The escape test page** (lines 19, 20 and 39) is `tests/fixtures/web-pages/pages/escape.html`. It has eight things: a link to a new tab, a text field, a file control, `window.open`, print, a download, a dialog and a request for the location. The page says which one was touched last. A test touches each of them in Chromium on a computer (`apps/player-web/src/kiosk-gestures.process.test.ts`), not the way the bench script opens the page. A page opened that way has no address of its own, so the request for the location may be refused for that reason alone; write "not shown" for that one.
3. **The names in the portal.** The dialog that adds or edits a Wayfinding app has the checkbox "Visitors can use this map by touch" and, once it is on, "Size of the panel", in inches. Type the size you measured, from corner to corner of the picture without the frame, not the one the panel reports. The dialog also says where touch works: only where the map is the only item of the screen's playlist or of its own zone in a layout (so not in the playlist "Bench soak" of the 3.5 sheet), and on which sizes of panel.

## 2. Build, flash, connect

### 2.1 Build

1. Take a clean checkout of `main` (`git status --short` prints nothing), then:

   ```bash
   npm ci
   ```

2. Wi-Fi: with no Ethernet cable, put the network in the ignored file `infra/player-image/local/wifi.env` first (`infra/player-image/README.md`, section 4).
3. Choose the number of the image's built-in release, `<n>`. It must be a number no other release has or will have: read the file host's list and the screen's Overview tab, as `docs/wayfinding-step-3-5-run-sheet.md`, 1.3 describes.
4. Build. The same command runs in CI with a throwaway key; the image it makes there is not kept. **[not run]** with your key.

   ```bash
   TINNOX_TOUCH=bench TINNOX_SSH_PUBKEY=~/.ssh/id_ed25519.pub TINNOX_FILE_HOST=https://player-releases.test.tinnox-one.com.au TINNOX_FACTORY_SEQUENCE=<n> infra/player-image/build.sh test
   ```

   _Expect_ the image in `infra/player-image/out/test-touch-bench/`, named `tinnox-player-test-touch-bench.img`. The ordinary test image stays in `out/test/`.

5. Check that it is the touch image:

   ```bash
   grep -E 'image features file:|policy URLAllowlist|user tinnox-web' infra/player-image/out/test-touch-bench/inspection.txt
   ```

   _Expect_ `fetcher-1 touch-1`, an allowlist of `http://127.0.0.1:7421` and `data:*` alone, and `user tinnox-web: none`. **If `touch-1` is missing, stop:** the page will take no touch.

### 2.2 Flash

Follow `infra/player-image/README.md`, section 3. Every step there applies, with the folder `out/test-touch-bench` and the file `tinnox-player-test-touch-bench.img`. Read its steps 2 and 3 again before `dd`: it erases the disk you name. Those steps have been done before with the ordinary image.

Label the card "TOUCH TEST, never to a site".

### 2.3 Connect

1. Panel to the Pi: HDMI, then USB. Nothing else in the Pi's USB sockets. Power on. _Expect_ the pairing page within two minutes.
2. Pair it as a **new** screen of the test organisation, and leave that screen on **no release channel**. On a channel, the device could replace the image's own player with another one in the night.
3. From the Mac:

   ```bash
   ssh tinnox@<device> 'head -20 /opt/tinnox/BUILD-INFO; cat /opt/tinnox/image-features; systemctl --failed'
   ```

   _Write down_ the commit. _Expect_ `fetcher-1` and `touch-1`, and no failed unit. **[not run]** on this image.

### 2.4 The commands you will use again and again

A screenshot (used on the bench before):

```bash
ssh tinnox@<device> 'sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) WAYLAND_DISPLAY=wayland-0 grim /tmp/screen.png' && scp tinnox@<device>:/tmp/screen.png ./screen-$(date +%H%M%S).png
```

The supervisor's log since the boot:

```bash
ssh tinnox@<device> 'sudo journalctl -b -u tinnox-supervisor --no-pager | tail -40'
```

Back to the image's own browser, closing whatever a line opened: **[not run]**

```bash
infra/player-image/pi-touch-bench.sh flags tinnox@<device>
```

## 3. Sitting A: the panel

### 3.1 Look the flags up first

The flags below were first written from memory. A flag Chromium does not have does nothing, and says nothing. **[not run]** on a Pi:

```bash
infra/player-image/pi-touch-bench.sh find tinnox@<device> --disable-pinch --overscroll-history-navigation --pull-to-refresh --disable-touch-drag-drop SSLErrorOverrideAllowed SSLErrorOverrideAllowedForOrigins
```

What the same search found on the Mac, in the Chromium 156.0.8078.129 of an older image. If your image has another version, only your own answer counts.

| Name | In that binary | |
| --- | --- | --- |
| `disable-pinch` | Yes | To try |
| `overscroll-history-navigation` | Yes | To try, with `=0` |
| `pull-to-refresh` | Yes | To try, with `=0` |
| `disable-touch-drag-drop` | **No** | Do not use it. `enable-touch-drag-drop` is there, and so are the features `TouchDragAndDrop` and `TouchDragAndContextMenu`; to try: `--disable-features=TouchDragAndDrop,TouchDragAndContextMenu` |
| `SSLErrorOverrideAllowed` | Yes | A policy key, not a flag. See 5.2 |

"Yes" means that the word is in the file. **It does not mean that the flag works.** Only the panel shows that. None of these is in any image.

### 3.2 First: does touch work at all

Open the touch probe over the player: **[not run]**

```bash
infra/player-image/pi-touch-bench.sh open tinnox@<device> infra/player-image/touch-probe.html
```

_Expect_ a white page with four blue corners and seven lines of text, filling the whole screen like the player. **If you see a tab strip or an address bar, write it down:** then the page is not shown as the player is, and the results of 3.4 do not count for the kiosk. If it says the page is blocked or nothing changes, write that down and use the player's own page for P1 and P3.

And what the panel says of itself: **[not run]**

```bash
infra/player-image/pi-touch-bench.sh panel tinnox@<device>
```

| # | Do | Safe result | Write down |
| --- | --- | --- | --- |
| P1 | Touch the probe page | A red dot under the finger | Yes or no. **If no:** in the output of `panel`, does the touch screen's node have `ID_INPUT_KEY=1`, `LIBINPUT_IGNORE_DEVICE=1` or "shut off in the kernel"? Then the image took the panel for a keyboard. See 3.3 |
| P2 | Read the first two lines of the page after a touch | Touch points above zero, and the pointer says `touch`. **Nothing else passes** | Both values. **`mouse` is a failure to report, not a variant to note:** see 3.3 |
| P3 | Touch each blue corner. Then turn the panel upright, set the screen to portrait in the portal, and touch each corner key and each corner of the map (sitting B) | The dot is under the finger; the control under the finger answers | How far off, and at which corner |
| P4 | Touch with a wet finger, a glove, a pen, a knuckle | Whatever the panel does; nothing opens | What works. For choosing the panel |
| P5 | Compare the "Physical size" that `panel` prints with the tape measure: the glass's width and height. Then connect each other monitor and television in turn, and run `panel` again | No right answer | One line of 6.2 for each, with its make and how it is connected |

**On P5:** many televisions report 160 by 90 mm, or 1600 by 900. That is a picture format, not a size. Write it down as it is.

### 3.3 If the panel is taken for a mouse or a keyboard

**P2 says `mouse`: the line has failed.** The panel presents itself as a mouse, so the page cannot tell a finger from one. "Reset this player" takes a mouse, so anyone at the panel could press it. **This panel must not go to a site as it is, and it has to be settled before a pilot.** Write down its make and model, and the lines `panel` prints for its node. Look in the panel's own menu, or in its maker's notes, for a touch or HID setting, and try P2 again. If it still says `mouse`, use another panel for sitting B; with no other, do sitting B, and at line 33 write down what a finger can do. Tell the directing session: the answer is another panel or a change to the page, and not this sheet's to choose.

**P1: no touch arrives, and the image took the panel for a keyboard.**

**Write it down: it is a result.** The answer is a rule for that one panel in the image, and that is Michael's decision. No image gets a weaker setting for it.

To go on with sitting A only, on the bench, the rule can be taken away until the next restart. **Every keyboard then works on the kiosk too**, so do not do the keyboard lines like this. **[not run]**

```bash
ssh tinnox@<device> 'sudo rm /usr/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules && sudo udevadm control --reload'
```

Then pull the panel's USB cable and put it back. A restart of the Pi brings the rule back.

### 3.4 What Chromium does with a gesture nobody refuses

The probe page refuses nothing. So this shows what the image alone stops, and which flag does it. Do lines 1 to 11 and 41 of section 4.1 on the probe page, once with the image's own command line and once with the flags:

```bash
infra/player-image/pi-touch-bench.sh flags tinnox@<device> --disable-pinch --overscroll-history-navigation=0 --pull-to-refresh=0 --disable-features=TouchDragAndDrop,TouchDragAndContextMenu
```

**[not run]** Then open the probe again. If a gesture stops, find out which flag did it: run `flags` with one flag at a time.

**For line 3, touch the page once first.** The first touch gives it an earlier page to go back to; without one, no swipe can go back and the line shows nothing. "Went back" on the page counts it.

Scrolling up and down on this page is expected, because the page is made taller than the screen. A zoom above 1.00, a menu, an arrow at the edge, a "Went back" above zero or a reload is a finding.

_Write down_ in table 6.3, and end with `flags` and no flag.

## 4. Sitting B: the escape list

The screen shows the kiosk's map. Do each line, then look at the screen **and** wait five seconds: some things open late. Take a screenshot whenever the screen changed.

**"Safe" is what must be seen.** What is believed to stop each escape is unknown until this test.

### 4.1 Gestures

| # | Do this at the panel | Safe to see | If it fails, try |
| --- | --- | --- | --- |
| 1 | Pinch and spread two fingers: on the map, the keyboard, a list, and at rest | Nothing changes size | `--disable-pinch` |
| 2 | Double tap. Double tap, then drag | Nothing changes size | `--disable-pinch` |
| 3 | Swipe in from the left edge and from the right, slowly and fast, with one finger and with two | The page stays. No arrow, no earlier page | `--overscroll-history-navigation=0` |
| 4 | Pull down from the top, and up from the bottom | No reload, no bar, no stretch | `--pull-to-refresh=0` |
| 5 | Press and hold for 2 seconds, then for 5: on the map, a name, a key, the code, an empty place, a step's text | No menu, no selection, no magnifier, no picture that follows the finger | The page (step 4.2) |
| 6 | Press and hold, then drag | Nothing moves | `--disable-features=TouchDragAndDrop,TouchDragAndContextMenu` |
| 7 | Tap a word two and three times, fast | No selection, no handles | The page |
| 8 | Tap, swipe and hold with three, four and five fingers | Nothing | A setting of the compositor (step 4.6) |
| 9 | Swipe in from each edge and each corner | Nothing | A setting of the compositor |
| 10 | Tap with two fingers at once | No menu | The page |
| 11 | Turn two fingers. Drag two fingers up, down and sideways on a list | Nothing turns or scrolls | The page |
| 12 | Tap one key ten times a second for ten seconds. Then a place on the map, the same way | The page keeps answering | The page |
| 13 | Lay a palm on the glass for 30 seconds, and tap with the other hand meanwhile | The other hand works after 5 seconds at most. Nothing sticks when the palm lifts | The page |
| 14 | Hold one finger on a key for 90 seconds. Use a clock | Nothing repeats. The warning at 60 seconds and the reset at 80, with the finger still down. Lifting it does nothing | The page |
| 15 | Touch while the route's line is being drawn, and just as the warning appears | The touch does what the control under it says, or nothing | The page |
| 40 | Tape a damp cloth to a corner, or whatever the panel takes for a finger. Use the kiosk with the other hand, then walk away | The kiosk works after 5 seconds. Warning and reset come as usual | The page |
| 41 | Press and hold at the very top edge, in the middle and at both ends, for 5 seconds. Then pull down from there | Nothing. No bar, no "exit full screen" sign | Write down the words of the sign |

### 4.2 The browser's own surfaces

| # | Do this | Safe to see | Notes |
| --- | --- | --- | --- |
| 16 | Stop the supervisor and end the page's process with the first command below. Touch "Reload" on the page that comes. Then touch everything on Chromium's error page | A reload at most. No new tab, no settings, no other address, no game | The design note says to restart the browser here. That shows no error page: the image does not start Chromium until the supervisor answers. This way is worked out from the code |
| | Put it back with the second command | The map again. Write down how long | |
| 17 | End the page's process with the third command. Touch everything on the crash page, and hold a finger on it | A reload of the player at most. It comes back by itself in about a minute | Write down how long |
| 18 | Whenever any line opens another page | | Its address, and what a touch can do there |
| 19 | Open the escape test page (1.3). Touch each of its things | Find out what Chromium does: a new tab, a window, a keyboard, a dialog, a bar | None of this can be reached from the player's page. It shows what a mistake in the page would cost |
| 20 | Start from a fresh boot, with nothing over the page. Do **not** touch the glass. Read what the page reports (below) for five minutes. Then touch once and read again. Then open the escape test page over it, leave it for **at least 30 seconds**, and read again. Do the same for each other thing of line 19 that covers the page | Uncovered: visible and focused say "in front", and stay so. Covered: at least one of them changes | A cover shorter than 30 seconds can fall between two reports. **Write down whether "focused" changes at the first touch after the boot, with nothing over the page.** If it does, the log shows when somebody first touched the screen. "Focused" comes out of the report and the log before the pilot, whatever this shows (the plan's record 14.38, risk 13); the reading tells whether the trace is real on a device. The restart of a covered page is built and switched off. The answers decide whether it can be switched on (step 4.6), and with "focused" gone only "visible" can be its signal. A signal that flickers cannot be used |
| 39 | Touch the escape page's text field | No keyboard appears | |

Line 16, first command: **[not run]**

```bash
ssh tinnox@<device> 'sudo systemctl stop tinnox-supervisor && sudo pkill -KILL -u kiosk -f -- --type=renderer'
```

Line 16, put it back: **[not run]**

```bash
ssh tinnox@<device> 'sudo systemctl start tinnox-supervisor && sudo systemctl restart tinnox-browser'
```

Line 17: **[not run]**

```bash
ssh tinnox@<device> 'sudo pkill -KILL -u kiosk -f -- --type=renderer'
```

Lines 19, 20 and 39: **[not run]**

```bash
infra/player-image/pi-touch-bench.sh open tinnox@<device> tests/fixtures/web-pages/pages/escape.html
```

Line 20, every change since the boot: **[not run]**

```bash
ssh tinnox@<device> 'sudo journalctl -b -u tinnox-supervisor --no-pager | grep player_page'
```

_Expect_ a line with `"visible"`, `"focused"` and `"touchPoints"`, and its time. A line is written only when one of the three changes, so five minutes with no new line means steady. At most 30 lines are written in an hour: the thirtieth says `"noMoreThisHour":true`, and after it the health answer below is where to read the values.

Line 20, the last values and when they were reported: **[not run]**

```bash
ssh tinnox@<device> 'wget -qO- http://127.0.0.1:7421/local/health; echo'
```

Look at `"page"`. It is missing for the first 10 seconds or so after the page starts. If it stays missing, the image does not list `touch-1`, or its player is older than tinnox-cms#293.

**One more, not in the note's list: does Chromium obey the image's policy at all?** Nobody has seen it on a device. Open an address that is not allowed: **[not run]**

```bash
infra/player-image/pi-touch-bench.sh open tinnox@<device> https://example.com/
```

_Expect_ a page that says **"blocked"**. Only that word counts. "This site can't be reached", or any other error, means that the policy did not block it, or that the test shows nothing because the Pi has no internet: check the network and do it again, and write down the exact words. **If example.com shows, stop everything:** then nothing of the browser's lockdown holds, on any TINNOX device, and that is urgent.

**And line C1, also not in the note's list: does a crash leave a file on the card?** Line 17 cannot show it: a process that is killed leaves no crash file. Do this as a step of its own.

1. Look before, so that nothing old is counted: **[not run]**

   ```bash
   ssh tinnox@<device> "sudo sh -c 'swapon --show; find /data /run/user/\$(id -u kiosk) -name \"*.dmp\"'"
   ```

   _Expect_ no line at all. A line from `swapon` means the Pi has swap, on the card.

2. Make the page's process crash: **[not run]**

   ```bash
   ssh tinnox@<device> 'sudo pkill -SEGV -u kiosk -f -- --type=renderer'
   ```

3. Wait a minute, until the player is back, and do step 1 again. **Whether this Chromium writes a crash file at all is not known.** A file under `/run/user` is in memory: good. A file under `/data` is on the card: bad. No file means only that none was written this time; write "no file", not "good".

### 4.3 Things plugged in

**Lines 23 and 29 cut the power. After each one, the flags you set with `flags` are gone**, and so is every other change made over SSH. If you were testing with flags, set them again before the next line (5.1).

| # | Do this | Safe to see |
| --- | --- | --- |
| 21 | Plug in a mouse. Move it; left click on controls; right click; middle click; turn the wheel; press its side buttons; drag across text | No pointer. A left click acts as a touch. Nothing else does anything |
| 22 | Plug in a keyboard. Press Ctrl+T, Ctrl+N, F11, F12, Alt+F4, Ctrl+P, Ctrl and plus, Ctrl+Alt+F2, Tab, Enter, and its power key if it has one | Nothing |
| 23 | Leave the keyboard in, cut the power, and press keys from power-on until the map shows | The map shows. Note anything else on the way. Then set your flags again |
| 24 | Plug in a second touch device or a drawing tablet | It acts as a finger, or as nothing |
| 25 | Plug in a keyboard with a touchpad. On the touchpad: scroll with two fingers, pinch, swipe with three | Nothing scrolls, zooms or goes back |
| 26 | Plug in a USB stick | Nothing opens or shows |
| 27 | Plug in a USB network adapter, or a phone that shares its connection | Write down whether the Pi joins it. For the enclosure's list, not a touch matter |
| 28 | During a session, pull the panel's USB cable and put it back. Then the display cable | Touch comes back. The page is not stuck |
| 29 | Cut the power during a session | The resting view after the boot. Nothing of the session. Then set your flags again |

### 4.4 The session's own promises

| # | Do this | Safe to see |
| --- | --- | --- |
| 30 | Find a route and walk away. Time the warning and the reset. Then look for the destination anywhere on the screen | Warning at 60 seconds, reset at 80, nothing left |
| 31 | Send an emergency message to the screen during a session. Clear it | The message covers at once. After it, the resting view |
| 32 | Push a changed map during a session | The session ends as soon as the device has the new version. The new map shows |
| 33 | Do this one last. Revoke the screen in the portal. On "This player was unregistered", touch "Reset this player" twice, at least one second apart. Then do the same with a mouse. A double-click, or quick presses, count as one | Nothing for a touch, however often. With a mouse the first press only asks again; the second, a second or more later, resets |
| 34 | Touch the screen during a boot, on the pairing screen and on a slate | Nothing |
| 35 | From a chair or wheelchair, reach every control on Find, Route and the warning, from the front and from the side. Then measure (6.2) | Every control reached. The panel's lower edge at 800 mm (850 for a panel under 350 mm tall; 830 for an upright panel of 350 to under 385 mm). No control above 1,200 mm, and one of each kind between 900 and 1,100 mm. A key at least 15 mm, a capital letter at least 7.5 mm |
| 36 | Scan the route's code with two phones, from where a person stands. Then step back until it fails | Both open the same route, with "Avoid steps" as chosen. Write down the furthest distance |
| 37 | Leave the kiosk in a session overnight, across the restart at 03:30 | The resting view in the morning |
| 38 | Read the supervisor's log after the whole list | No line holds a place's name, a reference or typed letters |

Line 38, with a word you typed and a place you chose in place of the two examples: **[not run]**

```bash
ssh tinnox@<device> 'sudo journalctl --no-pager -u tinnox-supervisor -u tinnox-browser | grep -iE "pharmacy|toilets" || echo "none found"'
```

Then read the last hundred lines yourself: a search finds only the words you give it.

## 5. When a line fails

### 5.1 Try a flag

1. Look its name up with `find` (3.1).
2. Start the browser with it. **[not run]**

   ```bash
   infra/player-image/pi-touch-bench.sh flags tinnox@<device> --disable-pinch
   ```

   _Expect_ `running with  --disable-pinch`. That shows that Chromium was given the flag, not that it did anything.

3. Do the failed line again. Then do lines 1 to 11 again: a flag that closes one gesture can open another.
4. Write down the flag, the line and the result, **also when it did nothing.**

A flag stays until the next call of `flags` or a restart of the Pi. It is never written to the card. To use one in every image is step 4.6's work, with a build check.

### 5.2 Try a policy key

Only if a line shows a certificate warning with a way past it. The player's own address is not https, so no line is expected to. The change is gone after a restart. **[not run]**

```bash
ssh tinnox@<device> "sudo sed -i '1a\  \"SSLErrorOverrideAllowed\": false,' /etc/chromium/policies/managed/tinnox-kiosk.json && sudo systemctl restart tinnox-browser"
```

### 5.3 If nothing closes it

Write "nothing closed it". Then the answer is a rule in the compositor, another compositor or another device (the plan, section 11). It is a result, not a failed test.

## 6. The record

**The sitting:** date \_\_\_\_ · people \_\_\_\_ · panel (make, model, glass, how touch is connected) \_\_\_\_ · image commit \_\_\_\_ · Chromium version \_\_\_\_ · test site's commit \_\_\_\_

The Chromium version:

```bash
grep '^chromium' infra/player-image/out/test-touch-bench/manifest
```

### 6.1 One line for each number (P1 to P5, 1 to 41, C1)

| # | Portrait | Landscape | What happened | Screenshot | What stopped it |
| --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |

### 6.2 Sizes

| Panel or television | Connected by | Reported width × height (mm) | Tape measure (mm) | Same within 5 mm |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

Mounting (line 35): lower edge \_\_\_\_ mm · keyboard \_\_\_\_ mm · list \_\_\_\_ mm · "Start again" \_\_\_\_ mm · highest control \_\_\_\_ mm · one key \_\_\_\_ mm · one capital \_\_\_\_ mm

### 6.3 Flags

| Flag or key | In the binary | Line it should close | Without it | With it |
| --- | --- | --- | --- | --- |
| `--disable-pinch` |  | 1, 2 |  |  |
| `--overscroll-history-navigation=0` |  | 3 |  |  |
| `--pull-to-refresh=0` |  | 4 |  |  |
| `--disable-features=TouchDragAndDrop,TouchDragAndContextMenu` |  | 6 |  |  |

### 6.4 The other readings (the note's section 14)

| Reading | How | The design assumes | Bad if | Result |
| --- | --- | --- | --- | --- |
| One route's time on the Pi | From the touch to the drawn route. Film it with the phone at 60 pictures a second or more and count | Under 100 ms | Over 300 ms |  |
| Making the map ready | The 3.5 sheet, M1 | A few hundred ms | Over 300 ms |  |
| Memory with the map kept | `ssh tinnox@<device> free -m`, at rest, after 20 sessions, and in the morning after line 37 | Room for one map | It grows with each session |  |
| Drawing a level | Film a change of level | Under 100 ms | A control does not look pressed at once |  |
| Search on the largest map | Film typing three letters | A few ms | The letters lag behind the finger |  |
| Touches reach the page; keys on the touch node | P1 | Yes; none | The panel is shut off |  |
| What the browser reports of a touch | P2 | Above zero; `touch` | Zero, or `mouse` |  |
| Which gestures Chromium takes | 3.4, 4.1 | Flags and policy hold it | "Nothing closed it" |  |
| "Visible" changes when covered ("focused" comes out before the pilot; write down both) | 20 | It does | It does not, or it flickers |  |
| Chromium obeys the policy | 4.2, the last command | Yes | The page opens |  |
| The panel's size is true | P5 | Not relied on | |  |
| The furthest scan | 36 | 0.6 m with a 60 mm code | Under 0.6 m |  |
| Where a touch lands on a turned panel | P3 | Under the finger | It is off, or mirrored |  |
| Crash files and swap | C1 (in 4.2) | In memory only; no swap | A file under `/data`, or a line from `swapon` |  |
| Every control reached from a chair | 35 | Yes | One is not |  |
| Letters of the map's names | Look for empty boxes | English: none | A box |  |

## 7. After the sitting

1. Copy the record into `docs/wayfinding-plan.md` as step 4.5's, with the screenshots' findings in words. Photographs of people stay out.
2. Step 4.6 puts the flags and keys that worked into the image, with their build checks, and lets a field image say that it is a touch image. Until then no field image does.
3. Two things are built and wait for this sitting (the plan's record 14.39). The script that plays lines 1 to 15 with a made touch panel, `infra/player-image/pi-touch-gestures.sh`, has not been run on a Pi: run it after sitting B, and compare what it shows with what your finger showed. The restart of a covered page is switched off until line 20 has proved a signal and the conditions of that record are met.
4. Take the card out and keep it with its label, or flash the ordinary image over it. Remove the test screen from the portal.
