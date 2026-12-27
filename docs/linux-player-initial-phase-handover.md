# Linux player: handover for the rest of the initial phase

Written on 4 December 2026 for the agent or person who takes this over. It covers only what is left before the device is fit for a **supervised pilot** (the gate after test T4 in `docs/linux-player-build-plan.md`, decision L6). Steps 14, 15 and 17 of that plan, and everything in its phase 4, are out of scope here.

## How to read this page

- **Done** means merged to `main` and, where it says so, shown on the Raspberry Pi 5.
- **Not verified** means nobody has run it on the device. Do not report such a thing as working.
- "The owner" is the person who owns the repository and the hardware. Some steps are theirs alone; this page says which.
- The detail lives in `infra/player-image/README.md`. This page points at its sections and does not repeat them.

## 1. Where things stand

Everything below is on `main`.

| Plan step | What | State |
|---|---|---|
| 1, 5 to 10 | Supervisor, state file, media files, device build of the player, the API's device origin | Done |
| 2 | Image recipe: boot, root and a separate `/data` partition | Done; booted on the Pi on 2 December 2026 |
| 3 | Kiosk session | Done; booted on the Pi on 3 December 2026 |
| 4 | Read-only root, hardware watchdog, logs on `/data`, firewall | Done; partly shown on the Pi (section 4 below) |
| 11, and the image half of 12 | Supervisor and device player on the image; the watchdog's two commands | Done; pairing and playback **not verified** |
| 12, supervisor half | Watchdog ladder | Done; unit tests only |
| 13 | Images built in CI | Done; the release path has never run |
| 16 | The clock | Done; unit tests only |

Shown on the Pi 5 with the test image, on 3 and 4 December 2026:

- Power-on reaches the player page with nothing typed, on a first boot and on later ones.
- The read-only root configures itself; a file written to the root is gone after a restart and one on `/data` stays; the journal of earlier boots survives.
- The supervisor runs on Node 24.23, the official build pinned by checksum (DEC-41; Debian's Node 20 until 8 December 2026), listens on `127.0.0.1:7421` only, refuses a foreign `Host`, and the kiosk user cannot read its state file.
- The hardware watchdog is armed at 15 s; the firewall loads; the bootloader is unchanged and its updater is masked.
- A real USB keyboard is ignored. 200 restarts in a row all rejoined Wi-Fi.

Not verified on the device:

- **Pairing, publishing and playback** on the image (the test API does not accept the device's origin yet: step A).
- **A power cut**, a frozen kernel, the watchdog restarting a frozen browser, an hour idle, the nightly restart.
- **The field image.** It has never booted on hardware.
- A touch screen, a physical mouse after the pointer fix, a fresh flash of current `main` (the Pi's card was patched by hand during testing).

## 2. What is left, in order

### Step A: the test API accepts the device's origin (board card CMS-58)

The device player is served from `http://127.0.0.1:7421` and calls the test API at `https://app.test.tinnox-one.com.au`. The API accepts that origin only when `PLAYER_DEVICE_ORIGIN` is set. Until then the screen shows "Could not get a pairing code (pairing request: server unreachable)": the browser reports a refused origin the same way as no network.

**This changes a deployed server. It is the owner's action, or needs the owner's explicit go-ahead for each part.**

1. Put the setting in Parameter Store as a plain `String`: the parameter `api/PLAYER_DEVICE_ORIGIN` under `/tinnox-cms/test/`, value `http://127.0.0.1:7421` (`infra/aws/README.md`, section 4, the parameter table). The API refuses any other shape: exactly `http://127.0.0.1:<port>`, and different from the portal, player and API origins (`apps/api/src/config.ts`).
2. Release current `main` to the test environment: GitHub Actions, the Deploy workflow, run from `main` (`.github/workflows/deploy.yml`). A reviewer of the deployment environment approves the run. Every parameter under `api/` becomes a setting of the API at the next release, so the release is what applies step 1.
3. Check it from any machine. Expected, not yet run:

```sh
curl -si -X OPTIONS https://app.test.tinnox-one.com.au/player/pairing \
  -H 'Origin: http://127.0.0.1:7421' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type' | grep -i '^access-control-allow-origin'
```

It should print the header with `http://127.0.0.1:7421`. The same request with port 7422 should print nothing.

**Done when:** the Pi's screen shows a pairing code instead of "Could not get a pairing code".

### Step B: a clean flash of current `main`

The card in the Pi carries fixes applied by hand. Before the acceptance checks, flash an image built from `main`, so the result is what a new device would get.

1. Prerequisites and the build command: `infra/player-image/README.md`, sections 1 and 2. The test build needs the owner's SSH public key (`TINNOX_SSH_PUBKEY`) and, for Wi-Fi, the git-ignored file `infra/player-image/local/wifi.env` (section 4). **Never read that file or any private key.** If it is missing, ask the owner to create it.
2. `infra/player-image/ci.sh check` leaves an image in `infra/player-image/out/test` with a throwaway key and no Wi-Fi. Always rebuild with `build.sh test` before flashing.
3. Flashing writes a raw disk and needs the owner's password: **the owner runs it** (section 3). Identify the card for them first with `diskutil list` and `diskutil info`; in a MacBook's built-in slot it shows as `(internal, physical)`, "Built In SDXC Reader".
4. After each flash the device has a new SSH host key: `ssh-keygen -R tinnox-player.local`, then connect.

**Done when:** the freshly flashed device reaches the player page on its first boot with nothing typed, and `systemctl --failed` lists nothing.

### Step C: acceptance of step 11 on the device

Run `infra/player-image/README.md` section 17.9, in order, and record each result. Checks 1, 2, 4 and 8 passed in part on 3 December 2026 (not every command of each was run); run them in full on the clean flash. The ones never run:

| Check | What | Needs |
|---|---|---|
| 3 | A code shows; pair it in the test portal; publish an image and a video; they play | Step A; a person at the portal |
| 5 | Restart with the network off: the same content plays again with nothing typed. **This is step 11's "done when"** | A person to cut the network |
| 6 | Freeze the renderers; the watchdog restarts the browser within about 61 s | SSH |
| 7 | The "not set up" page when `player.conf` is moved away | SSH and a look at the screen |
| 9 | The nightly browser restart at 03:30 | A night |
| 10 | The field image: the page shows, and a port scan finds nothing open, port 7421 included | Ethernet, a person |

### Step D: what is left of step 4 on the device

`infra/player-image/README.md` section 16.10. Checks 1 to 9 passed on 3 December 2026, check 5 only in part; run them all again on the clean flash. Still to run:

- **Check 10, a power cut:** pull the power while content plays; it comes back playing with nothing typed, and the journal of the boot before the cut is there.
- **Check 11, a frozen kernel:** the board restarts by itself within 15 s.
- **Check 12, the port scan of the field image.** This is step 4's second "done when".
- From section 14.6: the screen is still on after an hour idle, and no pointer shows when a real mouse moves.

### Step E: the plan's hardware tests, which are the gate

From section 4 of `docs/linux-player-build-plan.md`. The procedures for R1 to R9 are in `docs/hardware-test-pi5-round-1.md`, section 8.

| Test | What | Done when |
|---|---|---|
| T3 | R1 (pair and play), R5 (server unreachable) and R7 (browser crash) on the image, then 24 hours | Same results as round 1 |
| T2 (CMS-44) | During the cuts of T4, record whether the Pi starts by itself each time, the power supply and the timing | 20 of 20 start with no button press, or the cause is named |
| T4 | 20 power cuts at random moments with the network unplugged; a start with no network; then R1 to R9 again and a 72-hour run | 20 of 20 come back playing, paired, with every media file intact; nothing else regresses |

**T4 passing is the end of the initial phase:** the device is then fit for a supervised pilot.

These need a person at the device for about two days elapsed. An agent's part is to prepare each step, read the device over SSH, and write the results down.

### Step F: write it down

- Add the results to the as-built sections of `docs/linux-player-build-plan.md` and to the "not verified" lists of `infra/player-image/README.md` (sections 14.5, 16.9 and 17.8), removing what is now shown.
- Record hardware results in the shape `docs/hardware-test-pi5-round-1.md` uses.
- Move the board cards with the `status` command only (section 5).

## 3. Working with the device

- **Reach it:** `ssh tinnox@tinnox-player.local` with the owner's key; `sudo` needs no password on the test build. If the name does not resolve, or the connection resets, force IPv4 with `ssh -4` or ask the owner for the address in the router's DHCP list. The address can change after a flash.
- **The root is read-only.** Changes made over SSH vanish at the next restart. `sudo overlayroot-chroot` makes one last; say so in your report whenever you use it, because the device then differs from a flashed one.
- **Restarts are safe** over SSH (`sudo systemctl reboot`); the device rejoins Wi-Fi by itself, normally within 25 s. The journal of earlier boots is on `/data` (`sudo journalctl --list-boots`).
- **Look at the screen** without being there: `sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) WAYLAND_DISPLAY=wayland-0 grim /tmp/screen.png` (test build only), then copy the file. Add `-c` to include the pointer.
- **Never** touch the bootloader (EEPROM), read `infra/player-image/local/wifi.env`, read a private key, or quote the Wi-Fi network name from the journal in anything you write. The repository is public.
- **Anything with the power, the card or a cable** needs a person. So does every flash.
- **If the screen stays black after a flash**, each hardening piece has an off switch that is a word in `cmdline.txt` on the card's `BOOT` volume: `infra/player-image/README.md`, sections 16.8 and 17.7.

## 4. Working with the recipe

- **One image build at a time** on a machine: builds share a Docker volume.
- **The Mac hides Linux differences.** Twice a build passed on the Mac and failed on GitHub's runner, both times over file ownership. A change to the recipe is proven by the "Player image" workflow on its pull request, not by the local run alone.
- **An apostrophe inside the quoted in-container script of `build.sh` breaks it**, and shellcheck does not see it. It has happened three times.
- **The build guard** (`infra/player-image/recipe/layer/tinnox-base.d/hooks/postbuild10-check-variant` and its neighbours) fails a build that loses a protection. When you change what the image holds, change the guard, the inspection in `build.sh` and the expected lines in `ci.sh` in the same change, and plant a fault to see the new check fail.
- **Before a pull request:** `infra/player-image/ci.sh check`, `npm run check:docs`, `npm run check:controls`, `npm run lint`, `npm run format:check`.
- A QEMU boot of the built image catches boot ordering faults without the Pi: `infra/player-image/test-boot.sh field` (and `test`) boots the image's own Pi 5 kernel and initramfs in QEMU's `virt` machine and holds the read-only root, the units, the firewall and the sandboxes to expected lines. It has no display and none of the Pi's hardware, so it proves nothing about the kiosk, the firmware, the Pi's watchdog or Wi-Fi.

## 5. Repository rules that apply

- Read `AGENTS.md` first. It holds the review rules.
- Work on a branch and open a pull request with a line `Card: CMS-<n>` in its body (CMS-42 is the Linux player's umbrella card). The owner merges, or says to.
- The board is `STATUS.md` on `main`, changed only through the `status` command, one card per call. Never edit the file. Proposing a card is allowed; agreeing or deciding one needs the owner's own words.
- Do not start the repository's dev servers or the end-to-end tests locally without checking that ports 4000, 5173 and 5174 are free: another session may hold them.

## 6. Open points that touch this phase

| Point | Where | Whose |
|---|---|---|
| Whether a Pi 5 always starts by itself when power returns. One cut in five left it off in round 1 | CMS-44; test T2 | Hardware test |
| RES-105: the supervisor authenticates no caller on loopback. Recorded, pending acceptance | `docs/security/controls.json` | The owner |
| Node: decided on 7 December 2026, Node 24 LTS pinned by checksum, built on 8 December (CMS-73) | CMS-56, DEC-41; `infra/player-image/README.md` 17.1 and 17.11 | The owner follows Node's security releases; the pilot's cards are flashed again with a Node 24 image |
| If `/data` cannot be mounted, the boot stops at a prompt nobody can use, and the watchdog does not catch it | `infra/player-image/README.md` 16.12 | The owner |
| The firewall fails open if it cannot load | Same section | The owner |
| About 4 Wi-Fi joins in 100 are refused at the driver, cause unknown. Every one recovered by retrying | `infra/player-image/README.md` 15.1 and 15.2 | Open |
| `/data` was repaired by fsck once in 41 restarts; not seen again in 200 | `infra/player-image/README.md` 14.8 | Open; watch for it in T4 |
| No backstop if another tab or window covers the player: the page keeps reporting alive, so the watchdog does not act. Keyboards are ignored, which closes the known way in | `infra/player-image/README.md` 14.8 | Later; needs a change to the player |
| The test build uses WPA2 only (WPA3 fails at random on the Pi's chip). The field build keeps WPA3, with an automatic recovery and WPA2 only after repeated failure (decided 8 December 2026) | CMS-57, CMS-74, built by CMS-75; `infra/player-image/README.md` 15 and 15.3 | The bench run of 15.3 before a Wi-Fi site |

Not needed for this phase: the release settings before the first image tag (CMS-48; local builds are enough for the pilot), the update design decisions (CMS-55), and the remaining plan steps (CMS-59).

## 7. Where things are

| What | Path |
|---|---|
| The plan, with as-built notes per step | `docs/linux-player-build-plan.md` |
| The image: build, flash, every check list, every switch | `infra/player-image/README.md` |
| The supervisor: configuration, data layout, the watchdog ladder | `apps/player-supervisor/README.md` |
| The device build of the player | `apps/player-web` |
| The recipe | `infra/player-image/recipe` |
| CI for the image | `.github/workflows/player-image.yml` |
| Round 1 hardware test and its procedures | `docs/hardware-test-pi5-round-1.md` |
| Acceptance tests named by the plan (OFF-03 to OFF-08) | `docs/acceptance-tests.md` |
| The test environment and its settings | `infra/aws/README.md` |
