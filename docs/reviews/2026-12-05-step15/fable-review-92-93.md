## Review of PRs 92 and 93 (release tool, staging, download, pointer, http, schedule)

Read from `/private/tmp/claude-501/s/381143882734/scratchpad/wt-image` (the image branch, so files are as they end up after 94 and 95). Nothing was edited. I ran the unit tests of my area there (stage, stage.crash, fs-ops, download, pointer, schedule, release-config and all of `scripts/player-release`): 396 passed on macOS; the log is `/private/tmp/claude-501/s/381143882734/scratchpad/fable-92-93/unit.log`. Findings are from reading; none was reproduced by a test. Paths are relative to the checkout.

### Findings, most severe first

**1. Medium, solid (92 with 94): a release signed again and published fails its trial on every device that staged the earlier signature, and is marked bad there.**
- **Where:** `scripts/player-release/publish.ts:65-68` replaces a published `release.json` when line 2 is the same. `scripts/player-release/sign.ts:164` replaces the signatures. `apps/player-supervisor/src/update/trial.ts:572-573` compares the host's file with the one on disk byte for byte, and `trial.ts:493-494` settles "differs" as `failed`, `file_host`.
- **Consequence:** design 3.2 and 3.3 make re-signing the normal step of a key rotation. A device that staged release N before the re-sign and trials it after gets other bytes from the host. That is a clear failure, so N goes on the bad list, which matches by manifest hash, so the re-signed N is refused too. Devices stage during the day and switch at night, so a daytime re-sign can do this to most of the fleet. A CDN that serves the old and the new file from different edges does the same. Recovery is release N+1; no visit.
- **Smallest fix:** in `verifyFileHost`, compare line 2 only (`frameSignedFile(...).file.body` of both). Amend design 13.1 ("byte for byte") to say line 2.

**2. Medium, maintainable (93 API, used in 94): the downloader reports its outcomes only as log lines, and control flow parses them.**
- **Where:** `DownloaderDeps.record` at `download.ts:688-692` is the only channel. `updater.ts:532` re-plans the schedule on the string `'update_staged'`. `updater.ts:667-685` (`repairOutcomeOf`) drives the repair loop from event names and the fields `step`, `reason`, `hashFailures` and `sequence`.
- **Consequence:** renaming a log code or field in `download.ts` compiles, and then the repair loop never settles a candidate (the holding page stays) or the window wake is not placed. Repair mode is the device's last resort.
- **Smallest fix:** give `Downloader` a typed `onOutcome(target, AttemptOutcome)`; derive the log line and both callers from it.

**3. Low, solid (93): a rejection in the updater's background chains ends the supervisor, and the launcher counts that end toward demotion.**
- **Where:** `download.ts:784` (`job.done = ….then(() => this.#run(job))`, no catch; a rejection also stops every later job). `schedule.ts:723` (`void this.#wake()`), with `#plan()` outside the try at `schedule.ts:777`. `updater.ts:532` (`void schedule?.replan()`).
- **Consequence:** I found no path that throws today. But I found no `unhandledRejection` handler in the supervisor, so a later bug here ends the process at each first check, about 2 minutes after start. Three such ends demote a confirmed release.
- **Smallest fix:** catch and log at those three roots, and move `#plan()` inside the try.

**4. Low, solid (93): a 404 from the pointer route, or a pointer that changes only `keysetVersion`, is counted as "another target came between".**
- **Where:** `download.ts:761-763` offers a null target on a 404; `download.ts:710-711` (`samePointer`); `download.ts:896-913` adds a failure when the manifest is known and not installed.
- **Consequence:** one 404 from the API mid-download stops the download and adds a wait of 5 minutes, doubling at each repeat. So does a rotation announced mid-download. The log line `update_backoff` gives the wrong cause.
- **Smallest fix:** add the failure only when the job before had a different non-null target.

**5. Low, solid (93 and 92): stepping through key sets needs every version number to be published, and the tool does not hold that.**
- **Where:** `download.ts:377-378` asks for `keyset-<held+64>`. `scripts/player-release/trust.ts:144-150` accepts any version up to 64 above the held one.
- **Consequence:** with published versions 1, 40 and 80, a device at 1 asks for `keyset-65`, gets 404, and installs nothing until someone publishes a filler set. It is far off (version 65 or later).
- **Smallest fix:** `keyset` refuses a version other than the held one plus 1.

**6. Low, solid (92): `checkSpace` overstates the need by the finished files when a `.staging-*` tree is left.**
- **Where:** `stage.ts:343-346` counts `releases/` first, so the staging tree's inodes are already seen when the download directory is counted. `removeStaging` runs only later, at `stage.ts:602`.
- **Consequence:** after a stage that threw between D2 and D6 in the same run, the need is too high by up to one release. That only matters within 64 MiB of the free-space limit; the launcher's next start clears it.
- **Smallest fix:** call `removeStaging` before `checkSpace` in `installRelease`.

**7. Low, maintainable (93): the pointer's wire contract exists only in the device's parser, and it refuses any unknown field.**
- **Where:** `pointer.ts:81` (`hasExactly`). There is no schema in `packages/contracts`; design section 9 is prose.
- **Consequence:** when the API route is built, nothing holds the two sides equal. A field added to the answer later makes every device in the field refuse the pointer: no trusted time and no update. The server can undo it, so no visit.
- **Smallest fix:** put the schema in `@tinnox/contracts` with a note that the answer never grows (a new path instead), and parse with it in `pointer.ts`.

**8. Low, maintainable (93): two clocks that must be the same one are injected separately.**
- **Where:** `ScheduleParts.elapsed` (`schedule.ts:638,679`) and `DownloadDeps.clock` (`download.ts:172`). `decideSwitch` subtracts the pointer's `receivedAt` (the downloader's clock) from the schedule's `elapsed` (`schedule.ts:401`).
- **Consequence:** they agree only because both default to `performance.now`. Injecting one of them makes the freshness rule wrong with no error.
- **Smallest fix:** `UpdateSchedule` takes the same `UpdateClock`.

**9. Low, maintainable (92 and 93): "the disk only through FileOps" is prose.**
- **Where:** the claim is in the header of `stage.ts:6-8`; no lint rule names `stage.ts` or `download.ts`.
- **Consequence:** a later direct `node:fs` write there escapes the crash recording, and the crash suite still passes.
- **Smallest fix:** a `no-restricted-imports` rule for `node:fs` and `node:fs/promises` in those two files.

**10. Low, maintainable (92 and 93): `UpdatePaths` is built two ways and lacks the update directory.**
- **Where:** `stage.ts:106-116` (`updatePaths`, used only by tests); `download.ts:513-516` builds it by hand; `stage.ts:267` and `stage.ts:367` each derive the update directory from `downloadRoot` in a different spelling.
- **Smallest fix:** add `updateDir` to `UpdatePaths` and build it in one place.

**11. Low, maintainable (93): the "already installed" check is written twice.**
- **Where:** `download.ts:535-548` and `prepareTarget` at `stage.ts:201-227`. Both check the final directory for `start` and remove the download; only the first compares the sequence. A directory that is there and fails is hashed twice in one attempt.
- **Smallest fix:** one exported function in `stage.ts` that both call.

**12. Low, maintainable (93): reasons are plain strings.**
- **Where:** `AttemptOutcome` at `download.ts:265,268,273`; `DownloadStatus.last.reason` at `download.ts:676`. They mix tree refusals, HTTP codes, errno codes and `'unknown'` (`download.ts:480`), and reach the status route.
- **Consequence:** an unexpected error inside an attempt is logged as `io`, `unknown` with no error name.
- **Smallest fix:** a union per step, and the error's `name` in the `io` line.

**13. Low, maintainable (92): `PRODUCT` means two things.**
- **Where:** a string in `scripts/player-release/build.ts:50`, and a pattern in `release.ts` that `publish.ts:18` and `pointer.ts:39` import. `cli.ts:6` takes the string and `publish.ts` the pattern.
- **Smallest fix:** rename the builder's to `IMAGE_PRODUCT`.

**14. Low, clean (92 and 93): copies in my files.**
- `errorCode`: `schedule.ts:823` is a private copy of the one `fs-ops.ts:145` exports in the same folder.
- `TrustedTime`: declared at `pointer.ts:57` and again at `schedule.ts:299`.
- `TEMP_SUFFIX`: `download.ts:127` and `stage.ts:93`.
- `baseOf` (`http.ts:92-126`) and `fileBaseOf` (`release-config.ts:21-40`) are the same rule twice. `release-config.test.ts:13-24` holds the two equal on accepted samples only; the refused samples (`:26-37`) test `fileBaseOf` alone. Smallest fix: `baseOf` calls `fileBaseOf`.
- `UpdateClock` lives in `http.ts:33`, and `systemClock.sleep` rejects with `HttpFailure('aborted')` (`http.ts:48,53`): a clock that throws an HTTP error.

**15. Low, clean (92): leftovers of fix rounds.**
- Comment lines broken or run on: `sign.ts:9-12`, `keys.ts:4-6`, `tree.ts:174`.
- Dead `?? 0` after `required(...)`: `cli.ts:85`, `cli.ts:92`, `cli.ts:178`.
- The Node version is written in four places: `build.ts:52`, `build.ts:85`, `tree.ts:115` and `tree.ts:150`, and `cli.ts:49`. I found no test that ties `IMAGE_NODE` to the built-ins list.
- Comments name "piece N" throughout (for example `build.ts:54`, `trust.ts:38`, `schedule.ts:30`); these go stale once the build is over.

**16. Observation, maintainable: file sizes and mixed concerns.**
- `download.ts` (972 lines) holds the decide step, one attempt with its HTTP source and key set sync, and the `Downloader` with jobs and backoff.
- `schedule.ts` (824) holds zone, window and attempt-file functions, step S1 with the state copy, and the timer class. S1 is the natural piece to move out.
- `stage.ts` (761) holds the space rules, D1, and D2 to D7.
- `schedule.test.ts` (1,019) and `download.test.ts` (973) follow the same mix.
- The tests I read test behaviour (a fake host, a virtual clock, the recorded disk), not implementation. The checks that read another file's text (`stage.test.ts:345-350` for the launcher's damage set, the timer file, the shell script's flags) are needed because those files are frozen.

**17. Observation: documented limits, not new findings.** The aliased `Function` in the import check (RES-107, `tree.ts:177-178`); the 404's `Date` as trusted time (SH-66); UTC counted as no zone (SH-67).

### Unverified pending runtime
The factory release freezes this downloader, stager and schedule onto every card: they must work once against the real hosts for a device to ever leave the factory release.
- Node 20.19's `fetch`: `redirect: 'manual'`, whether `accept-encoding: identity` is sent as written, `Range`, and an abort in the middle of a body. The tests ran on the build host's Node only.
- A real HTTPS file host or CDN (`Range`, `Content-Range`), and an API route that sends `Date`, `Cache-Control: no-store` and no `Age`.
- `NODE_20_19_BUILTINS` (`tree.ts:107-126`) was taken from documentation, not from a 20.19 binary.
- What `Intl` reports as the zone on the Pi.
- The durability model on the Pi's ext4 and card.
- The stall timer (`http.ts:175-181`) also counts the consumer's time between chunks, so a card sync longer than 60 s reads as a host stall.

### Verdicts
- **PR 92: ready to merge.** Staging, the crash tests and the tool hold up, and the earlier review's findings are fixed at its head. Finding 1 is reachable through its `publish` and needs the one-line fix in `trial.ts` (PR 94) before anyone signs a published release again.
- **PR 93: ready to merge only together with PR 94.** The fixes of its own review (the file-host rule, the 03:30 hold, the deadlines, the backoff across jobs) are in PR 94, so its head alone still has the earlier High. Fix findings 2 and 3 before the image is cut, because the factory release freezes this downloader and the repair loop onto the cards.