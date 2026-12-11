> Kept as the reviewer wrote it. Commit reviewed: `737820e`, the head of `claude/cms-83-retry-spacing` on `origin/main` `7d2e76b`; line numbers are that commit's. The outcome of each finding is in [README.md](README.md).

# Fable 5.2 review of CMS-83: the 30-minute wait after a release's first cut-off or stopped trial

**Date:** 11 December 2026
**Scope:** `git diff origin/main...HEAD` on `claude/cms-83-retry-spacing` (commits 9045169, f660e61, 737820e; 12 files). Read-only: no repository file changed.

**Verdict:** no Critical or High. Two Medium: one reachable fault state gives a third trial at the short wait (M1), and `npm run check:controls` is red (M2). Five Low, all documents or test timing. No frozen file, state level, status enum or `TEST_SCHEDULE` value changed.

## What I ran

| Check | Result |
|---|---|
| `npx vitest run --project unit apps/player-supervisor` | 50 files, 1701 tests passed |
| `npx vitest run --project unit` (whole project) | 309 files, 9267 tests passed |
| `npm run check:docs` | passed |
| `npm run check:controls` | **4 findings (M2)** |
| `npm run check:shortcuts` | passed |
| `npx eslint` on the six changed `.ts` files | clean |
| `npx tsc -p apps/player-supervisor/tsconfig.json --noEmit` | clean |
| 26 scratch mutants of `schedule.ts` against `schedule.retry.test.ts`, `schedule.test.ts`, `schedule.property.test.ts` | 25 killed, 1 survived (O2, equivalent) |
| Scratch reproduction of M1 with the real `decide`, `decideSwitch`, `readSelection`, `writeSelection` | reproduces |

- Not run: the process tests, as instructed.
- Scratch files, all outside the repository:
  - `/private/tmp/claude-501/s/273621854380/scratchpad/fable-review/mutants.sh`
  - `/private/tmp/claude-501/s/273621854380/scratchpad/fable-review/copy/apps/player-supervisor/src/update/zz-scratch-m1.test.ts`
  - `/private/tmp/claude-501/s/273621854380/scratchpad/fable-review/copy/apps/player-supervisor/src/update/zz-scratch-model.test.ts`
- Read first: `docs/decisions-2026-11.md`, `docs/security/control-matrix.md` (B19), the residuals of `docs/security/controls.json` (RES-106 and its neighbours), and `docs/reviews/2026-12-05-step15/`. None records M1.

## Findings

### M1. Medium: the launcher's own start can put the first-cut generation back as the current file, and the short wait is given again

- **Where:**
  - `apps/player-supervisor/src/update/schedule.ts:462` (the `source !== 'file'` condition) and `:47` (the header's claim).
  - `apps/player-supervisor/src/launcher/launcher.ts:268-275`: `begin` takes whichever generation `readSelection` gives.
  - `apps/player-supervisor/src/update/selection.ts:811-826`: `onStart` finds no trial in that generation, so it records no cut.
  - `apps/player-supervisor/src/update/selection-files.ts:489-496`: the next write renames over the unreadable file and leaves `.previous` as it was.
  - `docs/linux-player-update-design.md:493` ("the current file is that start or a later write, never an earlier one") and `:471`.
  - `apps/player-supervisor/src/update/schedule.retry.test.ts:1359-1367`: the model's `boot` always holds `this.file`.
- **The sequence:**
  1. Trial 1 of release 13 is cut. The current file is the bold row: count 1, `cut_off`, no trial.
  2. The request at the short wait starts trial 2. The current file is trial 2's start; `.previous` is the bold row.
  3. Trial 2 is cut by the power, and at the launcher's next start `selection.json` cannot be read (a torn file, a bad block, a transient `EIO`). The launcher takes `.previous`. It holds the bold row and writes nothing.
  4. The supervisor reads source `previous`: 20 hours, as 737820e intends.
  5. Release 12's supervisor ends once within 10 minutes of its start (a crash, an OOM kill, check 5 of `pi-checks.sh`). `countEnd` changes `ends`, and the launcher writes what it holds.
  6. `selection.json` is now readable and is the bold row. The next check gives 30 minutes, and trial 3 starts.
- **Reproduced:** in the scratch test, trials start at 0, 30 and 61 minutes; the third request is a `switch` with `waitMs` 1800000.
- **What it breaks:** two statements of 13.4, "after a trial that started from a request made at the short wait, the next request waits 20 hours" and "any 20 hours hold at most two trial starts". The count stays at 1, so each further fault of the same kind gives one more.
- **How likely:** low. It needs a read fault on a file that was synced before the trial child started, then a counted supervisor end. Design section 12 relies on the storage honouring the flush. A release cannot cause it short of RES-106.
- **Why Medium all the same:** it is the same stale generation that 737820e closed for the supervisor's read, reaching the current file through the launcher instead. The design states the bound without this exception, and the property model cannot find it.
- **The model:** its header lists three exclusions (time going back, `attempt.json` removed, fewer than 16 releases). "The launcher always starts from the current file" is a fourth, and it is not stated. A scratch widening (a power cut may tear the current file; the launcher then boots from the older one) fails within about 200 runs. Its first counterexamples are the S5 kind (a confirmed trial read back as cut off), so the bookkeeping at `:1412-1419` needs adapting before the property can run widened.
- **Fix, one of:**
  - Record it as a known limit in 13.4 and the DEC row, beside "both generations lost", and add the scratch case as an example test.
  - Hold the use of the short wait in a record of the supervisor's own (the "second field" 13.4 already names, or a small file of its own). That also closes decision E's repeat. It is Michael's call, since E was decided the other way.
- A guard on `.previous` ("it must name the waiting release's trial") is not enough: after a transient read fault at the launcher's start, the next write makes `.previous` exactly that.

### M2. Medium: `npm run check:controls` is red

- **Where:** `docs/security/controls.json:2563`, `:2577`, `:2591`, `:2619`.
- The four `source` lines were moved by 138 in f660e61. Commit 737820e then added two more lines to the design above them and did not move them again.
- The check's output: RES-114 is on `docs/linux-player-update-design.md:664` (file says 662); RES-115 and RES-116 on `:663` (661); RES-118 on `:661` (659).
- **Fix:** set the four to 664, 663, 663 and 661. No other line citation into the design moved; the rest point above line 433.

### L1. Low: RES-106 was widened without a record of who accepted the new words

- **Where:** `docs/security/controls.json:2433-2437`; `docs/linux-player-update-design.md:417` and `:503`.
- The reason now names `attempt.json` and the counts of deferrals. `acceptedOn` is still 2026-12-04, and `acceptedBy` lists only the link swap and the key set as not yet accepted. The new words are in neither group.
- 13.4 says "Michael sees the change, since the residual is his". Seeing is not recorded as accepting; A to G do not include it.
- The `source` line (`:417`) does not carry the new words either; only 13.4 does.
- **Fix:** once Michael has accepted it, say so in `acceptedBy` with the date, and add the sentence to `:417`. Same pattern as L2 of `docs/reviews/2026-12-10-cms-75-wpa3-return/fable-review.md`.
- The reasoning itself is right and stated; see "Checked, no finding".

### L2. Low: 13.4's "Tests" and "Sentences" lists do not match what was built

- `docs/linux-player-update-design.md:557` puts the unit cases in `schedule.test.ts`. They are in `schedule.retry.test.ts`; `schedule.test.ts` only gained `waitMs` in five expectations.
- `:548` leaves the `device-update.process.test.ts` row at "83-4", not "done". Both sentences are changed in this branch (the test file's header and its line 1068).
- `:569` still reads as a plan ("83-4 measures a case on the laptop and in CI, then sets the timeout"). The test is built with 120 s from a laptop measurement only.

### L3. Low: the two new process cases have a tighter limit than the three shorter ones

- **Where:** `apps/player-supervisor/src/update/device-update.process.test.ts:1077` (120 s) against `:944` (170 s).
- Each new case has two trials, three launcher starts and a fixed 20 s with no request. The comment gives 60 to 67 s on a laptop with five cases at once.
- No CI measurement is recorded. A slow runner fails these two first. Unverified pending runtime.
- **Fix:** measure in CI as 13.4 said, or give them the file's 170 s.

### L4. Low: the supervisor README's log paragraph does not name `waitMs`

- **Where:** `apps/player-supervisor/README.md:227` says `update_switch_held` "(with its `reason`)".
- The `spacing` line now carries `waitMs` too, and is written again when the wait changes. The paragraph names such fields for other events (`retryInMs`).

### L5. Low: the bench documents give the 30 minutes without its condition

- **Where:** `infra/player-image/pi-checks.sh:36-37`; `infra/player-image/README.md:1137`.
- Both say a first cut is asked for again 30 minutes later. That holds only where the release that runs as current carries CMS-83 (design `:514-517`).
- An image whose factory release was built before this, or a device rolled back to an older release, still waits 20 hours. A bench operator reading only the script header would expect a retry that does not come.

## Observations

- **O1. Count eviction is argued, not tested.** The model keeps under `COUNTS_MAX`. By reading `setCounts` (`selection.ts:664-677`) I agree with 13.4:
  - An entry that does not fit reads 0, so 20 hours.
  - No entry is added between a trial's start and its end, so the count after a trial from the short wait is 2 and on the list.
  - A release whose entry is evicted and later fits again gets one more short wait, at least 20 hours on. 13.4 says so (`:483-489`).
- **O2. One surviving mutant, equivalent today.** Dropping `state === 'spacing' &&` at `schedule.ts:826` passes every test, because `decideSwitch` gives `waitMs` only with `spacing`. The sentence "a `waitMs` given with any other state is not logged" is held by no test.
- **O3. `:511` is inexact after an outage.** "A supervisor that asks again has run for the short wait less a restart" fails when the device was off for more than 30 minutes: the retry comes at the first check, two minutes after the start. A request refused or unreadable then counts one end toward demotion. It cannot demote alone: a refusal leaves `rejected` (20 hours), and after an unreadable one the next request is 30 minutes on, past `settled`.
- **O4. The short wait also applies to a repair request.** The schedule takes `downloader.waiting()?.key` (`updater.ts:554`) whether or not it is a repair. For the current release the bold row is reachable only after `restore(false)` in repair mode (`selection.ts:1207-1214`, which keeps the counts). No trial starts on that path. Not a finding.
- **O5. `DEC-xx`** at `docs/decisions-2026-11.md:62` and design `:435` needs its number at merge (DEC-47 is next).
- **O6. The 7.2 row on `SIGTERM`** (`design:259`) was corrected to "a stop never marks the release bad". That is outside the card's list, and it is right against `selection.ts:1280-1294` and `:380`.
- **O7. The header sentence at `schedule.ts:46-48`** ("names that trial, or the count is 2, or the release waits no more") leaves out the pending state: no trial named, count still 1, release still waiting. Conditions 1 and 2 give 20 hours there, so only the comment is short.

## Checked, no finding

- **One fast retry per count reset**, with a launcher that starts from its current file. I traced each of these and found no second one:
  - An owed write (`proceed`, `retry`, `instead`, and a write that fails after its rename).
  - Two manifests under one sequence.
  - Resting, decided before the spacing, from either generation.
  - A demotion, whose `demoted` result uses the short wait up.
  - `attempt_reset`.
  - The nightly hold and the window.
  - `replan` on staging, and a supervisor restart.
  - A restored release's verdict: `failed` with pending, then `environment` and a count of 2, or bad.
  - A trial supervisor after its own `confirmed`.
- **Unreadable or mismatched cases** are 20 hours: no selection, source `previous` or `lost`, a trial or pending named, no last result, another result, another sequence, a count of 0 or 2 to 9, the count under another manifest.
- **An unreadable `attempt.json` is the one case that is not 20 hours**, by design (the second table): it resets, and the wait from then is the row's. It only lengthens.
- **Unchanged:** `selection.ts`, `selection-files.ts`, `notes.ts`, `src/launcher/`, `state-level.ts` and its pins, `SCHEDULE_STATES`, and `TEST_SCHEDULE`'s values. `trial-request.ts` and `updater.ts` changed in comments only.
- **RES-106's reasoning is right and stated.**
  - An absent `attempt.json` reads as `none` and switches at once (`schedule.ts:355`, `:495-503`). That was so before this change.
  - The cap bounds accidents, not a release that deletes the file or rewrites the selection.
  - The rule reads only files that residual already gives away.
- **`waitMs` rules** match 13.4's "Codes": on a `spacing` hold and on a switch; logged again when the wait changes under `spacing`; the decision's wait after a request that could not be written; none on `attempt_reset`; not in the status route. Mutants of each rule are killed.
- **The tests have teeth.** Mutants killed include: any source, trial-only, pending-only, an extra result, cut-only, stop-only, no sequence check, `>= 1`, `<= 1`, count by sequence only, 29 and 31 minutes, `<=`.
- **The process cases fail on the old code, by reading:** no request within 30 s of the 30-minute move, and no `waitMs` on the line. A `>= 1` mutant would fail the second `waitMs` assertion.
- **Arithmetic in the documents** agrees with the code: "about 02:33", "03:18 to 03:31", "six in the default window", "nine nights".

## Unverified pending runtime

- The two new process cases and UPD-04 were not run by me; their pass, and their time in CI (L3).
- Whether `check:controls` was green on `origin/main` before this branch. I infer it from the diff, which moved exactly these four lines.
- The bench run (83-7): `trial_cut_off`, count 1, `waitMs` 1800000 and a second trial within about 45 minutes on a Pi.
- M1 on real storage: whether a card can lose or tear a synced `selection.json` at a power cut. The sequence is proven only with the file made unreadable by hand.
- Whether a release could starve the board until the hardware watchdog resets it (13.4 marks this unverified too).
