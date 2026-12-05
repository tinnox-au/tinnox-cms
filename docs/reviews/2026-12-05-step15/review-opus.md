Review of step 15, pieces 1 to 3 (branch claude/cms-59-step15-launcher-core, 3c80c09; worktree is clean). The 504 unit and process tests pass on macOS with Node 23.10. Nothing ran on Linux, on the Pi, under systemd or on Node 22.18. I confirmed the claims marked "verified" with throwaway scripts in /private/tmp/claude-501/s/381143882734/scratchpad/review-opus/ (dead-end.ts, io.ts). I found nothing that lets an unsigned, wrongly signed, revoked, out-of-range, wrong-product or wrong-environment release start. Verify-first-then-parse holds for releases and key sets. The `__proto__` key, numbers past 2^53 and `-0` are all handled.

## Findings, most severe first

**High 1. Any persistent data-partition error makes the launcher exit with no child, every time, forever.**
- Where:
  - `apps/player-supervisor/src/launcher/launcher.ts:207-241`, `:282`, `:664-670`
  - `apps/player-supervisor/src/update/selection-files.ts:379-389`, `:403-406`, `:363-364`
  - `apps/player-supervisor/src/update/notes.ts:121-126`
  - `apps/player-supervisor/src/launcher/disk.ts:84-94`
- What fails: `readGeneration` rethrows every error except ENOENT. Verified: a `selection.json` that cannot be read throws EACCES. `removeNotes` and `removeTempFiles` throw ERR_FS_EISDIR when a directory sits at `request.json`, `verdict.json` or a `*.tmp` name (verified). `ensureDirectory`, `openUpdateDirectory` and the `readdir` of `releases/` throw too.
- Any of these during `begin()` or an event goes to `fail()`, which exits 1 without starting anything, not even the factory release on the read-only root.
- The unit has `Restart=always` and `StartLimitIntervalSec=0` (`infra/player-image/.../tinnox-supervisor.service:15,34`). So the launcher restarts forever, and the design's "second path that starts the factory supervisor" (section 2) can never trigger: OnFailure never fires.
- No supervisor runs, so the watchdog ladder never restarts the device. Causes: a bad sector under `selection.json`, a permission change, or a file put in place of a directory. The screen stays black until a visit.
- A taken-over supervisor can do this on purpose (`mkdir /data/update/request.json`), and it survives reboots. That goes past the U11 residual as written.
- Smallest fix:
  - Treat any error reading the selection, the marks or a note as `unreadable`.
  - Make `removeNotes`, `removeTempFiles` and the leftover sweep best-effort, logging only.
  - In `fail()`, when no child runs, start the factory release with no writes and no judge, and retry later instead of exiting.

**High 2. Demotion down to a factory release that cannot read the stored level is a dead end. Verified.**
- Where: `apps/player-supervisor/src/update/selection.ts:908-918`, `:642-646`, `:958-969`
- What fails: `demote()` sets `current := previous`, which is often null. The demoted release is then recorded nowhere in the selection except `counts`.
- `startFactory` chooses repair mode when the factory cannot read the level. Repair mode has no target (`current` is null), and it has no device token because it does not open the state store.
- If repair mode asks for the demoted release anyway, `onRequest` refuses it as `state_incompatible`: it checks against the factory's manifest. Only the `currentDamaged` branch (`:941-948`) skips that check.
- Test case: current R15 (writes 2), previous null, level 2. Three short ends → factory in repair mode. A request for R15 is refused, so the device shows the holding page until a visit.
- A failed lost-marks trial reaches the same state through `:739` and `rollBack`.
- Smallest fix: never demote into repair mode (a release that crashes but shows content beats a holding page). Or keep the demoted key as the repair target, and judge a repair-mode request for a confirmed release against the recorded level only.

**Medium 1. The recorded level understates what is on disk after a rollback, cut-off or fallback. Verified.**
- Where: `selection.ts:631`, `:648`, `:706`, `:993`. The design says the same ("records the level of the release it last ran").
- What fails: the level becomes the started release's `writes`. But the trial, or the release before it, may have written records at a higher level that the started release reads and does not rewrite.
- Test case: trial R15 (writes 2) is rolled back to R14 (reads [1,2], writes 1), and the level becomes 1. Then R14 is damaged, and the factory (reads [1]) starts **not** in repair mode on level-2 records. The result is a pairing screen on a paired device, which is exactly what section 7.3 exists to prevent.
- Smallest fix: never lower the level on a start (`level := max(level, writes)`). Record this as a design change.

**Medium 2. Every check failure except a revoked key counts as `damaged`, so device faults delete good releases.**
- Where: `apps/player-supervisor/src/launcher/facts.ts:106-109`; `selection.ts:614-620`
- What fails, three ways:
  - `io` (EIO, EMFILE, EACCES during the walk or reading `release.json`) trashes current and previous.
  - `signature`, when `/data/update/keyset.json` cannot be read and the image's key set lacks the rotated key, trashes every release signed after a rotation.
  - A previous release that fails for any reason (absent included) is dropped from the selection for good (`set('previous', null)`). That includes `no_keyset` (`facts.ts:92`) while its directory is intact.
- A card with intermittent read errors churns: trash, re-download, trash again. This goes against U8's "device faults only defer."
- Smallest fix: add a fact for `io` and for `signature` when the data key set was refused or unreadable. Skip such a release without trashing it or changing the selection, and do the same for `absent`.

**Medium 3. A request that is refused is never counted as an end, and each refusal rewrites the selection.**
- Where: `selection.ts:934-939`, `:871`, `:526-530`
- What fails: `onRequest`'s refusal path skips `countEnd`. `Draft.set` compares objects by identity, so `last` is rewritten every time.
- A supervisor bug that asks at every start (its own current release, a refused target) loops: request, exit, refuse, start, about every 2 s. It is never demoted, and each loop makes a synced selection write. The frozen launcher's only guard against such a loop is missing.
- Smallest fix: call `countEnd` on the refuse path, and skip the write when `last` is unchanged by value.

**Medium 4. When the selection is lost but the marks survive, the level is unknown and the factory starts normally even if it cannot read the state** (builder decision 16).
- Where: `selection.ts:686-713`; the marks format at `selection-files.ts:318-333`
- What fails: on that path the level is null, so `startFactory` starts the factory normally even when it cannot read the stored records. The result is a pairing screen on a paired device.
- The marks format is frozen and has no level field, so this must be decided now.
- Smallest fix: add a `level` to the marks, the highest level ever written. It only grows, so it fits the marks' merge rule.

**Low 1. Limits disagree between frozen readers.**
- Levels: `release.ts:368` allows up to 2^31-1, but `selection-files.ts:161,292` caps them at 10^6. A signed release that writes above 10^6 makes every later selection unreadable.
- Sequences: up to 2^53-1 in the manifest (`release.ts:462`) and in key ranges, but 10^15-1 in directory names and the selection (`selection.ts:42`, `selection-files.ts:159`).
- Fix: use the same bounds in all of them.

**Low 2. `stopChild` waits for the child's exit with no bound** (`launcher.ts:560`). A child stuck in uninterruptible sleep (a failing card) blocks the queue for good.

**Low 3. "Revocations only grow" can be bypassed** (`keyset.ts:277-281`). Drop a revoked key's record in set N+1 and add it back active in N+2. It needs the threshold of roots, but the stated invariant does not hold. Fix: require every held revoked key id to stay listed as revoked.

**Low 4. An orderly system shutdown during a trial counts as a stop** (`selection.ts:1004-1018`). Examples are a UPS or a site's power schedule. Two such stops mark the release bad for good. This follows the design but goes against U8's "power". The current unit still has `KillMode=control-group` (tinnox-supervisor.service:39); piece 12 should set `mixed`, as the builder recommends. Unverified pending runtime.

**Low 5. The Node check uses the launcher's own Node, but the child runs `TINNOX_LAUNCHER_NODE`** (`release.ts:521`, `config.ts:221`). Every start checks `requires.node` against `process.versions.node`, which differs whenever the unit sets another Node.

**Observations**
- **A hang counts towards demotion** (`launcher.ts:579-583`, `selection.ts:884-900`). A card stall over 60 s demotes the release, and a second episode marks it bad: device faults mark releases bad, against U8. Combined with High 2, this can end in repair mode.
- **Test limits on pilot images.** Pilot images carry a development root (DEC-39), so on them the only gate for `TINNOX_LAUNCHER_TEST_LIMITS` is the unit (`main.ts:46-55`). Nothing the supervisor writes changes the limits, provided `/opt/tinnox/*` and the unit are root-owned. The root is a RAM overlay, writable by a file's owner. Piece 12 should refuse the variable in any built image and check ownership.
- **A test that does not test its claim.** `release.test.ts:788` says it refuses a pipe "without blocking", but the walk's `lstat` refuses the pipe before any open. The `O_NONBLOCK` race path is untested.
- **Frozen limits not yet checked against a real build.** 200 files, 64 MiB and the `FILE_SEGMENT` character set are fixed in the image. The real bundle and supervisor build was not checked against them (piece 4). Unverified.
- **The data directory differs.** The launcher hard-codes `<dataRoot>/player`, while today's image uses `/data/supervisor` and `/data/log/supervisor`. Piece 12 must move it or reflash.

Logging: I found no data-partition path or content in the launcher's own lines. Crash consistency: writes happen before the child is started, marks before the selection, and the trash only once nothing is owed. Every cut point I traced leaves a whole old or new state. The request note is removed before the trial's selection is written (`launcher.ts:631`); a cut there behaves like a cut at S1.

## Builders' decisions I disagree with
- **Piece 3, #8** (exit 1 on an unexpected I/O error): see High 1.
- **Piece 2, #16** (lost selection: the factory starts normally): see Medium 4.
- **Piece 3, #1, and the `absent` handling in `chooseStart`** (no trust or an absent previous changes the selection, setting `currentDamaged` and dropping `previous`): an absent release should leave the selection alone. See Medium 2.
- **Piece 2, #8** (the demoted release is not trashed): agreed, but it must also stay named as a target. See High 2.
- **Piece 2 and the design: the level becomes the started release's `writes`**: see Medium 1.
- **Piece 2, "refusals are not ends"** (implicit): see Medium 3.

I agree with piece 1 #3, #5, #7, #11 and #12, piece 2 #5 and #9, and piece 3 #3, #4 and the `KillMode=mixed` recommendation.
