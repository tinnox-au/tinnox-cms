# Review of CMS-73: the player image on Node 24

Date: 8 December 2026, Australia/Melbourne (UTC+11). Board card CMS-73, from the decision CMS-56 (DEC-41).

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | Pull request 124: the image's Node moves from Debian 13's `nodejs` 20.19 to the official Node 24.23.0 arm64 build, pinned by SHA-256 (`infra/player-image/recipe/layer/tinnox-supervisor.d/node.pin`); the release tool, the build guard, the inspection, CI and the documents follow |
| Reviewer | One Claude agent (Fable 5.2) that had built none of the change, read-only |
| Finding IDs | NODE-01 to NODE-09: the report's M1, L1 to L6, O2 and O7, in that order |
| Report | [fable-review-124.md](fable-review-124.md) |

Verdict of the report: approve, no Critical or High. One Medium, six Low and seven observations; the five observations not listed below needed no change (O1, O3 to O6 confirm what holds).

## Outcome

| ID | Severity | Finding | Outcome |
|---|---|---|---|
| NODE-01 | Medium | A test held `IMAGE_NODE` equal to the pin's major and minor, so moving the pin to a newer minor would make every later release require it and every device on the older Node reject them | Fixed: `IMAGE_NODE` is the oldest Node of any image releases go to; the test holds it in the pin's major and at most the pin's version (`scripts/player-release/build.test.ts`); `ci.sh` reads it from `tree.ts`; `node.pin`, `tree.ts` and README 17.1 say that moving the pin does not move it, and what raising it costs |
| NODE-02 | Low | `node.pin` named `ci.yml` for the job that is in `player-image.yml` | Fixed |
| NODE-03 | Low | README 17.6 still described the inspection's `nodejs` package line | Fixed |
| NODE-04 | Low | README 12.1 did not describe the new job | Fixed: one sentence in 12.1, saying it is not a required check |
| NODE-05 | Low | The check for Debian's `nodejs` passed when `dpkg-query` could not run, and missed held or unpacked packages | Fixed: in both hooks, a failure of `dpkg-query` other than "no match" fails the build, and any state but `not-installed` or `config-files` counts |
| NODE-06 | Low | The CI job took the pinned version unchecked into a `run:` line and holds setup-node's Node by version only | Fixed: the version is checked against its pattern and passed through `env:`; the job's comment says it is held by version, not by the binary's SHA-256 |
| NODE-07 | Low | A reflashed card on a channel that still offers release 3 would go back to that older release | Fixed: README 17.1's pilot path says to point the display's channel at a release built after this change, or at none, before pairing |
| NODE-08 | Observation | The signature check of `SHASUMS256.txt` left no record | Fixed: `node.pin` names the releaser's key fingerprint and the date |
| NODE-09 | Observation | A sentence of `apps/player-supervisor/README.md` contradicted itself | Fixed |

## Not verified by the review

As the report's last section lists: Node 24.23.0 on the Pi (its kernel uses 16K pages; every build-time run was on a 4K-page host), under the real unit, and TLS from Node's built-in list of authorities to the real API and file host. These are checks on the Pi, after this change and CMS-63 are merged.
