> Kept as the reviewer wrote it. Commit reviewed: `737820e`, the head of `claude/cms-83-retry-spacing` on `origin/main` `7d2e76b`; line numbers are that commit's. The outcome of each finding is in [README.md](README.md).

# Review: CMS-83, a shorter wait after a release's first cut-off or stopped trial (branch claude/cms-83-retry-spacing)

Date: 11 December 2026
Reviewer: Opus 5.5, independent. Read-only: no repository file was changed.
Scope: `git diff origin/main...HEAD` (commits 9045169, f660e61 and 737820e; 12 files).

## What I ran

- `npx vitest run --project unit apps/player-supervisor`: 50 files and 1701 tests passed.
- `npx tsc -p apps/player-supervisor/tsconfig.json --noEmit`: clean.
- `npx eslint` on the six changed TypeScript files: clean.
- `npm run check:docs`: passed. `npm run check:shortcuts`: passed. `bash -n infra/player-image/pi-checks.sh`: passed.
- **`npm run check:controls`: FAILED with 4 findings** (see M1).
- Scratch mutants of `schedule.ts`, run in a copy of the repo at `/private/tmp/claude-501/s/273621854380/scratchpad/opus-review/repo`. Every mutant was killed by the three schedule test files:
  - count `=== 1` changed to `< 2`: 10 tests failed.
  - count changed to `>= 1`: 29 failed.
  - source check removed (the rule's first form): 9 failed.
  - trial/pending check removed: 9 failed.
  - pending check alone removed: 4 failed.
  - sequence check removed: 4 failed.
  - `inconclusive` added to the short wait: 7 failed.
  - `stopped` dropped: 12 failed.
  - re-log on a changed `waitMs` removed: 1 failed.
  - failed request logged with 20 h: 1 failed.
  - short wait 29 min: 26 failed.
  - `<` changed to `<=`: 55 failed.
- A scratch test (`zz-scratch.test.ts` in that copy) ran the real frozen `decide` through the path in L1 and confirmed it.
- I did not run the process tests, as instructed.

Checked first: `docs/decisions-2026-11.md`, `docs/security/control-matrix.md` (B19), the RES-106 residual in `controls.json`, and `docs/reviews/`. There is no earlier CMS-83 round; review-67 of the step 15 round notes that the spacing holds only while `attempt.json` exists.

## Verdict

Not mergeable until M1 is fixed: CI's `check:controls` is red. The rule itself is correct, and its tests are strong.

I found no reachable state in which a release on trial can, by itself, get a second fast retry per deferral reset. Every case I checked gives 20 hours or is already decided earlier in the switch:
- an older selection generation or a write the launcher still owes;
- two manifests under one sequence;
- a pending restored-release verdict;
- resting, `attempt_reset`, the nightly hold, a replan on staging, a supervisor restart, demotion;
- eviction from the counts list, which is documented.

One accident path (a storage fault) does let the cap through; it is L1.

No frozen file, state level, status enum or `TEST_SCHEDULE` value changed.

## Findings

### Medium

**M1. `check:controls` is red at HEAD.**
- Where: `docs/security/controls.json:2563`, `:2577`, `:2591`, `:2619`.
- What: commit 737820e added two lines above line 659 of `docs/linux-player-update-design.md` (a new row in the first table of 13.4 and a new "from its current file" bullet). It did not move the `source` pointers that f660e61 had set.
- Result: RES-114 points to 662 but is on 664. RES-115 and RES-116 point to 661 but are on 663. RES-118 points to 659 but is on 661.
- CI runs this check (`.github/workflows/ci.yml:59`), so the branch fails CI as it stands.
- Fix: add 2 to each of the four lines (confirmed by running the check).

### Low

**L1. The launcher can read the generation before the retry trial's start, and then the cap does not hold.**
- Where: `docs/linux-player-update-design.md:493`; `apps/player-supervisor/src/update/schedule.retry.test.ts:1359-1360`.
- The cap's argument at design 13.4 (line 493) says that after a trial from the short wait, "the current file is that start or a later write, never an earlier one". That is true of what the supervisor reads. It is not true of what the launcher reads at its own start.
- Path, confirmed with the real `decide`:
  1. The short-wait trial's start is written (G2). The generation before it (G1) is the first cut, with a count of 1.
  2. A power cut happens, and at the next launcher start `selection.json` cannot be read. The launcher reads `selection.json.previous` (G1) (`launcher.ts:268`).
  3. G1 names no trial, so the cut is never counted: no deferral, and `writeSelection` is false.
  4. Until its next write the supervisor reads `previous`, which correctly gives 20 h.
  5. The launcher's next write (an end counted, a level raised from the marks, and so on) puts G1's content back as the *current* file. That is the bold row again, and the attempt is already past 30 minutes, so a third trial is requested at once, possibly the same night.
- Storage that loses a synced rename in a power cut gives the same result directly: `selection.json` is G1 again, read as `file`. Design section 12 says such durability "depends on the storage".
- Not reachable by the release alone: an orderly reboot syncs, and SIGTERM/SIGKILL lose nothing. It needs a storage fault or a real power cut on storage that loses writes. The launcher's own ten-deferral count loses the same cut today, so this part is pre-existing.
- The property model cannot find it: `ModelDevice.boot` always reads `this.file`, never the generation before. The model is otherwise faithful to `launcher.ts` (`apply`, `writeOwed`, `instead`/`retry`, settleJudge).
- Suggest: state the assumption (the trial's start is readable by the launcher's next start; design 12) in 13.4's "What the cap bounds" and in the DEC row's known limits. Optionally let the model's `boot` read `older`.

**L2. The design's own test notes are stale or wrong about where the tests are and their timeout.**
- `docs/linux-player-update-design.md:557`: "**Unit**, `schedule.test.ts`, on `decideSwitch`, one case for each row…". Those cases are in `schedule.retry.test.ts`; `schedule.test.ts` only gained `waitMs` and `selectionSource`.
- `docs/linux-player-update-design.md:548`: the "Sentences the rule makes wrong" row for `device-update.process.test.ts` still says "83-4", not "83-4, done". The header and the UPD-04 comment were changed on this branch.
- `docs/linux-player-update-design.md:569`: "Time. Unverified pending runtime… 83-4 measures a case on the laptop and in CI, then sets the timeout". The code now sets 120 s from a laptop measurement only (`device-update.process.test.ts:1074-1077`: "60 s to 67 s a case"). The paragraph should give that, and say that CI is not measured yet.

**L3. The supervisor README's list of log events does not name `waitMs`.**
- Where: `apps/player-supervisor/README.md:227`.
- It lists "`update_switch_held` (with its `reason`)", while it does name `retryInMs` for its sibling events.
- Design 13.4 "Codes" says `waitMs` exists so that `update.log` shows which wait a device is under. This list is where someone reading the log looks.

### Observations

**O1. "First cut" wording is looser than the rule in several places.**
- Where: `infra/player-image/README.md` 19.9 ("30 minutes later after its first cut"), `infra/player-image/pi-checks.sh:36-38`, `apps/player-supervisor/README.md:214`, design 5.3 (line 179) and 8, and the `RETRY_SPACING_MS` doc comment at `schedule.ts:119`.
- The rule is "the release's first *deferral*, when that deferral was a cut or a stop". A release whose first deferral was `inconclusive` or `environment` gets 20 hours on its first cut.
- 13.4, the 7.2 row ("for a release's first one, when it was a power cut or a stop") and the DEC row are exact.
- Nit: `pi-checks.sh:38` now ends a comment line early at "Skipped when".

**O2. An unreadable `attempt.json` in the bold row gives 30 minutes, not 20 hours.**
- Where: `schedule.ts:497`; design 13.4, second table.
- After `attempt_reset` writes the time now, the next request comes 30 minutes later, not 20 hours.
- This is documented in 13.4's second table, tested ("an attempt that cannot be read… the request 30 minutes on"), and does not loosen the cap: the count still allows one such request. It is the one "unreadable" case that is not 20 h. Every unreadable or mismatched *selection* case is 20 h (`attemptSpacing`, `schedule.ts:452`).

**O3. RES-106's reasoning is right and stated; who accepted the wider wording is not recorded.**
- The new reason in `controls.json` (around line 2433) says that a taken-over supervisor can delete or rewrite `attempt.json` and the counts, so no wait and no ten-deferral count binds it, and that CMS-83 reads only those files. 13.4 (lines 501-503) gives the "an absent `attempt.json` switches at once" mechanism exactly as the code has it (`readLastAttempt` → `none` → no spacing step). The claim that the cap bounds accidents and not a malicious release is correct.
- But:
  - `acceptedBy` still records only the 2026-12-04 acceptance. Unlike the link swap and key-set additions, it does not say that the `attempt.json`/counts sentence was added on 2026-12-11 and by whom it is accepted (DEC-xx, once numbered, or "nobody yet").
  - The design's own RES-106 text (line 417, and line 81) was not given the same words.

**O4. A pre-existing 7.2 row disagrees with 13.4 and line 380 about who orders a stop.**
- Where: `docs/linux-player-update-design.md:259`.
- The row's text "SIGTERM: an orderly restart, which only the release on trial can have ordered at that hour" disagrees with 13.4 (a person's script, the bench case) and line 380 (a UPS or a site's power schedule).
- The branch correctly fixed the same row's outcome ("however many: a stop never marks the release bad", which matches `onStop` in `selection.ts`), but left this stale part.

**O5. Log rules checked and correct.**
- `waitMs` comes only with `spacing`.
- The line is written again only when the wait changes under an unchanged `spacing` state.
- A request that could not be written logs the deciding wait.
- `attempt_reset` carries no wait.
- No strict parser of the line exists; `updater.staged.test.ts` uses `toEqual` only on a `nothing_waiting` line.

**O6. Process tests: they would fail on the old code.**
- On the old code, the step "move the API time 30 minutes, then `update_requested` within 30 s" times out, because the rule there is 20 h.
- On a cap mutant (`>= 1`), the "no request at 03:35" step fails.
- The 03:35 and next-night moves stay inside the window and outside 03:17-03:31 given the measured run times, and `moveApiTime` throws otherwise.

## What I could not verify

- **The process cases (unverified pending runtime):** that they pass under the 120 s timeout in CI and alongside the other three cases; I did not run them.
- **The bench Pi (83-7):** a real power cut, systemd's restart of the launcher after SIGTERM, and whether the Pi's storage keeps a synced rename through a power cut (which decides how reachable L1 is).
- Whether a release could starve the board until the hardware watchdog resets it; 13.4 marks this unverified.
- The DEC number (DEC-xx is to be assigned at merge).
