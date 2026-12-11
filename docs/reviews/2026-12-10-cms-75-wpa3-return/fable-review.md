# Fable 5.2 review of commit b27d48c (CMS-75: the way back to WPA3, T21, RES-125)

Date: 10 December 2026. Read-only; the reviewer changed no repository file. Line numbers are those of commit b27d48c.

**Verdict:** one Medium in the backstop's state machine (a path that still leaves a device offline until a reboot), then Low items in the guard and the register text. No Critical or High.

**What the reviewer ran**

- `infra/player-image/test-wifi-backstop.sh`: 26 of 26 pass.
- The same test against the backstop of origin/main: 7 fail; against a script that exits at once: 26 fail. Both match README 15.3.
- Five mutants of the new logic (no 64-digit exemption, wait reset by any connection, mode set to reload after a failed reload, `wpa2_down` not reset when connected, no doubling): each fails at least one scenario.
- Three scenarios of its own with the repository's stubs.
- `npm run check:controls` and `npm run check:docs`: both pass.
- Not run: the image build and `test-guards.sh`, which needs a built field image.

`wifi-backstop` is `infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/wifi-backstop`.

## Findings

### M1. Medium: a return to WPA3 whose reload leaves no `wlan0` is never tried again

- **Where:** `wifi-backstop:142-145` and `:154`; test gap at `infra/player-image/test-wifi-backstop.sh:83` and `:134`.
- **What:** The return runs `driver reload` and then sets `step=0`. The rule that counts a missing `wlan0` as the fault (`:154`) needs `step -ge 2`. So if this reload leaves no `wlan0`, nothing ever acts again: no kernel lines, state empty, mode `reload`, `count` stays 0.
- **Shown:** restarted in `wpa2` mode with fix `gone`: `reload@8 up@8`, then nothing for the remaining 192 ticks. Full ladder with the reload at tick 24 leaving no `wlan0`: `... wpa2@16 up@16 reload@24 up@24`, then nothing to tick 300.
- **Why it matters:** this is WRC-01 of `docs/reviews/2026-12-08-cms-75-wifi-recovery/README.md` again, for the reload this change adds. On a WPA3-only network with a stuck chip that reload runs every cycle. DEC-45's "never lost until a reboot" does not hold on this path.
- **Same hole, not new:** the start reload for a 64-digit key (`wifi-backstop:103-107`) gives `wpa2@0`, then nothing.
- **Fix:** a flag `reloaded`, set by `driver()` and by an existing mode file at start; count a missing `wlan0` as the fault whenever it is set. Add scenarios `MODE=wpa2 ... wpa3 gone`, `NO_WPA3=1 ... none gone`, and a `gone@N` fix so that the return's reload can be the one that fails.

### L1. Low: the new guard misses forms that the sibling guards refuse

- **Where:** `infra/player-image/recipe/layer/tinnox-base.d/hooks/postbuild10-check-variant:390-394`.
- **What passes:** a later `RuntimeDirectoryPreserve=no` line in the unit (the last line wins; the driver unit's check uses a count of 1); a unit of the same name in `/etc/systemd/system` or `/usr/local/lib/systemd/system`; a `tinnox-wifi-.service.d/` prefix drop-in; a line written with spaces around `=`, or indented.
- **Fix:** exactly one such line, the reviewed one; refuse any other file systemd would read for the unit. A planted fault for each.

### L2. Low: RES-125's `acceptedOn` and `acceptedBy` do not match what was accepted, or when

- **Where:** `docs/security/controls.json:2735-2736`.
- **What:** `acceptedOn` is 2026-12-08 and `acceptedBy` quotes CMS-74, which decided only the downgrade. The entry also accepts what was first put to the owner on 2026-12-10.
- **Fix:** `acceptedOn` 2026-12-10, with the owner's instruction of that day, keeping CMS-74 as the source of part (1).

### L3. Low: "at most 32 minutes" and "4 minutes" are counts of checks, not time

- **Where:** `docs/security/threat-model.md:101`, `docs/security/controls.json:2733`, `docs/decisions-2026-11.md:60`, `infra/player-image/README.md:545`.
- **What:** the code bounds checks (`wpa2_wait` at most 64). A check that runs an action lasts 30 s plus up to 90 s per profile for `nmcli --wait 90`, plus up to 90 s for a reload: roughly 38 minutes with one profile. README 15.3's long paragraph says so; the four places state a flat maximum.
- **Fix:** "about 32 minutes", or cite the 90 s.

### L4. Low: T21's time paragraph is right in substance, inexact in three places

- **Where:** `docs/security/threat-model.md:101`, repeated in `controls.json:2733`.
- "Until the first answer": the first heartbeat answer of a run is only held (`apps/player-web/src/core/clock.ts`, two agreeing answers needed), and someone on the path who also drops the heartbeat keeps the forward clock for as long as they like.
- Not named: the nightly browser restart follows the device clock, so a spoofed time server can cause a few seconds of dark screen.
- "Never reads earlier than that floor" holds to within `CLOCK_AGREE_MS` (30 s).
- **Claims that hold against the code:** the builder's Debian trixie `systemd-timesyncd` has `0.` to `3.debian.pool.ntp.org` compiled in; rpi-image-gen's layer and the recipe set no `NTP=`; the package ships only a dhclient exit hook, which NetworkManager's own DHCP client does not run; `CLOCK_MAX_MS` is 2100; the updater runs on `performance.now()`; a release's floor is a sequence number.

### L5. Low: RES-125 (4) says "the build guard holds all four"; it holds two and part of a third

- **Where:** `docs/security/controls.json:2733`.
- **Held by the guard:** the one capability, the `ExecStart` line with the script's presence, and that nothing enables it. **Not held:** that the script takes only `reload` or `wpa2`, and that only root can start the unit (systemd's default policy).
- **Fix:** name what the guard holds.

### L6. Low: a line citation moved further off

- **Where:** `docs/portal-v2/stage-c-emergency.md:190` cites `infra/player-image/README.md:810` for the nightly restart, which is at 813 after this change (811 on main). **Fix:** `:813`.

### Observations

- **O1.** T21's cover is nominal for the radio half: B19.1 and B19.9 answer only the update channel. The text says so, and the owner accepted it.
- **O2.** The recommending review is not in the repository; the threat model cites it.
- **O3.** `README.md:166` says the decisions file has "104 lines"; it has 110.
- **O4.** `wifi-backstop:129-132`'s comment is narrower than its branch, which also runs when `profiles` is empty (`nmcli` failing while NetworkManager restarts). Harmless.
- **O5.** Stub fidelity: `no-reload` leaves the driver as it was; a real failed `wifi-driver` can leave it unloaded. Bring-ups take no time in the stubs (L3).
- Known residual, not a finding: WPA2 stays for as long as the device stays connected, until the next boot at the longest (RES-125 (1)).

### Checked, no finding

No action can run while `wlan0` is connected; the 64-digit key never returns to WPA3, fresh or restarted; a failed return leaves the mode at `wpa2` and is retried at the doubled wait; the mode file is written only on a successful reload and the unit keeps it across a restart; `tinnox-setup.service` is ordered before NetworkManager, so the marker exists when the backstop starts; on the test build the mode can never become `wpa2`; README's minutes (8, 12, 20, 36, 60, 100) match the scenario log; the counts were right; T21, the matrix row, section 6, section 20, DEC-45 and README 15.3 agree on behaviour.

## Unverified pending runtime

1. `test-guards.sh` (needs the built field image).
2. Whether a reload on the Pi 5 can leave no `wlan0`, and whether `modprobe brcmfmac` without the option gives WPA3 back.
3. Whether `systemctl start tinnox-wifi-driver@...` is allowed from the backstop's sandbox (open since the 8 December review).
4. NetworkManager's state and the duration of `nmcli --wait 90 connection up` on a WPA3-only network with WPA3 off.
5. Whether jamming or deauthentication makes the chip log WPA3's two lines.
6. The built field image's `/etc`, and that no dispatcher script there feeds timesyncd.
7. Michael's words of 2026-12-10, the bench run of that day, and pull request 127's merge.
8. The kernel-command-line path of the test build, which the test does not cover.
