# Wayfinding step 3.5: run sheet for the sitting at the Raspberry Pi 5

Board card: CMS-117. Plan: `docs/wayfinding-plan.md`, phase 3, step 3.5. Written 2026-12-23, by reading the code and the documents.

**Nothing in this sheet has been tried on a device.** No release that shows maps has been built or signed. If a command fails or a screen looks different from what is written, write down what you saw and stop at that step. That is part of the test.

## 0. What this is

**The question:** does a TINNOX screen show a wayfinding map well enough on a Raspberry Pi 5: turned to the person in front of it, readable from where they stand, with a code their phone can scan, for a day without trouble?

**The gate of phase 3:** a screen shows the map turned to its viewer, and its code opens the route from that screen. Checks S3 and S8 decide it.

**The rig:** the bench Pi 5 with its test image (it has SSH; the field image has none, so do not use it here), a monitor that can stand upright, a Mac with this repository, a phone on mobile data, a tape measure.

**The order, and why it takes several days:**

| When | What | Section |
| --- | --- | --- |
| Any day before | The early look: the browser player on the Pi, no device release | 2 |
| Day 1 | The first device release is offered; it installs in the night | 1.3 |
| Day 2 | The first release's soak | 1.3 |
| Day 3, evening | The second device release is offered; it installs in the night | 1.4 |
| Day 4 | The sitting: set-up, checks, measurements | 3, 4 |
| Day 4 to day 5 | The day's soak | 5 |

A device starts a new release only in its update window (02:00 to 05:00 local time unless its card says otherwise), and waits 20 hours between two attempts. So the two releases take at least two nights.

**Words used here:**

- _First release:_ **0.10.0**, the device release that can read a stored map but does not keep one. It shows no map.
- _Second release:_ **0.11.0**, the device release that keeps and shows maps. A device takes it only after it has run the first.
- _Sequence:_ a release's number in the update system, a whole number that only goes up. The screen's Overview tab shows the one its player last reported, as `release r<number>`; the Pi says it itself, with the update's result (1.3, step 12).
- _The invented map:_ `apps/wayfinding-web/dev-map-v2/shopping-centre.json`, a made-up shopping centre. Every expected value in this sheet comes from it. Your own map is your choice, and the sheet works without one.
- `<…>`: a value to fill in. `<device>` is the Pi's address on the network, for example `tinnox-<serial>.local`.

A threshold marked **proposed** is not in the plan. It is for Michael to accept or change before the sitting.

## 1. Before the sitting

### 1.1 The checklist

Do these in order. Section 1.7 lists what the documents do not say; read it first.

| # | What must be true | Who | Done |
| --- | --- | --- | --- |
| P1 | The release numbers are decided: **done**, 0.10.0 and 0.11.0 (Michael, 23 December 2026). The thresholds in this sheet are accepted or changed: open | Michael | [ ] |
| P2 | These are on `main`, merged in this order: pull request 286 (the optional `touch` object on version 7's map), 279 (this sheet), 281 (the first release's number). **0.10.0 must not be built before 286 is merged:** once a released player reads version 7, the object can no longer be added to it. **The second release's change (282) is not on `main` yet** | A session writes them, Michael merges | [ ] |
| P3 | The test site runs current `main`, and `map.test.tinnox-one.com.au` answers (1.2) | Michael | [ ] |
| P4 | The Pi is paired with a screen of the test organisation, and that screen is on a release channel (1.3, steps 1 and 9) | Michael | [ ] |
| P5 | The first release is built, signed, uploaded, recorded and offered (1.3) | Michael | [ ] |
| P6 | The Pi says that it runs the first release, and its soak has passed (1.3, step 12) | Michael | [ ] |
| P7 | The second release's change (pull request 282) is reviewed and merged, only after 0.10.0 is built and signed (P5) | A session writes it, Michael merges | [ ] |
| P8 | The second release is built, signed, uploaded, recorded and offered (1.4), and the Pi says that it runs it | Michael | [ ] |
| P9 | Wayfinding is switched on for the test organisation (1.5) | Michael | [ ] |
| P10 | The map is published; the links, the Wayfinding apps and the playlists exist (1.6) | Michael, or an Admin | [ ] |

### 1.2 The test site

The Pi's image talks to `https://app.test.tinnox-one.com.au` and to nothing else, so the sitting needs the test site. A stack on the Mac will not do for the device.

1. **Does the test site's stack know the map's address?** In AWS CloudShell:

   ```bash
   aws cloudformation describe-stacks --stack-name tinnox-cms-test --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
   ```

   _Expect_ a line `MapOrigin` with `https://map.test.tinnox-one.com.au`. **If it is not there, the stack must be updated from the current `infra/aws/environment.yml` before anything else**: the site's release script stops when it is not given the map's host name. No document gives the command for that update (section 1.7, gap 1). Make it as a change set, keep every present parameter, and read the list of changes before you run it: it must not replace the server or its data disk. If it would, stop and ask.
2. **The map's name.** If the domain's DNS is not in this AWS account, add an A record for `map.test.tinnox-one.com.au` to the server's address (the output `ServerPublicIp`), as `infra/aws/README.md` says (the test site's stacks, step 2).
3. **The setting.** In CloudShell, in a checkout of `main`, run the set-up script again. It writes the setting `api/MAP_ORIGIN` and keeps every secret that exists.

   ```bash
   infra/aws/bootstrap.sh test
   ```

4. **The site's release.** On GitHub: Actions, **Deploy**, Run workflow, on `main`. Approve it when asked. It runs the database migrations too.
5. On the Mac, open `https://map.test.tinnox-one.com.au`. _Expect_ a page over https with no certificate warning. It says that a map opens from a link; that is right, since you gave it none.
6. Open `https://app.test.tinnox-one.com.au` and sign in. _Expect_ the portal as usual, and the Pi's screen still **In sync**.

_Write down:_ the commit that was deployed, and the date.

### 1.3 The first release: cut, offer, soak

**Where:** the GitHub workflow **Player release** is for production only. It cannot sign for the test site. The test site's releases are built and signed by hand on the Mac that holds the test key (`~/tinnox-keys/release-1.pem`).

**Choose two numbers first**, and write them in the record:

- `<n1>`, the first release's sequence. It must be above every sequence already on the test file host and above the one the Pi runs. Releases 2 to 7 have been used there (7 is 0.9.0, built from b91a7699a2e4: it reads 1 and 2 and writes 2). **8 is this first release:** 0.10.0, built from `main` at e8889990cb5f and signed on 23 December 2026 with `--min-sequence 7`; its manifest says that it reads 1, 2 and 3 and writes 2, and its SHA-256 is `01b5e8fe05bb171285c52237bd0e8baea1d9386e5f420b84dad9ef3e4a23d044`. When this was written it was not yet uploaded, recorded or offered. To be sure, list the bucket (step 6 names it) and read the `sequence` that step 1 prints. The test key signs 1 to 999999.
- `<m1>`, the oldest release a device may still go back to. **Proposed:** the sequence the Pi runs now, if that release came from the file host; if the Pi still runs its image's built-in release, `<n1>` itself. (0 is allowed, but leaves every older signed release installable.)

**Steps, on the Mac:**

1. Read what the Pi has now, and write both answers down:

   ```bash
   ssh tinnox@<device> 'head -20 /opt/tinnox/BUILD-INFO; journalctl -b -u tinnox-supervisor | grep child_started | tail -1'
   ```

2. Take a clean checkout of `main` at the release's commit. `git status --short` prints nothing. Check that CI is green for that commit. Then:

   ```bash
   npm ci
   ```

3. Build:

   ```bash
   npm run player-release -- build --origin https://app.test.tinnox-one.com.au --file-host https://player-releases.test.tinnox-one.com.au --sequence <n1> --min-sequence <m1> --version "$(git rev-parse --short=12 HEAD)" --out ~/tinnox-releases/<n1>
   ```

   _Expect_ a new folder and a file `<n1>.BUILD-INFO` beside it. Open `release.json` in the folder: for the **first** release its `state` must say it reads 1, 2 and 3 and writes **2**. If it writes 3, stop: the second release's change is already in.

4. Sign:

   ```bash
   npm run player-release -- sign ~/tinnox-releases/<n1> --roots infra/player-image/trust/roots.json --keyset infra/player-image/trust/keyset.json --key-file ~/tinnox-keys/release-1.pem
   ```

   _Write down_ the manifest's SHA-256 that it prints. Step 8 needs it, copied and not retyped.

5. Check that this AWS CLI can refuse to overwrite. _Expect_ a line; with none, update the AWS CLI first.

   ```bash
   aws s3 cp help | grep -- --no-overwrite
   ```

6. Upload, with your own AWS sign-in. `<BucketName>` is the output of the release file host's stack.

   ```bash
   b=<BucketName>; p=player-device-linux; n=<n1>
   d=$(mktemp -d); c=$(mktemp -d)
   aws s3 cp "s3://$b/$p/$n/" "$d/$p/$n/" --recursive
   npm run player-release -- publish --base "$d" --tree ~/tinnox-releases/$n
   aws s3 cp "$d/$p/$n/" "s3://$b/$p/$n/" --recursive --no-overwrite --exclude '.*' --exclude '*/.*'
   aws s3 cp "s3://$b/$p/$n/" "$c/$n/" --recursive && diff -r "$d/$p/$n" "$c/$n"
   ```

   _Expect_ the first copy to bring nothing (the number is unused; if it brings files, stop and take a higher number), and `diff` to print nothing.

7. Check that it is served:

   ```bash
   curl -sI https://player-releases.test.tinnox-one.com.au/player-device-linux/<n1>/release.json
   ```

   _Expect_ `200` and no `content-encoding` line. `infra/aws/README.md`, "The release file host", step 5, has the full list of checks.

**In AWS CloudShell, in a checkout of the released commit** (never on the server). `<staff>` is your staff handle, never an e-mail address:

8. Record the release:

   ```bash
   infra/aws/provision.sh test player-update release-publish --product player-device-linux --sequence <n1> --manifest-sha256 <hex> --keyset-version 1 --executed-by <staff>
   ```

9. Only if the screen is on no channel yet, put it on one. `<display id>` is in the address of the screen's page in the portal. A channel's name never names a customer.

   ```bash
   infra/aws/provision.sh test player-update display-assign --display <display id> --product player-device-linux --channel <channel> --executed-by <staff>
   ```

   _Expect_ the answer to name the screen and its organisation. Check both. The channel must exist already; step 10 makes a new one, so for a new channel do step 10 first.

10. Make the first offer. **This reaches every unpinned screen on the channel.** Check that the channel holds only the bench's screens before confirming with `--first-channel`. Omit the flag if a channel of this product on the test site already offers the release.

    Every operator must use a checkout that includes CMS-328. An older checkout skips the first-offer check and takes a different lock, so concurrent moves can bypass the safeguard.

    ```bash
    infra/aws/provision.sh test player-update channel-move --product player-device-linux --channel <channel> --sequence <n1> --first-channel --executed-by <staff>
    ```

11. Wait for the night. The Pi asks about every hour, downloads in the background, and switches inside its window. The switch itself should show black for a few seconds only; the last one measured took about 2.1 s.

12. In the morning, ask the Pi what it runs. The screen's Overview tab shows the release too, but not the update's result.

    ```bash
    ssh tinnox@<device> 'wget -qO- --header "X-Tinnox-Local: 1" http://127.0.0.1:7421/local/update/status; echo'
    ```

    _Expect_ `"release":{"sequence":<n1>,"version":"<commit>"}`, where `<commit>` is the one step 3 was built from, and `"last":{"result":"confirmed","sequence":<n1>}`. Any other `result` (`failed`, `cut_off`, `stopped`, `inconclusive`, `environment`, `demoted`, `rejected`), or another sequence under `release`, means that it did not go well. Then stop and read:

    ```bash
    ssh tinnox@<device> 'journalctl -b -u tinnox-supervisor | grep -E "update_|child_started|state_incompatible" | tail -40'
    ```

**The soak.** The documents ask only that the first release is confirmed on **every** screen of the channel before the second is offered. They give no length. **Proposed: one full day after step 12**, with one 03:30 browser restart in it. It passes when:

- [ ] step 12's first command still prints `<n1>` and `confirmed`;
- [ ] the screen is **In sync** with no delivery error, and still plays what it played before;
- [ ] this prints `NRestarts=0` three times:

  ```bash
  ssh tinnox@<device> 'systemctl show -p NRestarts tinnox-browser tinnox-compositor tinnox-supervisor'
  ```

Do not push a map to the Pi during this soak. The first release refuses it: the Overview tab says `manifest_unsupported_version` and the old content stays. That is right, not a fault.

### 1.4 The second release: cut and offer

1. Merge the second release's change only now, after P5's build. Its list is in `docs/wayfinding-plan.md` section 14.22. Once it is merged, `main` can no longer give a first release: a corrected 0.10.x can then only be cut from a branch that starts at the commit 0.10.0 was built from.
2. **Decide about the way back first.** Once the second release has run on a device, that device can go back to the first release and to nothing older. The bench Pi's image was flashed on 20 December 2026, before maps, so its built-in release cannot read the new storage: if both releases on the card were ever lost, the Pi would show a holding page while it fetches one again. If you would rather have a built-in release that still plays, flash an image built from the first release's commit before this step (section 1.7, gap 6).
3. Repeat section 1.3, steps 2 to 12, with `<n2>` above `<n1>`. **Proposed for `--min-sequence`: `<n1>`**, because nothing older can read what the second release writes. In step 3 its `state` must say it reads 1, 2 and 3 and writes **3**.
4. _Expect_ in the morning, from step 12's first command: `"release":{"sequence":<n2>,…}` and `confirmed`.

**If the Pi still says `<n1>`:** the portal does not say why. Look for `state_incompatible` with step 12's second command. It means the Pi was not on the first release.

### 1.5 Switch wayfinding on

In AWS CloudShell, in a checkout of the deployed commit. The organisation's id is the one its provisioning printed.

```bash
infra/aws/provision.sh test org-feature set wayfinding on --org <organisation id> --request-ref <reference> --executed-by <staff>
```

_Expect_ in the portal, after signing in again: **Apps › Wayfinding** opens and no longer says "Wayfinding is not switched on". The organisation also needs a licence that counts, or the portal is read-only.

### 1.6 The map, the links, the apps, the playlists

You need the Admin or Owner role to publish the map.

1. **Apps › Wayfinding › Create map.** Name it "Bench shopping centre". Open it, choose **Import map file**, and give it `apps/wayfinding-web/dev-map-v2/shopping-centre.json` from the checkout. _Expect_ "The map passed the check".
2. **Publish** that version. _Expect_ the preview of what visitors will see, then **Published**.
3. **Links › Make link**, twice. The starting place cannot be changed later.

   | Label | Starting place |
   | --- | --- |
   | Bench portrait | Main Entrance (Ground) |
   | Bench landscape | Information Desk (Ground) |

   For each, choose **Show code and address** and scan the code from the Mac's screen with the phone on mobile data. _Expect_ the map page to open with that starting place. If it does not open here, it will not open from the Pi: fix this first.

4. **Add Wayfinding app**, twice:

   | Name | You are here | Direction | Code on the screen | Screen shape in the preview |
   | --- | --- | --- | --- | --- |
   | Bench portrait | Main Entrance (Ground) | North (0°) | Bench portrait | Portrait |
   | Bench landscape | Information Desk (Ground) | East (90°) | Bench landscape | Landscape |

   _Expect_ the words under the preview to say that the directory lists 119 places.

5. **Playlists.** Make three:

   | Playlist | Items |
   | --- | --- |
   | Bench portrait | The app "Bench portrait" only, **240 seconds** |
   | Bench landscape | The app "Bench landscape" only, **240 seconds** |
   | Bench soak | The app of the shape you will soak, 240 s; an image, 10 s; a 1080p video of over 50 MB |

   **Why 240 seconds:** a map is added with 60 seconds. The directory of this map needs about 170 s in landscape and 190 s in portrait to turn all its pages, and by the code it starts again at page 1 at each turn. At 60 s only about the first third would ever be seen.

**A screen in each orientation.** One Pi can do both, one after the other: it always sends an upright picture for a landscape monitor, and the portal turns it. For the portrait kiosk, stand the monitor on its side and set **Rotation** on the screen's **Canvas** tab to "90° clockwise" or "90° counter-clockwise", whichever is upright. For landscape, set it back to "None". With two Pis, pair each with its own screen; both must go through 1.3 and 1.4.

### 1.7 What the documents do not say

Found while writing this sheet. None stops the sitting if you know it.

1. **No document gives the update of the test site's stack** that the map's address needs. `docs/wayfinding-plan.md` section 14.16 says that 14.11 has the steps; it names the parts, not an order or a command. The order in 1.2 is put together here from the scripts, and has not been run.
2. **No single runbook cuts a release for the test site.** The pieces used in 1.3 come from `infra/player-image/trust/README.md` (the key), `infra/aws/README.md` (the upload), `docs/linux-player-update-design.md` section 14.2 (the order) and the release tool's own help (the build). The build command with the test site's values is put together here and has not been run.
3. **No soak length is written** for the first release. One day is proposed.
4. **There is no list of used sequences.** Read the bucket and the device.
5. **No document says which `--min-sequence` to give.** The two values in 1.3 and 1.4 are proposals.
6. **The built-in release.** A new test image built from the first release's commit would have a built-in release that can read the new storage (`infra/player-image/README.md` sections 2, 3 and 19.1). Give it a `TINNOX_FACTORY_SEQUENCE` of its own, above `<n1>` and below `<n2>`, because one number must never name two releases. It means flashing and pairing the Pi again, just before 1.4, step 3. No document describes this order; it is worked out from the design's rules and has not been tried.
7. **The staff tool does not check the order of the two releases.** It moves a channel to the second even when a screen never ran the first, and the refusal shows only in the device's own log.
8. **The staff tool does not compare the hash with the file host.** A wrong hash makes every device refuse the release, and the only cure is the next number.
9. **A push does not check a screen's player.** The portal lets you push a map to a screen that cannot show it: a browser player below 0.10.0, or a device below 0.11.0. This is the rule web pages have too (`docs/wayfinding-plan.md` section 14.26). The screen keeps its old content, and its Overview tab shows `manifest_unsupported_version`.
10. **Closed:** the portal shows which release a screen runs, on its Overview tab, since pull request 284 (`docs/wayfinding-plan.md` section 14.29). It keeps it for a limited time after the screen's last report. The proof stays the Pi's own answer (1.3, step 12).

## 2. An early look, with no device release

**What it is:** the browser player as a tab in the Pi's own Chromium, on an ordinary Raspberry Pi OS. It shows maps today. It can be done on any day, and answers the drawing speed, and most of the reading distances, before any release is cut.

**What it needs:**

- **A second microSD card** with Raspberry Pi OS (64-bit) with desktop, set up as in `docs/hardware-test-pi5-round-1.md` sections 1 to 4 (user `tinnox`, name `tinnox-pi`). The TINNOX image cannot do it: its Chromium opens only the player on the device and has no tabs. Leave that as it is. Take the TINNOX card out, put it aside, and put it back afterwards.
- A keyboard and a mouse on the Pi.
- One of the two stacks below.

**Does plain `http` on the local network work? No.** The player keeps its files with the browser's offline storage and checks them with the browser's own hashing (the service worker, Cache Storage and `crypto.subtle`). A browser gives those only to a page on `https` or on `localhost`. An address such as `http://192.168.1.10:5174` has none of them. No setting should be changed to get round that; both stacks below meet the rule.

| Stack | Ready? | How the Pi reaches it | What it can show |
| --- | --- | --- | --- |
| **A. The Mac's own stack, through an SSH tunnel** | Yes, today | The tunnel makes the Mac's ports the Pi's own `localhost`, which counts as secure | The drawing, the speed, the reading distances, whether a phone **reads** the code. The code's address opens on no phone |
| **B. The test site**, `https://player.test.tinnox-one.com.au` | After section 1.2 | Straight over https | All of A, and the code opens the route on a phone |

Use A now, and B again once the test site is up, if you want the phone part before the sitting.

**Steps for stack A:**

1. On the Mac, in the main checkout on current `main`, make sure `.env` has the line `MAP_ORIGIN=http://localhost:5175` (it is there, commented out, in `.env.example`). Without it a link has no address and the screen draws no code.
2. Start the stack and leave it running:

   ```bash
   npm run start:built
   ```

3. Switch wayfinding on for the local organisation, then do section 1.6 in the portal at `http://localhost:5173`. Skip the phone's scan.

   ```bash
   npm run org-feature -- set wayfinding on --org <local organisation id> --request-ref bench --executed-by <staff>
   ```

4. In another Terminal tab, open the tunnel and leave it running:

   ```bash
   ssh -N -R 4000:127.0.0.1:4000 -R 5174:127.0.0.1:5174 tinnox@tinnox-pi.local
   ```

5. On the Pi, open Chromium at `http://localhost:5174`. Use exactly that address. Pair it with a new screen, assign "Bench landscape", push. Press F11 for full screen.
6. Do checks S1 to S7 of section 3 as far as they go, S9 to S11, and measurements M1 and M2 of section 4. Write the results in the column "Early look".
7. For portrait, turn the monitor, set the screen's Rotation, assign "Bench portrait", push.

**What the early look cannot show:** the TINNOX image's fonts (Raspberry Pi OS has others), the supervisor's own storage of a map, a map read with the browser's profile in memory, an update of the player, the kiosk itself, and a day's soak that counts for the product. With stack A, also the route on the phone.

## 3. The sitting

Do the whole table once in portrait and once in landscape. Write each result in section 6.

**Set-up:**

1. The Pi says that it runs `<n2>` (1.3, step 12). On the screen's Overview tab: **In sync**, no delivery error.
2. Mount the monitor at the height it would have on site. Write down its size, its resolution and the height of its centre.
3. Set the Canvas tab for the orientation (section 1.6) and save.
4. Assign the playlist of that orientation and push.

**Checks:**

| # | Do | Expect |
| --- | --- | --- |
| S1 | Watch the screen after the push | The map appears within a few minutes. The Overview tab says **In sync**. Never "This map cannot be shown." |
| S2 | Look at the layout | Portrait: the map above, the directory and the code below. Landscape: the map on the left, the directory and the code on the right. Nothing cut at an edge |
| S3 | Stand in front of the screen. Imagine you face the way the app says (portrait: north; landscape: east) | What is ahead of you on the site is at the **top** of the map. In portrait, Main Gate is behind you, so toward the bottom. In landscape, east is at the top |
| S4 | Find "You are here" | The mark is at Main Entrance (portrait) or Information Desk (landscape), on the level named Ground, and is the first thing you find |
| S5 | Read the directory's first page, using the values below | Names, levels, minutes and arrows as below. An arrow points the way you would set off, seen from where you stand |
| S6 | Watch the directory for the whole 240 s, with a stopwatch | The page mark ("1 / N") goes to the last page within the 240 s. Every page stays long enough to read. Count the pages: about 15 in portrait, 9 or 10 in landscape |
| S7 | Look for empty boxes or missing signs in the map and the directory | None. The characters are listed under M3 |
| S8 | Phone on mobile data, camera app. Stand where a visitor would stand, **1.0 m** from the screen (proposed). Scan the code. Then pick a shop on the phone | The phone opens the map with this screen's place as the start, and draws a route from it. **This is the gate** |
| S9 | From S8, step back until the phone no longer reads the code, then come forward until it does | Write down the farthest distance that works; try two phones if you can. A common rule of thumb is ten times the code's side: about 0.4 m (portrait) and 0.5 m (landscape) on a 24-inch monitor, 0.5 m and 0.7 m on a 32-inch. **So a failure at 1.0 m would be no surprise** |
| S10 | Measure the side of the black pattern on the glass, without its white edge | By calculation, on a 1920 × 1080 picture: portrait 146 pixels, landscape 196 (177 and 238 with the white edge). On a 24-inch monitor about 40 mm and 54 mm; on a 32-inch about 54 mm and 72 mm |
| S11 | Reading distance: see M4 |  |
| S12 | Take the network away (pull the cable, or turn the Wi-Fi off at the router) for ten minutes, then give it back | The map stays, and turns its pages. The portal shows the screen as out of contact, then **In sync** again |
| S13 | With the network away, pull the Pi's power, wait ten seconds, plug it in | The map comes back with no network |
| S14 | On the map's page, import the same file once more and publish the new version | The map's page says that 1 screen has been given an older version of this map (2, if you used two). The screen keeps the old one until you push it. After the push the notice is gone and the screen is **In sync** |

**Expected values, worked out from the invented map on a Mac:**

| Portrait: at Main Entrance, facing north | Level | Minutes (step-free) | Arrow |
| --- | --- | --- | --- |
| Alder Outfitters | Level 1 | 2 (3) | Ahead |
| Delphine Dresses | Level 2 | 2 (3) | Ahead |
| Sole Street | Ground | 1 | Ahead |
| Bean Theory | Ground | 1 | Ahead |
| Main Gate | Outside | 3 | Behind |
| Loading Dock | Outside | 7 | Behind |

| Landscape: at Information Desk, facing east | Level | Minutes (step-free) | Arrow |
| --- | --- | --- | --- |
| Alder Outfitters | Level 1 | 1 (2) | Behind, to the left |
| Sole Street | Ground | 1 | Behind |
| Bean Theory | Ground | 1 | Ahead |
| Lift A (the one in the Car park) | Car park | 1 (2) | Behind, to the right |
| Loading Dock | Outside | 8 | Ahead |

The directory has 119 rows in both, in groups: the shops by category first (fashion, food, health, services, leisure, home, technology, major stores), then the entrances, parking and the rest.

**Proof for the record:** a photo of each orientation from where a visitor stands, one of the phone's route, and a picture of the screen itself:

```bash
ssh tinnox@<device> 'sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) WAYLAND_DISPLAY=wayland-0 grim -s 0.5 /tmp/screen.png' && scp tinnox@<device>:/tmp/screen.png .
```

## 4. Measurements nobody has made

### M1. How long the Pi takes to prepare a map

When a map first comes on, the player works out the whole directory (238 route searches on the invented map) before it draws. On a Mac it took 29.5 ms the first time in Chromium, and 10 to 12 ms after. The page does nothing else meanwhile.

**With what exists: only in the early look**, on Raspberry Pi OS with stack A:

1. On the Mac, stop `npm run start:built` and run `npm run dev` instead. The function names stay readable that way.
2. On the Pi, reload the player's page, wait for the map, and press F12. Open the **Performance** tab.
3. Press the record-and-reload button. Stop it once the map is on the screen.
4. Press Ctrl+F in the recording and look for `prepareWayfindingKioskV2`. Write down its **total time**.
5. Do it five times. Write down all five.

**Pass (proposed): the slowest is 300 ms or less.** The plan says "a few hundred ms".

**On the TINNOX image it cannot be measured with what exists.** Nothing in the player writes the time down, and the image has no developer tools, on purpose. The hardware is the same and the Chromium close, so the early look's number should be a fair guide; that is a judgement, not a measurement. The smallest way, _as a proposal, not built:_ the player notes the bytes, the read time and the preparation time of the last map, and shows them in its diagnostics panel. The panel opens with the `d` key, which the image's keyboard rule blocks, so how to read it on the device needs a decision too.

### M2. How long the Pi takes to draw it

In the same recordings, read the long task that holds the drawing, straight after the preparation, and the layout and paint after it. On the Mac the first drawing took 9 ms. **Pass (proposed): 100 ms or less.** This part belongs to step 1.7 of the plan as well.

### M3. Whether the image's fonts have every sign

The image holds two font families, DejaVu (core) and Liberation. The invented map's own text is plain English letters. The signs to look for:

| Sign | Code | Where it is drawn |
| --- | --- | --- |
| → | U+2192 | An entrance on the map |
| ♿ | U+267F | Accessible toilet, accessible parking |
| ⇅ | U+21C5 | A lift |
| é | U+00E9 | The category "Cafés …" |
| … | U+2026 | A name too long for its place |
| · | U+00B7 | Between the parts of a directory line |

All other signs are plain letters and marks: F, C, i, P, WC, AED, `$`, `+` and the like.

1. Ask the image which fonts have the three rare ones:

   ```bash
   ssh tinnox@<device> 'fc-match system-ui; for c in 2192 267f 21c5; do echo "U+$c:"; fc-list ":charset=$c" family; done'
   ```

   _Expect_ at least one family under each. If `fc-list` is not on the image, skip to step 2: the screen decides anyway.

2. Take the picture of section 3 and look at each sign in it at full size (leave `-s 0.5` out).

**Pass:** every sign is drawn, none as an empty box. A customer's map can hold any letters. Names in Chinese, Arabic or Thai have no font on this image and would show boxes; the invented map does not show that.

### M4. Whether the text is readable from where people stand

The text sizes follow the screen's **short** side. Calculated for a 24-inch and a 32-inch monitor (16 to 9):

| Text | Share of the short side | Capital letters, 24-inch | Readable to, 24-inch | Capital letters, 32-inch | Readable to, 32-inch |
| --- | --- | --- | --- | --- | --- |
| Level name | 4.5 % | 9.7 mm | 1.9 m | 12.9 mm | 2.6 m |
| "You are here" | 3.4 % | 7.3 mm | 1.5 m | 9.8 mm | 2.0 m |
| A name in the directory | 3.2 % | 6.9 mm | 1.4 m | 9.2 mm | 1.8 m |
| A name on the map | 2.6 % | 5.6 mm | 1.1 m | 7.5 mm | 1.5 m |
| The line under a directory name | 2.4 % | 5.2 mm | 1.0 m | 6.9 mm | 1.4 m |

"Readable to" uses a common rule of thumb, 200 times the height of a capital letter. It is a guide for what to expect, not a result.

1. Mark 1.0, 1.5, 2.0 and 3.0 m on the floor.
2. Ask someone who has not seen the screen, with their usual glasses, to read aloud from each mark: the level's name, "You are here", three directory names, the line under each, three names on the map.
3. Write down the farthest mark at which each is read with no mistake. Do it with two people if you can.

**Pass (proposed):** everything is read at 1.0 m, and the directory names, "You are here" and the level's name at 1.5 m.

### M5. Whether a large map can be read into memory

A map may be up to 8 MiB. The invented map's public part is 0.1 MB, so **it does not test this**, and there is no larger map in the repository. The device's browser keeps its profile in memory (256 MiB at most) and once failed to read a 16 MiB file by another method.

**It cannot be measured with what exists.** Two small ways, _as proposals, not built:_

- **(a) Without the Pi, recommended first:** add an 8 MiB file to the existing check of large files (`infra/player-image/check-large-media.sh`), which already runs the image's own Chromium in a container, and read it the way the player reads a map. It shows whether the read works; it says nothing about the Pi's speed.
- **(b) On the Pi:** a small script that writes a made-up map near the limits, from the site the route finder's limits test already builds (`packages/domain/src/wayfinding-route-v2.limits.test.ts`). It is imported, published and pushed like any map. It shows the reading, M1 and M2 at the largest size, and the phone's side of M6.

**Pass (proposed), when one exists:** the map is shown, and M1's time is written down with no pass mark, because it decides whether the limits stay.

### M6. Step 1.7's measurements that can share the sitting

Step 1.7 asks whether the limits (20,000 features, 100,000 coordinates, 8 MiB) hold on a mid-range phone and on the Pi 5.

| What | With what exists |
| --- | --- |
| The invented map on the Pi | M1 and M2 |
| The invented map on a phone | From S8: with a stopwatch, the time from tapping the scanned address to the map drawn, and from choosing a shop to the route drawn. By hand, so to about half a second |
| How smoothly the phone's map moves | Move and turn it for 30 seconds. Write "smooth", "some jumps" or "hard to use", and the phone's model |
| Anything near the limits, on the Pi or the phone | Not possible without M5's map (b) |

**Pass (proposed), on the invented map:** the map is drawn within 5 s on mobile data, and a route within 1 s.

## 5. The day's soak

**Leave running:** the playlist "Bench soak" on the orientation you trust least after section 3 (portrait, unless the sitting says otherwise), network connected, for **24 hours** that include 03:30. Do not touch the Pi, do not push, and do not offer a release.

**Expected in the night, not a failure:** at 03:30 the image restarts the browser. The screen is dark for a few seconds, and memory starts again from a low value.

**Take these readings** at the start (one hour after the push), just before you go to bed, in the morning, and at the end:

```bash
ssh tinnox@<device> 'date; uptime; free -m; vcgencmd measure_temp; vcgencmd get_throttled; df -h /data /run/user/$(id -u kiosk); systemctl show -p NRestarts tinnox-browser tinnox-compositor tinnox-supervisor'
```

**At the end, also:**

```bash
ssh tinnox@<device> 'sudo sh -c "tail -n 40 /data/player/log/watchdog.log; tail -n 40 /data/player/log/update.log"; journalctl -b -u tinnox-browser-nightly --no-pager | tail -5; journalctl -b -p warning --no-pager | tail -40'
```

```bash
infra/player-image/pi-checks.sh --read-only tinnox@<device> | tee pi-checks.txt
```

Use `--read-only`: without it the script stops the player. Optionally, while the soak runs, `infra/player-image/pi-card-writes.sh tinnox@<device>` measures for 30 minutes what the card is made to write, and does not disturb the player.

**In the portal, at the end:** the screen's Overview tab, and the **Playback** report for the day. The report lists a map under its Wayfinding app's name, as an app. Expected plays of each item: 86,400 divided by the length of the playlist in seconds. With a map of 240 s, an image of 10 s and a video of 60 s that is 86,400 / 310, about 278.

**What counts as a failure:**

| # | Failure | From |
| --- | --- | --- |
| K1 | The screen is black, frozen, or shows anything but the playlist when you look | The plan |
| K2 | "This map cannot be shown." at any time | The plan |
| K3 | `NRestarts` above 0 for any of the three, or a line in `watchdog.log` that restarts the browser (the one at 03:30 is not one) | Proposed |
| K4 | `uptime` shorter than the soak: the Pi restarted | Proposed |
| K5 | Memory in use at the end more than 100 MB above the morning's reading, with the same item on the screen | Proposed |
| K6 | Temperature of 80 °C or more, or any answer but `throttled=0x0` | Round 1's pass level |
| K7 | The screen is not **In sync** at the end, or shows a delivery error | Round 1's pass level |
| K8 | Plays of the map more than 2 % away from the expected number | Proposed |
| K9 | The Pi no longer says `<n2>` and `confirmed` (1.3, step 12) | The update design |

Not seen by this soak: a short loss of contact in the night, because the portal shows only the latest report. An offline alert on the screen, if one is set up, would tell.

## 6. The record

Fill in one line for each check. "Early look" is optional. Thresholds marked (p) are proposed, for Michael.

**The sitting:** date \_\_\_\_ · people \_\_\_\_ · monitor size and resolution \_\_\_\_ · height of its centre \_\_\_\_ · phones \_\_\_\_ · device \_\_\_\_ · image commit \_\_\_\_ · deployed commit \_\_\_\_ · first release `r`\_\_\_\_, commit \_\_\_\_, SHA-256 \_\_\_\_ · second release `r`\_\_\_\_, commit \_\_\_\_, SHA-256 \_\_\_\_

| Check | Expected | Early look | Portrait | Landscape | Pass or fail | Note |
| --- | --- | --- | --- | --- | --- | --- |
| P6 First release's soak | One day, `<n1>` and `confirmed`, no restart (p) | n/a |  | n/a |  |  |
| P8 Second release confirmed | `<n2>`, `confirmed` | n/a |  | n/a |  |  |
| S1 Map appears after the push | In sync, within a few minutes |  |  |  |  |  |
| S2 Layout | Nothing cut |  |  |  |  |  |
| **S3 Map turned to the viewer** (gate) | Ahead is at the top |  |  |  |  |  |
| S4 "You are here" | Right place and level |  |  |  |  |  |
| S5 Directory values | As section 3 |  |  |  |  |  |
| S6 Directory pages | All within 240 s |  |  |  |  |  |
| S7 Signs | No empty box |  |  |  |  |  |
| **S8 Scan opens the route** (gate) | From 1.0 m (p) |  |  |  |  |  |
| S9 Farthest scan | 1.0 m or more (p) |  |  |  |  |  |
| S10 Code's side on the glass | About 40 / 54 mm (24-inch) |  |  |  |  |  |
| S12 Network away, ten minutes | Map stays | n/a |  |  |  |  |
| S13 Restart with no network | Map comes back | n/a |  |  |  |  |
| S14 Older map named, then pushed | Named, then In sync |  |  |  |  |  |
| M1 Preparation, slowest of five | 300 ms or less (p) |  | n/a | n/a |  |  |
| M2 First drawing | 100 ms or less (p) |  | n/a | n/a |  |  |
| M3 Fonts | Every sign has a font | n/a |  |  |  |  |
| M4 Read at 1.0 m | Everything (p) |  |  |  |  |  |
| M4 Read at 1.5 m | Names, "You are here", level (p) |  |  |  |  |  |
| M5 Largest map read | Shown (p); needs a tool that does not exist |  |  |  |  |  |
| M6 Phone: scan to map | 5 s or less (p) | n/a |  |  |  |  |
| M6 Phone: choice to route | 1 s or less (p) | n/a |  |  |  |  |
| K1, K2 Screen during the soak | The playlist, never the plain message | n/a |  |  |  |  |
| K3, K4 Restarts | 0 (p) | n/a |  |  |  |  |
| K5 Memory, morning to end | 100 MB more at most (p) | n/a |  |  |  |  |
| K6 Temperature, throttling | Under 80 °C, `0x0` | n/a |  |  |  |  |
| K7 State at the end | In sync, no error | n/a |  |  |  |  |
| K8 Plays of the map | Within 2 % (p) | n/a |  |  |  |  |
| K9 Release at the end | `<n2>`, `confirmed` | n/a |  |  |  |  |

**The soak's readings:**

| When | Time | Memory in use (MB) | Temperature | Throttled | `NRestarts` (browser, compositor, supervisor) |
| --- | --- | --- | --- | --- | --- |
| Start |  |  |  |  |  |
| Before bed |  |  |  |  |  |
| Morning |  |  |  |  |  |
| End |  |  |  |  |  |

## 7. What a bad result would mean

| Bad result | What it means for the design |
| --- | --- |
| S3: the map is turned the wrong way | A fault in the renderer or in how the direction is set; phase 3 does not close |
| S5: a wrong time or arrow | A fault in the route finder's use on the device; phase 3 does not close |
| S6: pages are missed at the usual 60 s | The item's time must follow the directory's length, or the directory must go on where it stopped |
| S8, S9: the code is not read from 1.0 m | A larger code, first of all in portrait, where it is smallest; the directory gives up room |
| S12, S13: the map does not survive | A fault in how the device keeps a map; the second release is taken back to the first |
| M1: over 300 ms | The preparation moves off the page's main thread (section 14.22, choice 2) |
| M2: over 100 ms | Fewer names or simpler shapes at the resting view, or a picture kept instead of drawn again |
| M3: an empty box | Draw that sign as a shape in the renderer, or add a font to the image; the font is an image change and Michael's decision |
| M4: not readable | Larger text and fewer rows on a page, or a stated smallest screen size for customers |
| M5: the largest map cannot be read | A lower size limit, or another way to read the file |
| M6: the phone is slow | The faster calculation prepared in phase 1 is applied, or the limits come down |
| K3, K5: restarts, or memory that grows | A leak to find before phase 4, because a kiosk draws far more often |
| K8: plays missing | The play record or the loop is wrong for maps; the report cannot be used for them yet |
| K9: the release went back | The second release has a fault; find it before any other screen gets it |
