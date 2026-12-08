# Review of a093322 (CMS-75, Wi-Fi recovery), 8 December 2026

**Verdict: mergeable after two Medium fixes to the backstop's state machine (a driver that does not come back is never retried; the fault lines are not specific enough to justify WPA2 until the next boot). The driver unit, its sandbox, the switch and the build checks hold.**

Read first: `docs/decisions-2026-11.md`, `docs/security/control-matrix.md`, `docs/security/controls.json` (residuals), `docs/reviews/2026-12-05-step15/` and README 15, 15.1, 15.2. None of them mention Wi-Fi, the backstop or WPA3. So none of the points below is a known residual. The decision this builds is CMS-74 (README 15:487).

Run: `infra/player-image/test-wifi-backstop.sh` passed (13 of 13). I also ran six scenarios of my own under dash in `debian:trixie`, with the same stubs and the `-52` line in place of the TX Auth line (in the reviewer's scratch folder, not kept). Their results are cited as A to F below:

| Case | Ticks (30 s each) | Actions |
|---|---|---|
| A: one fault, then "connecting" with no fault | 40 | `up@4` |
| B: one fault, then "disconnected" | 40 | `up@4 up@8 up@16 up@32` |
| C: faults until the first reload, then no `wlan0` and no fault | 68 | `up@4 reload@8`, then nothing for 60 ticks |
| D: 30 ticks "disconnected" with no fault, then a stuck chip | 110 | `up@4 up@12 up@28 up@60 reload@92` |
| E: "disconnected", one `-52` every 8 ticks | 120 | `up@4 up@12 reload@20 reload@28 wpa2@36 wpa2@44 wpa2@60 wpa2@92` |
| F: "unavailable" (20) with faults | 30 | the full ladder |

## Findings

### M1 (Medium). A driver that does not come back is never reloaded again, so the device stays offline until a reboot
- **Where:** `infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/wifi-backstop:104-109`, `.../usr/libexec/tinnox/wifi-driver:26-31`, `infra/player-image/test-wifi-backstop.sh:92`.
- **What:** A tick counts only when the fault flag is set or the state is 30. After a reload in which `modprobe brcmfmac` fails, or the firmware does not come up, there is no `wlan0`. The state is then empty, and with no driver loaded no `brcmf_*` fault line is ever logged again. So `count` returns to 0 at every check, and the loop never acts again (case C: nothing in 30 minutes, and nothing after that).
- **Why it matters:** The reload is the new action, and this is a state that only the reload can cause. Scenario 92 ("no wlan0 after a reload, faults go on") passes only because its stub keeps logging faults with no driver, which a real kernel would not do. So the test does not cover the real case.
- **Smallest fix:** Once `step -ge 2`, count an empty state the way a fault is counted, for example `if [ -n "$fault" ] || [ "$current" = 30 ] || { [ -z "$current" ] && [ "$step" -ge 2 ]; }`. Then the ladder reloads again at the doubling waits. Change scenario 92 so that its faults stop after the first reload.

### M2 (Medium). The fault lines and the sticky flag can take a device that has no chip fault to WPA2 until the next boot, and then reload its driver every 32 minutes indefinitely
- **Where:** `wifi-backstop:39`, `:55-57`, `:100-102`, `:108`, `:111-127`; README 15.3 (`infra/player-image/README.md:538`).
- **What:**
  - `brcmf_run_escan: error (-52)` is the escan call's report of any firmware error. brcmfmac's `fwil.c` maps every firmware error code (busy, not ready, and so on) to `-EBADE`, which is 52. So this line is the generic "the firmware refused this scan". Busy-firmware refusals while associating are plausible without the stuck chip.
  - `TX Auth frame operation is failed` means an Auth frame went unacknowledged. That can also happen with an access point that is out of range, rebooting or weak.
  - The flag is sticky until a step or a connection. One such line in each two-minute window is therefore enough to climb the ladder (case E: WPA2 after 18 minutes, then reloads with no end).
  - `since=$now` is taken before the step's own action, so lines that the reload itself causes count as "logged again since the step before".
  - `--since "@N"` has a resolution of one second. The second `N` is read twice, so one line can count for two steps.
- **Why it matters:** WPA2 lasts "until the next boot", and a sign may not reboot for weeks. During that time a recorded handshake can be attacked offline (README 15, "What it costs"). CMS-74 allows WPA2 "only after repeated failure" of the chip, not of a network that is out of range. On a device that has Ethernet and a stale Wi-Fi profile, the driver is also reloaded every 32 minutes indefinitely. How often these lines appear without the chip fault: unverified pending runtime.
- **Smallest fix:**
  - Take the step only if the fault was logged in each of the last `needed` checks. Clear `fault` at every check, keep a count of the checks in a row that had a fault, and drop the sticky flag.
  - Read the journal by cursor instead of by time: `journalctl --show-cursor`, then `--after-cursor "$cursor"`, keeping the cursor in a shell variable. This also removes the clock-step and double-read cases.
  - Start the window after the action: `since=$(date +%s)` after `bring_up` or `driver`.
  - Allow step 4 (WPA2) only for the two SAE lines, not for `-52`. Turning SAE off is not what cures a chip that fails every scan; the reload is.

### L1 (Low). The ladder takes the wait of the 15.1 rounds, so "two minutes apart" and "on WPA2 about 8 minutes" are false after a disconnected spell
- **Where:** `wifi-backstop:109`, `:116`, `:122-123`, `:133-135`; README 15.3 (`README.md:538`).
- **What:** If `wlan0` was "disconnected" with no fault long enough for the 15.1 rounds to double `wait`, the ladder then runs 16 minutes per step (case D: the first fault at tick 31, step 1 at tick 60, step 2 at tick 92). WPA2 would come about an hour later.
- **Fix:** Set `wait=$needed` when the fault is first seen with `step=0`. Or say in 15.3 that the steps follow the current wait.

### L2 (Low). Scenarios that expect nothing would pass if the backstop exited early, and the journal stub does not check what it is asked
- **Where:** `infra/player-image/test-wifi-backstop.sh:74-78` (the expected-empty scenarios at `:84`, `:85`, `:93`, `:96`), `:37-41`.
- **What:**
  - Nothing checks that the run ended by the stub's kill after the last tick. A backstop that exits at once, or exits when the state is 100, passes the four "nothing" scenarios.
  - The `journalctl` stub ignores `-k`, `--since` and its argument.
  - The stub prints only the TX Auth line, so the `-52` and Ext Auth alternatives of `fault_lines` are never run. I ran the `-52` alternative myself and it matches.
- **Fix:** Require `$(cat /s/tick) -gt $max` after the run. Rotate the three kinds of fault line across the scenarios. Have the stub fail unless its arguments are `-k -q -o cat --no-pager --since @<number>`.

### L3 (Low). Live text left stale
- `docs/linux-player-initial-phase-handover.md:156` still lists "The test build uses WPA2 only ... CMS-57 ... The owner, before a product ships" as open. CMS-57 and CMS-74 are now decided. `docs/linux-player-build-plan.md:401`, "Waiting on the owner: ... SAE recovery (CMS-57)", is an as-built record of step 14. Leave it, or add a dated pointer to 15.3.
- `docs/portal-v2/stage-c-emergency.md:190` cites `infra/player-image/README.md:802` for the nightly restart. The 7 lines this commit adds move that bullet to `:809`, and `:802` is now the 17.5 heading. `controls.json` was updated for its two references; this one was missed.
- `infra/player-image/README.md:950` ("Never printed"): `--check` "prints only the lengths of the network name and the password". It now also prints the 64-digit line (`device-setup:198`). That line reveals nothing that the length 64 does not, but the sentence is no longer exact.

### O1 (Observation). The boot-time marker is checked by nothing, and the 64-digit test is written three times
- **Where:** `device-setup:159`, `:198`, `:292`; `infra/player-image/recipe/layer/tinnox-setup.d/hooks/postbuild30-check-setup:83-85`.
- **What:** The guard runs only `--check` (`:198`). The write of `/run/tinnox/wifi-no-wpa3` at boot (`:292`) is a separate copy of the regex, and no check sees it. The planted key `000…07` is not checked to be absent from the output. The test at `:68` looks only for `planted-password`.
- **Fix:** One helper, for example `hex_key() { [[ $1 =~ ^[0-9A-Fa-f]{64}$ ]]; }`, used at all three places. Add `! grep -qF "$(printf '%064d' 7)"` to the guard.

### O2 (Observation). "Until the next boot" and "a connection resets everything" have exceptions
- **Where:** `wifi-backstop:86-91`, `:105`, `:116-117`; README 15.3 (`README.md:538`).
- **What:**
  - `mode` survives a connection, so "a connection resets everything" is not quite true. That is right by design, but the sentence should say so.
  - If the backstop restarts (`Restart=always`), `mode` returns to `reload` while the driver still runs with `wpa2`. The next `reload` step then turns WPA3 back on before the next boot.
  - Steps 2 and later reload the driver but do not bring the profile up. A profile that NetworkManager blocked with `no-secrets` stays blocked until a later check with no fault takes the 15.1 path.
  - A bench test image built with `TINNOX_WIFI_SAE=on` whose `local/wifi.env` holds a 64-digit key gets no marker. Only `device-setup` writes the marker, so that image would never join a WPA2/WPA3 network.
- **Fix:** Say these things in 15.3. Optionally call `bring_up` after a reload, and keep `mode` in a `RuntimeDirectory=` file.

### O3 (Observation). The new privilege and the WPA2 downgrade are not in the security register
- **Where:** `docs/security/controls.json`, `docs/security/control-matrix.md` (no Wi-Fi entry at all); `.../tinnox-wifi-driver@.service:11`.
- **What:** The change adds a root unit with `CAP_SYS_MODULE`, which a root unit with no capabilities starts, and an automatic downgrade from WPA3 to WPA2 that a jammer in radio range can trigger. README 15 notes that an active attacker can already push a device to WPA2 on a mixed network. The owner accepted the downgrade in CMS-74. Step 15 recorded the image's residuals (RES-1xx, round `2026-12-05-step15`).
- **Fix:** If the register is meant to cover the image, add a residual for the downgrade (owner Michael, accepted 8 December 2026, CMS-74). Who accepts it: the owner, who already has.

### Checked, no finding
- **dash and `set -u`:** Every variable is set before use. The multiple assignment on one line (`:105`) and `case 2 | 3)` are POSIX.
- **The driver unit's sandbox:** `CAP_SYS_MODULE` is enough for `delete_module` and `finit_module`/`init_module`, and the unit has no `ProtectKernelModules=`. `PrivateDevices=` removes `@raw-io` and CAP_MKNOD/CAP_SYS_RAWIO, not the module system calls. `ProtectKernelTunables=` leaves `/sys/module` readable, which is all `modprobe -r` needs. kmod decompresses in user space or in the kernel, so `MemoryDenyWriteExecute=` does not get in the way. `modprobe` needs no `AF_UNIX`-only exception. The firmware loads inside the kernel.
- **Unloading:** `brcmfmac_cyw` unbinds its devices when unregistered (`brcmf_fwvid_unregister_vendor`), so the order in `wifi-driver:25-26` is right.
- **Option order:** kmod appends options given on the command line after those of the configuration files, and the module's parameters take the last value. So `feature_disable=0x2282000` wins over `rpi-brcmfmac.conf`.
- **Regulatory domain:** `modprobe -r` also removes `cfg80211` if it is unused. rpi-image-gen sets the domain in `/etc/modprobe.d/cfg80211_regdomain.conf` (`layer/net-wireless/regulatory.yaml:25`), so AU comes back on reload.
- **Who can start the unit:** No polkit rule names the kiosk or supervisor users (`postbuild20-check-supervisor:213-215`), and systemd's default policy for managing units needs an administrator. So only root starts `tinnox-wifi-driver@`. The script refuses any instance but `reload` and `wpa2`, and the build guard refuses enablement, drop-ins and instance files. `/run/tinnox` is created 0755 by root (`device-setup:221`), so a local user cannot plant the marker. A non-root process cannot write a line with `_TRANSPORT=kernel`, so no local user can fake a fault line.
- **The journal from the backstop's sandbox:** Journal files are `root:systemd-journal 0640` and the backstop's uid 0 is their owner, so no capability is needed. `ProtectKernelLogs=` only hides `/dev/kmsg` and `syslog(2)`, and `dmesg_restrict` does not apply to reading the journal. Rotation (`SystemMaxUse=64M`) does not touch a 30 s window. A forward clock step is harmless, and a backward one loses one window (M2's cursor fix removes even that).
- **The switch:** `build.sh` refuses `field:on` and any value but on/off, and `test-guards.sh` plants both refusals. The fragment it removes exists. The late check's two branches and its `want` list agree. `ci.sh` unsets the variable. The layer declares `wifi_sae` (bool, default n, prefix `tinnox`). On the field build the variable is never consulted.
- **The test's image pin** is the same digest as `Dockerfile:11`, and the container runs with `--network none`.

## Unverified pending runtime
1. Whether `systemctl start tinnox-wifi-driver@….service` from the backstop's sandbox (uid 0, empty `CapabilityBoundingSet=`, `NoNewPrivileges=`) is allowed. My reading: the root-only private socket, and systemd's privilege test (`sd_bus_query_sender_privilege` falls back to the uid when the capabilities are not trusted, and systemd 256+ tests only the uid) both admit uid 0. I could not confirm this against systemd 257 by reading alone. If it is refused, every reload logs "could not be reloaded" and nothing changes.
2. Whether `modprobe -r brcmfmac_cyw; modprobe -r brcmfmac; modprobe brcmfmac` brings `wlan0` back on the Pi 5 with firmware 7.45.286, and whether NetworkManager reconnects by itself (README 15.3 lists this "forced reload" as part of the bench run).
3. How often `brcmf_run_escan: error (-52)`, `brcmf_cfg80211_scan: scan error (-52)` and `TX Auth frame operation is failed` appear without the chip fault: an access point out of range, rebooting or weak, a wrong password, or during a reload itself (M2).
4. Whether NetworkManager 1.52.1 really offers SAE for a `wpa-psk` profile with a 64-digit key whatever `pmf` says, and whether `wpa_supplicant` then never falls back to WPA2 (the basis of the marker; the research note of 8 December 2026 left `pmf` unverified, and the commit cites `nm-supplicant-config.c`).
5. Whether, with `feature_disable=0x2282000` given at run time, the driver's feature word becomes `00040896` and NetworkManager offers only WPA2 key management, as it does with the same value on the test build's command line (15.2).
6. The whole bench run in README 15.3: 50 boots or more, warm and cold, the step at which each recovered, and how many did not.
