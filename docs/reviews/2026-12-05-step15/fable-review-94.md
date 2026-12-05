## Review of PR 94 (trial, updater wiring, status route, page, state-level pin, documents, checks)

**Verdict: ready after named fixes.** The trial's rules held up; what remains is repair mode (findings 1, 5, 6), one latent fleet-wide trap (2) and owner decisions that cannot wait for their review date (4). Findings 1, 2, 5 and 6 are in code the factory release freezes onto cards, so they should land before PR 95's image is flashed.

**What I ran, in `/private/tmp/claude-501/s/381143882734/scratchpad/wt-image`:**
- Unit: `trial.test.ts`, `updater.test.ts`, `update-status.test.ts`, `state-level.test.ts`, `main.test.ts`, `update-route.test.ts`, `local-transport.test.ts`: 221 tests pass.
- Process: `trial.process.test.ts`: 8 pass in 25 s, no orphan supervisors left.
- Not run: `device-update.process.test.ts`, lint, typecheck, anything on Linux.

Line numbers are that checkout's; the source files are identical to the PR head. `docs/security/controls.json` differs on the image branch, so I cite it by residual id.

### Findings, most severe first

**1. Medium, solid: repair mode never gives way on a 403, 410, 5xx or a missing file.**
- **Where:** `apps/player-supervisor/src/updater.ts:667-685` (`repairOutcomeOf`), with `apps/player-supervisor/src/update/download.ts:345` (only a 404 is `not_found`). `updater.test.ts:446-463` pins this behaviour.
- **Consequence:** a bucket that answers 403 for a key it does not hold keeps the first candidate retrying for ever (5 minutes doubling to 6 hours). So does a 410, or a release whose `release.json` is there but one file is not. The other confirmed releases are never tried, and the holding page stays until TINNOX republishes exactly that release.
- **Why the trial's rule does not carry over:** the trial treats 403 as "says nothing" because failing there marks a release bad. In repair mode moving on costs nothing, since the list is read again 6 hours later.
- **Smallest fix:** in repair mode, give way on any `update_failed` at step `manifest` with reason `status`, and on any candidate that has failed N times for any reason.

**2. Medium, solid and maintainable: the schedule's test mode is inferred from a constant that the next image may change.**
- **Where:** `updater.ts:491-492`: `settings.healthyWithinMs < TRIAL_LIMITS.healthyWithinMs`.
- **Consequence:** the left side comes from the launcher on the card (100,000 for good); the right side is this release's own copy of `keyset.ts`. The design calls 100 s unverified on the Pi. If a later image raises `TRIAL_LIMITS.healthyWithinMs`, every release built after that runs the test schedule on every older card: the zone forced to `Australia/Brisbane`, the first check at 10 s, and a pointer request every 5 s while a release waits in the window.
- **Why no check catches it:** the frozen pin's message speaks of the launcher protocol, not of this. Brisbane is also a real site zone, so a test there would not show it.
- **Smallest fix:** compare with a literal in `updater.ts` (`100_000`, "the lowest window a field launcher gives; never raise") and pin it in a test. Better, while `launcher/child.ts` is not yet on any card: have the launcher pass an explicit setting when its test limits are in force.

**3. Medium, maintainable: three control paths read log lines instead of typed values.**
- **Rule 1's list of unreadable records.** `main.ts:285`, `:299`, `:313` take it from `unreadableRecords` (`update/schedule.ts:476-486`), which scrapes the store's `state_record_unreadable` line. No test covers this wiring end to end: `state_unreadable` appears only in `trial.test.ts`, with an injected list. Open the store with the plain `log` and rule 1 silently passes a release that cannot read a record.
- **Repair mode's outcomes.** `updater.ts:732-738` matches the event name and the fields `step`, `reason`, `hashFailures` and `sequence`. A renamed field stops repair from moving on.
- **The schedule's replan.** `updater.ts:532` matches `update_staged`.
- **Smallest fix:** a `FileStateStore` getter for the `unusable` names it already collects (`file-state-store.ts:213-220`), and an `onOutcome` callback on `Downloader` that carries the `AttemptOutcome`. A closed union of event names would also replace the README's hand-kept list (finding 12).

**4. Medium, clean: limits on frozen code are recorded as accepted when nobody accepted them.**
- **Where:** `docs/shortcuts.json:637-676` (SH-65 to SH-68, all "unowned"); `docs/security/controls.json` RES-107, RES-108, RES-111, RES-112 and RES-113. Each residual says no record shows an acceptance, yet carries `acceptedOn` and a review date of 2027-03-04.
- **Two cannot be revisited after the first card is flashed:**
  - RES-108: a hang counts toward demotion, against U8. It is in the frozen launcher.
  - SH-68 (`updater.ts:646-655`): with `keyset.json` lost after a key rotation, repair mode holds until a visit. U1 plans such a rotation.
- **SH-68's stated reason is not yet true.** It says the formats cannot gain a key set version without a new image, but no image exists yet. It can also be closed with no launcher change: in repair mode, probe `keyset-<held+1>` upward, since key sets are root-signed.
- **Smallest fix:** Michael accepts or rejects these before the image is flashed; remove `acceptedOn` where there is no acceptance.

**5. Low, solid: two repair-mode holds never retry.**
- **Where:** `updater.ts:788-791` (`update_repair_failed`) and `:771-775` (`no_target`).
- **Consequence:** a `writeRequest` that throws at `:759` (EIO or ENOSPC on the damaged `/data`) leaves the holding page up until a power cycle, with the release already staged. So does one failed read of the selection and the marks, which `:625-629` turn into "no candidates". `no_release_left` retries every 6 hours; these do not.
- **Smaller issue at `:757`:** it returns without stopping the downloader.
- **Smallest fix:** send both through the same `clock.sleep(REPAIR_RETRY_MS)` loop.

**6. Low, solid (unverified pending runtime): repair mode does not remember a launcher refusal.**
- **Where:** `updater.ts:624-639` (`repairCandidates`).
- **Consequence:** if the launcher refuses the request (`request_refused`), the next repair start finds the same candidate already staged and asks again. That loops at the launcher's backoff (60 s at most), rewrites the selection each round and never reaches the later candidates.
- **What I did not establish:** a concrete case where the launcher refuses what the supervisor's decide step accepts. Both are frozen together, so any such case would be permanent.
- **Smallest fix:** read `selection.last`; put a candidate that was `rejected` last.

**7. Low, maintainable: `main()` is about 330 lines with a dozen mutable variables.**
- **Where:** `main.ts:136-462`. The order of `starting`, `judge`, `updates`, `watchdog`, `stopNow`, `opened` and the rest is held by comments.
- **Also:** `:459-460` call `startDownloads` with no catch, so a throw in `startUpdates` ends the process as an unhandled rejection.
- **Smallest fix:** move the repair branch (`:196-232`) and the judged start (`:297-355`) into functions that return a handle; add a catch that logs.
- **Related:** `updater.ts` (805 lines) holds five concerns. Repair mode (`:574-805`) imports only `update/*` and fits in `update/repair.ts`.

**8. Low, maintainable: a failing state-level pin shows two hashes and no diff.**
- **Where:** `update/state-level.test.ts:88-101` and `:612-621`.
- **Consequence:** the `records` pin hashes `z.toJSONSchema` output. A zod bump that changes that output fails it with no way to tell output noise from a real format change, which teaches people to re-pin.
- **Smallest fix:** commit each description's text per level (`toMatchFileSnapshot`) and compare text.

**9. Low, maintainable: the frozen launcher environment has no sample on the reader's side.**
- **Where:** `updater.ts:113-197` (`readUpdateEnvironment`) against `launcher/child.ts:40-68`.
- **Consequence:** only the process tests tie them, and they always use the repository's current launcher. Once a second launcher generation exists, nothing tests a new supervisor against the environment of the cards already in the field. The notes are pinned for this reason; the environment is not.
- **Smallest fix:** a table test, `readUpdateEnvironment(childEnvironment(...))` for each plan kind, kept as protocol 1's sample.

**10. Low, maintainable: a null baseline means two different things.**
- **Where:** `updater.ts:342-348` (`trialBaseline`).
- **Consequence:** null is returned for the lost-marks trial and for a selection that could not be read. With rules `all`, null is always a read fault, yet the judge then runs with a weaker rule 1: no comparison with the registration before the trial, and no allowance list.
- **Smallest fix:** with rules `all` and no baseline, settle `inconclusive`.

**11. Low, clean: the "401 on a revoked row" branch cannot be reached.**
- **Where:** `update/trial.ts:248-249` and `:436`; the design's 13.1; `trial.test.ts:400`.
- **Why:** `markRevoked` sets the token to null (`file-state-store.ts:390`), and `fetchPointer` returns `no_token` without sending a request (`update/pointer.ts:183`). So `refused` never arrives on that row.
- **Consequence:** rule 3 can never hold there; a trial on a revoked device always ends `inconclusive`.
- **Smallest fix:** delete the branch and say so in the design, or count `no_token` on a revoked row.

**12. Low, clean: text that is no longer true.**
- `update/schedule.ts:83` names `scheduleTimesOf`; the function is `testScheduleOf`.
- `update/pointer.ts:151` says a 401 is "an answer all the same (design 7.1, rule 3)", which the amended rule contradicts.
- `apps/player-supervisor/README.md:203` lists the update events but omits `update_judge_failed`, `update_state_copy_failed`, `update_browser_restart_failed` and `update_repair_failed`.
- `docs/linux-player-update-design.md:3` still reads "PROPOSED... Nothing here is built". The body must be read through three amendment layers (for example line 397: "where sections 3.1 and 12 say 22.18, read 20.19"), and `:342` places the fingerprint test in `packages/player-state`.
- DEC-39 is cited by the plan, the registers and the READMEs but exists only in PR 90 (`claude/cms-59-update-decision`). That branch conflicts with this PR in `docs/linux-player-build-plan.md`. Merge PR 90 first and rebase.

**13. Low, maintainable: test helpers are copied.**
- `supervisorPids` is verbatim in `update/trial.process.test.ts:273` and `update/device-update.process.test.ts:498`. `until`, `start`, `device` and the esbuild build in `beforeAll` are near copies.
- The esbuild flags exist four times: `scripts/player-release/build.ts:81`, `infra/player-image/build-device-app.sh:78`, and both process tests.
- The tests of `device-platform.ts` live in `local-transport.test.ts:298-800`.
- **Smallest fix:** one `process.test-support.ts` beside `launcher.test-support.ts`.

### Documented limits, not new findings
- A restored release whose verdict could not be written starts no updater in that run (design 13.1).
- Test limits on an image with a development root (RES-111).
- A local reset during a trial is not undone (SH-65).
- The start gate lasts milliseconds on a device (README line 200).

### Checked and found sound
- The copy rules for a revoke, a pairing and a reset.
- The verdict write and `written()`.
- The order of the judged start in `main.ts`, and the exit when rule 1 fails.
- The 409 on a report from another release, and the page retiring itself.
- The status route's answer.
- The redirect lint and its tests.