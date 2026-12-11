# Review of CMS-82: a release names the image features it needs

Date: 12 December 2026, Australia/Melbourne (UTC+11). Board card CMS-82 (DEC-47), pull request 168.

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | Pull request 168, branch `claude/cms-82-image-features`, at commit ff51541: the `imageFeatures` field of the signed manifest, the skip in `decideDownload`, the staff e-mail alert (migration 0023), the release tool and the image's feature file |
| Reviewers | Two Claude agents that had built none of the change, read-only, against `AGENTS.md`: a short review (Opus) and a security review (Fable 5.2) |
| Finding IDs | IFR-01 to IFR-03, in the order the reviewers gave them |

The reports were handed over as a list of findings and are not kept as files; each finding is restated below. Verdict of the round: three Low, no Critical, High or Medium. IFR-01 and IFR-03 are the same fact seen from two documents.

## Outcome

| ID | Severity | Finding | Outcome |
|---|---|---|---|
| IFR-01 | Low | `docs/linux-player-update-design.md` section 17 said the work was built "on branch `claude/awesome-euclid-86a9dd`"; the pull request's branch is `claude/cms-82-image-features` | Fixed: the header names pull request 168 and its branch |
| IFR-02 | Low | `readStagedReleaseFile` (`apps/player-supervisor/src/update/download.ts`) checks the staged `release.json` with `lstat` and then opens it through `FileOps.read`, whose flags had no `O_NONBLOCK`: a named pipe put there between the two would block the open for ever and leave the downloader in phase `working`. Only a process with the supervisor's own uid can make the swap (RES-106), and it gains nothing but stopped updates | Fixed, by another route than the one proposed: `READ_FLAGS` of `apps/player-supervisor/src/update/fs-ops.ts` now carries `O_NONBLOCK`, so the open of a pipe returns at once and the positioned read fails (`ESPIPE`), which `readStagedReleaseFile` already answers as unverified. New case in `fs-ops.test.ts`. The proposal, `readBoundedFile` in place of the `lstat` and read pair, would take the read off `FileOps`, the seam through which the cases of `download.test.ts` and `download.image-features.test.ts` put swapped, grown or failing bytes under the staged name |
| IFR-03 | Low | DEC-47 (`docs/decisions-2026-11.md`) named the same branch, which does not carry the change | Fixed: the row names pull request 168 and its branch |

## Notes on IFR-02

- The flag reaches every read and `syncFile` of `FileOps`, not only the new one. For a regular file `O_NONBLOCK` changes nothing on Linux or macOS; for a pipe it turns a wait without end into a failed read, which the callers already handle as a failure.
- Unlike `readBoundedFile`, the read does not compare the opened file with the one `lstat` saw. That is not needed here: the bytes are used only when their line 2 has the manifest hash the tree check passed (`readReleaseNeeds`), and a file of another length is refused.

## Not verified by the review

Nothing ran on a Raspberry Pi. The pipe case ran on macOS only in this round; that a positioned read of a pipe fails with `ESPIPE` on Linux is read from `pread(2)`, and CI runs the same case on Linux.
