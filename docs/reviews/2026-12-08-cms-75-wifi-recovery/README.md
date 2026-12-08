# Review of CMS-75: recovering a stuck Wi-Fi chip

Date: 8 December 2026, Australia/Melbourne (UTC+11). Board card CMS-75, from the decisions CMS-57 and CMS-74.

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | Commit a093322 on branch `claude/cms-75-wifi-recovery`: the Wi-Fi backstop's steps for a stuck chip (reconnect, driver reload, WPA2 only after repeated failure), `tinnox-wifi-driver@.service`, the mark of a 64-digit network key, the bench switch `TINNOX_WIFI_SAE`, their checks and `infra/player-image/README.md` 15.3 |
| Reviewer | One Claude agent (Opus 5.5, high effort) that had built none of the change, read-only. A first reviewer (Fable 5.2) stopped at its usage limit before writing anything |
| Finding IDs | WRC-01 to WRC-08: the report's M1, M2, L1 to L3 and O1 to O3, in that order |
| Report | [opus-review.md](opus-review.md) |

Verdict of the report: mergeable after two Medium fixes to the backstop's counting; no Critical or High.

## Outcome

| ID | Severity | Finding | Outcome |
|---|---|---|---|
| WRC-01 | Medium | A reload that leaves no `wlan0` was never tried again: with no driver no fault line is logged, and an empty state did not count | Fixed: after a reload, a check with no `wlan0` counts as the fault, so the reloads go on; a scenario in which the lines stop with the driver covers it |
| WRC-02 | Medium | One fault line per two minutes, `-52` included (any firmware error), climbed the whole ladder to WPA2, and lines the action caused counted for the next step | Fixed: the backstop counts in blocks of two minutes and steps only on a block with at least two lines; a quieter block starts the steps again and hands back to the rounds of 15.1; WPA2 needs WPA3's own two lines in the block, a scan-only fault is reloaded instead; the window starts after each action |
| WRC-03 | Low | The steps took the wait the rounds of 15.1 had already doubled, so after a disconnected spell they were up to 16 minutes apart | Fixed: the steps have their own block length, and the rounds of 15.1 do not run while the steps go on (each step brings the profiles up itself) |
| WRC-04 | Low | The test's "nothing" scenarios would pass a backstop that stopped early; the journal stub took any arguments and played only one kind of line | Fixed: every run must reach its last check (all 18 fail against a backstop that exits at once); the stub refuses other arguments; WPA3's two lines, the two scan lines and a line now and then are each played |
| WRC-05 | Low | Three live sentences were out of date: the handover's CMS-57 row, a README line number in `docs/portal-v2/stage-c-emergency.md`, and README 18.3's account of what `--check` prints | Fixed |
| WRC-06 | Observation | The 64-digit test was written three times in `device-setup`, and the guard did not check that the planted key stays unprinted | Fixed: one helper, `hex_key`, for all three; the guard requires the key absent from what `--check` prints |
| WRC-07 | Observation | WPA2 was lost if the backstop restarted; steps after the first did not bring a blocked profile up; README overstated "a connection resets everything"; a bench image's 64-digit key in its build-time file gets no mark | Fixed: the mode is written to `/run/tinnox-wifi-backstop`, which outlives a restart of the service; every step brings the profiles up; README 15.3 says WPA2 stays until the next boot, and that the bench file must hold the passphrase |
| WRC-08 | Observation | The new module-loading unit and the downgrade to WPA2 that someone in radio range can force are in neither the control matrix nor the residuals | Fixed: README 15.3 ("What it opens") states both and that CMS-74 decided the downgrade; whether the security register should cover the device's radio is put to the owner in the pull request |

## Not verified by the review

As the report lists: whether `systemctl start` is allowed from the backstop's sandbox on the device's systemd 257, whether a reload brings `wlan0` back on this firmware, how often the fault lines appear without the chip's fault, NetworkManager's handling of SAE with a 64-digit key, and the driver's features after a reload without WPA3. All of it waits for the bench run of README 15.3.
