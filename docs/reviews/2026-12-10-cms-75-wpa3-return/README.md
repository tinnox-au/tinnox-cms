# Review of CMS-75: the way back to WPA3, and the device's radio in the security register

Date: 10 December 2026, Australia/Melbourne (UTC+11). Board card CMS-75, from the decisions CMS-57 and CMS-74 (DEC-45).

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | Commit b27d48c on branch `claude/cms-75-radio-wpa2-fix-aa8678`: the Wi-Fi backstop's return to WPA3 (designed with a Fable 5.2 consultation at high effort), its scenarios and guard, `infra/player-image/README.md` 15 and 15.3; threat T21, residual RES-125, DEC-45 |
| Reviewer | One Claude agent (Fable 5.2, high effort) that had built none of the change, read-only, against `AGENTS.md` |
| Finding IDs | W3R-01 to W3R-12: the report's M1, L1 to L6 and O1 to O5, in that order |
| Report | [fable-review.md](fable-review.md) |

Verdict of the report: one Medium, no Critical or High.

## Outcome

| ID | Severity | Finding | Outcome |
|---|---|---|---|
| W3R-01 | Medium | A return to WPA3 whose reload leaves no `wlan0` was never tried again, and nor was the reload at start for a 64-digit key: a missing `wlan0` counted as the fault only from step 2 | Fixed: a missing `wlan0` counts as the fault after any reload the backstop tried, also across its restart (a mode file means it reloaded); three scenarios with a `gone@N` fix cover the return, the restart and the 64-digit key, and fail against the reviewed commit |
| W3R-02 | Low | The new guard missed a later `RuntimeDirectoryPreserve=no`, a unit of the same name in `/etc`, a `tinnox-wifi-` prefix drop-in and lines written with spaces | Fixed: each setting set exactly once, as reviewed, and systemd may read no other file for the unit; three more planted faults in `test-guards.sh` |
| W3R-03 | Low | RES-125's `acceptedOn` and `acceptedBy` named only CMS-74's decision of 8 December | Fixed: `acceptedOn` is 2026-12-10 and `acceptedBy` gives the owner's instruction of that day, and CMS-74 is cited for the downgrade itself |
| W3R-04 | Low | "At most 32 minutes" is a count of checks; the bring-ups add to it | Fixed: "about 32 minutes", with the 90 s per profile where the residual states it |
| W3R-05 | Low | T21's time paragraph: a server time is accepted after two agreeing answers, the nightly restart follows the device clock, the floor holds to within 30 s | Fixed in T21 and RES-125 |
| W3R-06 | Low | RES-125 said the build guard holds all four properties of the driver unit | Fixed: it names the three the guard holds, and that the rest are systemd's default rule and the script's own code |
| W3R-07 | Low | `docs/portal-v2/stage-c-emergency.md` cited the wrong README line for the nightly restart | Fixed: `:813` |
| W3R-08 | Observation | T21's cover by B19.1 and B19.9 is nominal for the radio half | Fixed: section 20 of the threat model says which half they hold and that the radio half is RES-125 by the owner's decision |
| W3R-09 | Observation | The review that recommended covering the radio in part is not in the repository | Fixed: section 20 says its record is outside the repository; this round records the review of the change |
| W3R-10 | Observation | `README.md` gave the decision register's length as 104 lines | Fixed: 110 |
| W3R-11 | Observation | A comment of the backstop's connected branch was narrower than the branch | Fixed: it names the case with no profile |
| W3R-12 | Observation | A stubbed failed reload leaves the driver as it was; a real one can leave it unloaded | Fixed: that case now counts as the fault too (W3R-01), as the `gone` scenarios show |

## Not verified by the review

Everything on the chip: whether a reload can leave no `wlan0`, whether `modprobe brcmfmac` without the option gives WPA3 back, whether the backstop's sandbox may start the driver unit, NetworkManager's state and the length of a bring-up on a WPA3-only network with WPA3 off, and whether jamming or deauthentication makes the chip log WPA3's lines. None of the change has run on the Pi; the WPA3-only case needs the bench access point set to WPA3 only (README 15.3, "Not shown").
