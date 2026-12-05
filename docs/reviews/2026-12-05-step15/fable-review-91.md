# Review of PR 91 (the frozen core): `main` → `claude/cms-59-step15-launcher-core`

**Verdict: ready after named fixes** (findings 1 to 4). Each is a few lines in a frozen file, cheap now and impossible after the first card is flashed.

Read from `/private/tmp/claude-501/s/381143882734/scratchpad/wt-image`; the 13 frozen files are byte-identical there and at the PR's head. Nothing was edited.

**What I ran** (macOS, Node 23.10):
- The unit tests of the core pass (364), and the launcher's process tests pass three times in a row (13 each).
- My probes are in `/private/tmp/claude-501/s/381143882734/scratchpad/fable-pr91/` (`probe.mts`, `probe2.mts`, `probe3.mts`, `scen.test.ts`, `roundtrip.test.ts`, `repairfuzz.test.ts`).
- Findings 1 to 6 are confirmed by those probes; 7 and 8 are from reading only.

**Unverified pending runtime:** nothing ran on Linux, the Pi, systemd or Node 20.19. I simulated EIO with EACCES.

I found nothing that starts an unsigned, revoked, wrong-product or below-floor release.

## Findings, most severe first

**1. Medium, solid. A selection or marks file that cannot be read can never be written again.**
- Where: `apps/player-supervisor/src/update/selection-files.ts:529-542`, called at `:514`.
- `currentIsWhole` rethrows every error but ENOENT, so `writeAtomically` rejects before its rename. The fix round made the reads `unreadable` but left this write path.
- Probe: with `selection.json` and `marks.json` unreadable, `readSelection` falls back to `.previous`, and `writeSelection` and `writeMarks` reject with EACCES every time.
- In the field this is one bad block (EIO) under either file, the "sick but readable card" the earlier reviews aimed at.
- Bad `selection.json`: no trial ever starts (`ifWriteFails: instead`), so the device stays on its release until a visit.
- Bad `marks.json`:
  - `writeOwed` stops at the marks, so a confirmed trial is never recorded.
  - The write is retried every 10 s for good, a temp file and an fsync each time.
  - Each restart counts a cut-off, until the release rests after ten.
- Smallest fix: return `false` on any error in `currentIsWhole`, as the file's header already says ("a generation that cannot be read never replaces a good one"). Add a test that a write over an unreadable current file succeeds.

**2. Low, solid. The launcher's safety net treats a dead child as a running one and then idles for good.**
- Where: `apps/player-supervisor/src/launcher/launcher.ts:825-826`, with `:760-773`.
- `fail()` returns when `this.child` is a child of the selection. A judged child that has exited is still `this.child` until `onEnded` reaches line 773, and its timers were cleared at exit.
- Probe: a trial child writes a `failed` verdict and exits, and one unexpected throw happens while that verdict is decided. `launcher_failed` is logged, then no child and no timer for 40 simulated minutes. systemd sees a live launcher, so the screen stays black until a power cycle.
- I had to inject the throw (from the log). I know no natural trigger, which is why this is Low.
- A milder form: when an event fails while a live trial child runs, its effect is dropped. A failed `no_verdict` leaves the trial with no limit.
- Smallest fix: in `fail()`, treat `running.ended !== null` as no child (set `this.child = null`, then `startFallback()`).

**3. Low, solid. A stop signal is not seen during the start backoff, and a child is spawned after it.**
- Where: `launcher.ts:592-595` and `:554-559`.
- The backoff sleep, up to 60 s, runs inside the queue and cannot be cut short. `startChild` does not check `this.stopping` after it.
- Probe: SIGTERM in a crash loop. The launcher exits 60,000 ms later, after spawning one more child and sending it SIGTERM.
- The unit sets `TimeoutStopSec=30` (`infra/player-image/.../tinnox-supervisor.service`), so a reboot or `systemctl restart` during a crash loop waits 30 s and ends in SIGKILL. No file is lost (same as a power cut).
- Smallest fix: resolve the sleep on `stop()`, and return from `startChild` when `this.stopping`.

**4. Low, solid. A release marked bad stays named as `previous`, so its directory is never trashed.**
- Where: `apps/player-supervisor/src/update/selection.ts:627-638`.
- `markBad` clears `demoted` (`:635`) but not `previous`.
- Probe: a display is pinned back to its previous release (UPD-05), the trial fails and the restored release is healthy. Result: `bad: [11]`, `previous: 11`, `trash: []`.
- The directory, up to 64 MiB, stays until the next confirmed trial, against design 7.2 ("the directory is removed"). The fallback chain is then current, then factory.
- In my random runs this state appeared in 73 steps of 4,000 runs.
- Smallest fix: `if (sameKey(this.sel.previous, key)) this.set('previous', null);` in `markBad`.

**5. Low, solid. A directory at one of the launcher's own file names blocks every write for good.**
- Where: `selection-files.ts:503` (`rm(temp, { force: true })`), `:521` (the rename) and `:414`.
- Probe: a directory at `selection.json.tmp` gives `write_failed ERR_FS_EISDIR` at every event. A directory at `selection.json` gives `selection_lost` at every start and EISDIR at every write.
- Only a taken-over supervisor can make one. RES-106 lists what it can do, but not "stop every later update until a visit".
- Smallest fix: `rm(..., { recursive: true, force: true })` for the temp names, and remove a non-file at the final name before the rename. Otherwise add the form to RES-106.

**6. Low, solid. A request for the release already running as a fallback starts a trial of itself.**
- Where: `selection.ts:1124-1130` and `:1162-1165`.
- Probe: current 12 is `unusable`, 11 runs as the fallback and asks for 11. The trial runs with `from` = itself, and on confirmation `current: 11, previous: 11`, with 12 trashed.
- Today's supervisor never asks for its own release (`download.ts:201`), so this needs a supervisor bug. The launcher is the frozen side.
- Smallest fix: refuse `already_current` when `child.release === id`, before the trial path.

**7. Low, solid. A child that cannot be started, or that the kernel kills, counts towards demotion.** Read, not run.
- Where: `apps/player-supervisor/src/launcher/child.ts:102-110` and `selection.ts:1019-1039`.
- A spawn that fails (EAGAIN, ENOMEM) ends with `(null, null)` and is counted like a crash. So is an OOM kill.
- Three such ends in about 14 s demote a good release, and a second demotion marks it bad.
- RES-108 names only the hang. Either do not count an end with `code === null && signal === null`, or widen RES-108's text.

**8. Low, solid. A retried start runs the whole start under a running fallback supervisor.** Read, not run.
- Where: `launcher.ts:867-871`, calling `begin()` (`:258`, `:268-270`, `:279`).
- `recover()` removes the `.staging-*` trees, temp files and notes of the factory supervisor that is running, though the comment at `:267` says "before any child runs".
- Smallest fix: skip the leftovers, temp files and notes in `begin()` when a child runs.

**9. Maintainable. `Child.repair` is optional, and the property test's device drops it.**
- Where: `selection.ts:315`. The device model is in `selection.test.ts` at this PR's head, and at `selection.property.test.ts:62` later in the stack.
- No random run ever makes a request from repair mode, which is the dead-end path the fix round added (`selection.ts:1130`).
- I ran 4,000 runs with it carried (408 repair-mode requests): the invariants hold.
- Fix: make the field required, so the type forces the test to carry it.

**10. Maintainable. Two hand-kept lists decide whether a release is deleted, and no type holds them.**
- `tree-check.ts:96-105` (`BEFORE_SIGNATURE`): a new refusal in `verifyRelease` defaults to `signed: true`.
- `facts.ts:73-88` (`DAMAGE`): an allow-list, so its default is safe.
- Fix: have `verifyRelease` return `signed` itself, or type both as `Record<…Refusal, …>` so a new reason does not compile.

**11. Maintainable. Copies that can drift, with no check holding them equal.**
- `errorCode` five times: `release.ts:713`, `tree-check.ts:109`, `selection-files.ts:362`, `notes.ts:142`, `disk.ts:10`.
- `isPlainObject` and `hasExactly` twice, with different signatures: `release.ts:86-93` and `selection-files.ts:89`, `:153`. `sha256Hex` twice.
- The directory-name rule: the pattern at `selection.ts:49` and `selection-files.ts:310`, and the function at `selection.ts:52` and `release.ts:562`.
- The "named by the selection" set: `selection.ts:644-657` and `launcher.ts:169-181`.
- The trial limits, three times: `selection.ts:87-95`, `keyset.ts:86-90`, `config.ts:61-70`. `raised()` at `launcher.ts:165` assumes they are equal.
- Rule 7.3: `release.ts:542` (used by `download.ts`) and inline at `selection.ts:1146-1147`.
- The frozen files may import each other, so export one of each. At the least, add one test for the limits and one for the directory name.
- `FILE_SEGMENT` is held equal by `release.test.ts:688`.

**12. Maintainable. The pin (`launcher/frozen.test.ts:13-27`).**
- The list is kept by hand. A new `launcher/*.ts` passes the lint pattern (`./[a-z-]+\.ts`) and is not pinned. Fix: a test that the pinned set is every non-test file of `launcher/` plus `FROZEN_UPDATE_MODULES`.
- It pins source bytes, comments included. The untrue comments of finding 16 can now only be fixed with "a decision on LAUNCHER_PROTOCOL and a new image", so fix them in the change that takes findings 1 to 4.
- It pins the source, not the `launcher.mjs` the image runs. I did not verify what ties the two (PR 95).

**13. Maintainable. Tests.**
- `keyset.ts` and `tree-check.ts` have no test file; their tests are inside `release.test.ts` (1,000 lines).
- `selection.test.ts` is 1,742 lines at this head. It is split later in the stack.
- `launcher.test.ts:445-463` reaches the factory fallback by making `deps.spawn` throw. The real `spawnSupervisor` never throws (`child.ts:96-104`), so that test's trigger cannot occur on a device. No test covers what a failed spawn really does (finding 7).
- No test reads a decided selection back through `readSelectionBody`. A selection the launcher wrote and then refused would reset its counts. I ran 3,000 random runs: it holds.
- `ManualClock`, `FakeChild` and the harness are local to `launcher.test.ts`, not in the test support.

**14. Maintainable. `onRequest` (`selection.ts:1086-1181`).**
- It is about 95 lines with three paths. The bad, floor and facts checks are written twice in different orders (`:1106-1110` and `:1132-1137`).
- `ReleaseId` is a bare `string`, so a hash or a path type-checks where a directory name is meant.

**15. Clean. Dead or misplaced code in frozen files.**
- `readsLevel` (`release.ts:535`) and `floorOf` (`release.ts:549`) have no caller outside tests. The launcher computes the floor inline at `selection.ts:1096`.
- `Limits.healthyWithinMs`, `verdictLimitMs` and `writeRetryMs` (`selection.ts:72-74`, `:84`) are never read by `decide`. They are the launcher's timers and belong with `TIMING`.

**16. Clean. Comments and names that are no longer true.**
- `main.ts:43-44`, `config.ts:24-26` and `keyset.ts:9-10`, `:158` say a field image never has a development root. Design 13.2 (RES-110, RES-111) says pilot images are field builds that do.
- `launcher.ts:13-16` and `selection.ts:73` say "fixed limit of 120 s" and "60 s". A key set may now raise both.
- `child.ts:22` says "The supervisor reads these in later pieces".
- Fix-round narrative in tests: `describe('review: …')` at `selection.test.ts:1274`, `:1330`, `:1433`, and "Review finding (piece 2, decision 16)", which cites a scratch report not in the repository. `launcher.test.ts:430` has the same.

**17. Clean. Documents.**
- `docs/linux-player-update-design.md:3` still says "PROPOSED … Nothing here is built".
- `keyset.ts:9` cites DEC-39, which `docs/decisions-2026-11.md` does not hold. It is in pull request 90, so merge that first.

**Observation. The frozen reader checks baseline fields the launcher never decides on.**
- Where: `selection-files.ts:192-195` (`REGISTRATION_ID`, `ALIVE`, `RECORD_NAME`, at most 32 names).
- A later supervisor whose baseline breaks one of them can never ask for a trial. It is not demoted for it either, because it asks hours after its start.
- The guards are `writeRequest`'s self-check (`notes.ts:87`) and the laptop acceptance test. I did not verify that today's record names and registration ids all match.

## Verdict

**Ready after named fixes: 1 to 4.** Finding 1 strands a device on one bad block. Findings 2 to 4 are a few lines each in files nobody can change after the first flash. Take the comment fixes of 16 in the same change, so the pin moves once. The rest can go to cards.
