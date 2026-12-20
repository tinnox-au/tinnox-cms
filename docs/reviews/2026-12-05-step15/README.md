# Reviews of step 15: player updates without a visit

Dates: 4 and 5 December 2026, Australia/Melbourne (UTC+11). Board card CMS-59.

Step 15 of `docs/linux-player-build-plan.md` was built in twelve pieces to `docs/linux-player-update-design.md` (DEC-39), as five stacked pull requests, 91 to 95. Each piece was read by a fresh agent before the next was built on it, and the five pull requests were then read once more as a whole. This folder keeps those eleven reports as they were written. Code, comments and the image's README cite them by file name and finding number (for example `review-12.md`, C1).

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | Pull requests 91 (the frozen core, pieces 1 to 3), 92 (the release tool and staging, pieces 4 and 5), 93 (the download and the schedule, pieces 6 and 7), 94 (the trial, the status route, the laptop acceptance test and the documents, pieces 8 to 11) and 95 (the image, piece 12) |
| Reviewers | Claude agents that had built none of the code they read, each read-only. `review-opus.md` is by Opus and the four `fable-review-*.md` by Fable 5.2; which model wrote the other six was not recorded |
| Finding IDs | RES-106 to RES-113 |

The reports number their own findings (1, 2, 3, or C1, H1, M1, L1), so a number is only unique within its report. The register ids above are what the round left in `docs/security/controls.json`.

## The reports

| Report | Covers | Written |
|---|---|---|
| [review-opus.md](review-opus.md) | Pieces 1 to 3 (pull request 91): the release format, key sets, the selection and the launcher | 4 December |
| [review-second.md](review-second.md) | Pieces 1 to 3 again (pull request 91), weighted to the decision table, the launcher process and dead ends | 4 December |
| [review-45.md](review-45.md) | Pieces 4 and 5 (pull request 92): the release builder, the signing tool and staging | 4 December |
| [review-67.md](review-67.md) | Pieces 6 and 7 (pull request 93): the download, the pointer and the schedule | 4 December |
| [review-8.md](review-8.md) | Piece 8 (pull request 94): the trial and the updater's wiring | 5 December |
| [review-9.md](review-9.md) | Pieces 9 and 10 and the fixes of piece 8 (pull request 94): the status route, the page's release, the state-level pin | 5 December |
| [review-12.md](review-12.md) | Piece 12 (pull request 95): the image's unit, trust files and factory release | 5 December |
| [fable-review-91.md](fable-review-91.md) | Pull request 91 as a whole | 5 December |
| [fable-review-92-93.md](fable-review-92-93.md) | Pull requests 92 and 93 as a whole | 5 December |
| [fable-review-94.md](fable-review-94.md) | Pull request 94 as a whole | 5 December |
| [fable-review-95.md](fable-review-95.md) | Pull request 95 as a whole | 5 December |

Paths in the reports are those of the reviewers' checkouts on the day; line numbers are of the commit each report names.

## What was done with the findings

Each report was followed by a fix round on the branch it read, before the next piece was built:

- `review-opus.md` and `review-second.md`: fixed in the first commit of pull request 91 (`a7250b1`).
- `review-45.md`: `c8f6f09` and `230938e`.
- `review-67.md`: `f483f62`.
- `review-8.md`: `45dd97c`. `review-9.md`: `78b6a44`.
- `review-12.md`: fixed in the commit of pull request 95 (`44ddf5e`): one writable mount for `/data`, the firewall's output chain for the supervisor's user, the field build's switch for a development root, the setup's bounded read of the window file.
- The four `fable-review-*.md`: `6d84d96` and `53986e7` (91), `4abf6e3` (92), `055c074` (93), `00d6cef` and `73c8081` (94), and the image's fix round on `claude/cms-59-step15-image` (95), which also added `infra/player-image/pi-checks.sh` and `infra/player-image/test-guards.sh`.

Every fix has a test, a build guard or a planted fault that fails without it. Findings that were not fixed are either in the table below or are written out, with the reason, where the code is: `docs/linux-player-update-design.md` sections 13 to 13.2, `infra/player-image/README.md` sections 19.7 to 19.10, and the shortcuts SH-65 to SH-67 of `docs/shortcuts.json`.

## Outcomes

| ID | Reviewers | Our severity | Outcome |
|---|---|---|---|
| RES-106 | The design's U11; `review-opus.md` (finding 1, what goes past it) | Medium | Accepted by Michael with U11 of the design (4 December 2026): the launcher runs as the supervisor's user. The link swap and the key set written back were named after that decision and wait for him |
| RES-107 | `review-45.md`; `fable-review-92-93.md` (finding 17) | Low | No change: the import check lets `Function` through under another name, because zod's compiled parsers need it. Waiting for Michael |
| RES-108 | `fable-review-91.md` (finding 7); `fable-review-94.md` (finding 4) | Low | Fixed in the frozen launcher before any card was flashed: an end that is not the release's own exit (a kill, a hang, a start that failed) makes the demotion a device fault, which never marks a release bad (design section 13) |
| RES-109 | The design's U1 | Low | Accepted by Michael with U1 of the design (4 December 2026): the factory release is unsigned and trusted by its place |
| RES-110 | `review-12.md` (H2); `fable-review-95.md` (L11) | High | Fixed on 20 December 2026 (board card CMS-64). From 5 December it was the pilot's limit, on Michael's delegation ("make your reasonable call here"), until the hardware roots of U2 replaced the development root in `infra/player-image/trust/roots.json`. They did on 19 December; the one device that trusted the development root was reflashed, its key file was destroyed, and the build switch was removed, so a field build refuses any development root (`docs/linux-player-update-design.md` 18.7) |
| RES-111 | `review-opus.md` (an observation); `fable-review-95.md` (L5) | Low | Fixed on 20 December 2026 (board card CMS-64). From 5 December it was the pilot's limit, until the hardware roots of U2 replaced the development root. A field build now refuses any development root, so on a field image the launcher's own gate refuses the test limits, as every image build does; a test image, which may hold one, already gives its SSH key sudo without a password (`docs/linux-player-update-design.md` 13.2) |
| RES-112 | The design's section 4; `fable-review-94.md` (finding 4) | Low | No change: the reports a trial counts are not authenticated. Waiting for Michael |
| RES-113 | `review-12.md` (M1); `fable-review-95.md` (L11) | Medium | Accepted for the pilot only, on Michael's delegation of 5 December 2026 ("make your reasonable call here"): before any field device beyond the pilot, a separate fetcher frozen into the image and the supervisor back under the loopback-only packet filter (board card CMS-63) |

## Not shown by any of it

Nothing of step 15 has run on a Raspberry Pi, under systemd, on Node 20.19 outside the image build, or through a power cut. `infra/player-image/README.md` 19.9 lists the checks on the device, and `infra/player-image/pi-checks.sh` runs those a script can.
