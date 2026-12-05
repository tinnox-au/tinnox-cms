## Second review of step 15, pieces 1 to 3 (weighted to the decision table, the launcher process and dead ends)

I ran the unit suite: 504 tests pass. I ran five scenarios straight against `decide()`; the script is `/private/tmp/claude-501/s/381143882734/scratchpad/review-second/scenarios.ts`. Findings 1, 2, 5 and 6 are confirmed by that script. I did not edit the worktree.

### Findings, most severe first

**1. High. A key revocation blocks the release that replaces it, then sends the device to the factory release, often in repair mode with a target it can never fetch.**
- Where: `selection.ts:959-969`, `facts.ts:106-109`, `selection.ts:614-619`.
- Failure: a device runs C, signed by K_old. Its supervisor fetches key set N (which revokes K_old), as design 3.3 requires before any install, then stages R (signed by K_new) and asks for a trial.
  - S2 checks the running release fresh. C comes back `revoked`, and `revoked` facts carry no manifest, so `runningManifest` is null and R is refused as `state_incompatible`.
  - `startCurrent` then trashes C (and P if K_old signed it too) and starts the factory.
  - If the factory cannot read the level, it starts in repair mode with `currentDamaged` pointing at C. C is revoked, so it never passes. Each repair cycle downloads up to 64 MiB and rewrites the selection: wear and a dead end.
  - Scenario 1 shows the whole sequence. This is the flow revocation exists for (a leaked key), and it hits every device whose running release that key signed.
- Smallest fix:
  - Give `revoked` facts the manifest, as `damaged` factory facts already have it (`facts.ts:106`).
  - In `onRequest`, judge the levels on that manifest plus `sel.level`.
  - Until it is fixed, pieces 6 and 7 and the runbook must never put a revocation in the same key set that brings in the replacement key.

**2. High. Some paths set `current` to the factory while the level is one the factory cannot read: repair mode with nothing to repair, for good.**
- Where: `demote` at `selection.ts:908-920` (current becomes previous, which may be null), the lost-marks trial at `selection.ts:729-744`, and `startFactory` at `selection.ts:642-647`.
- Failure, demotion: current T4 (writes 3) and previous T3 (writes 2) each end three times within 10 minutes. Device faults count here too. Result: `current: null`, factory `repair: true`, `currentDamaged: false` (scenario 2).
- Failure, lost marks: both files lost, a power cut during the lost-marks trial, then factory repair mode with no target (scenario 5).
- Why it is permanent: repair mode does not open the state store, so it has no token, no pointer and no request. The demoted release stays on disk and is never asked for again.
- Smallest fix:
  - Do not demote when the next start would be repair mode; keep restarting the current release.
  - In the lost-marks branch, start the release as `current` (not as a trial) when the factory cannot read its `writes`.

**3. High. Any unexpected I/O error makes the launcher stop the child and exit 1, so a sick but readable card becomes a black screen. (Exact errno unverified pending runtime.)**
- Where: `launcher.ts:207-242` (`begin`), `launcher.ts:490` (`removeNotes` → `syncDirectory` before every start), `launcher.ts:664-670` (`fail`), `selection-files.ts:386,405`, `notes.ts:125-126`.
- Failure: EIO on `selection.json`, or `/data` remounted read-only after an ext4 error or at the card's end of life (a directory fsync then likely returns EROFS). `begin` throws, the launcher exits 1, systemd restarts it every 5 s and no supervisor ever starts.
- The design's safety net, "a second path that starts the factory supervisor", cannot be an `OnFailure=` unit: with `Restart=always` and `StartLimitIntervalSec=0` (`tinnox-supervisor.service:17,34`) the unit never reaches failed.
- Smallest fix:
  - Make the note and temp removal and the directory syncs best effort (log the code, go on).
  - Treat a read error on a launcher file as `unreadable`.
  - In `fail`, when no child runs, start the factory release instead of exiting.

**4. High. Check failures that are not damage to the release still trash it.**
- Where: `facts.ts:106-109`, `selection.ts:617`, `selection.ts:701,723`, `keyset.ts:367-373`.
- Failure: if `/data/update/keyset.json` is torn, corrupt, missing or caught mid-write by the supervisor, `chooseKeySet` quietly falls back to the image's key set. Every release signed by a later key then fails with `signature`, which counts as `damaged`, and current and previous are renamed to `.trash-*`.
  - A transient `io` error is trashed the same way.
  - With the factory unable to read the level, this ends in the repair loop of finding 2.
- Smallest fix: trash only on content damage after a signature has verified (`size_mismatch`, `hash_mismatch`, `missing`, `unlisted`, `not_regular`, `name_mismatch`). Report `signature`, `io`, framing and key reasons as `absent` (skip, keep), at least when `loadTrust` reports a `dataRefusal`.

**5. Medium. Starting a fallback lowers the recorded level, so the factory can later open state it cannot read: the pairing screen on a paired device.**
- Where: `selection.ts:631` and `selection.ts:648`.
- Failure: current C (writes 2) is damaged, so P (writes 1, reads 1 and 2) starts and the level becomes 1 at spawn, before P has rewritten anything. P is then demoted, and the factory (reads 1) starts normally on level-2 records (scenario 3). This is exactly what repair mode exists to prevent.
- Smallest fix: keep the level at `max(level, writes)` and never lower it. Also keep the level in the marks (see the disagreements below).

**6. Medium. A refused request is never counted as an end, and each refusal rewrites the selection.**
- Where: `selection.ts:871` (`onRequest` returns before `countEnd`), `selection.ts:934-939`, `Draft.set` at `selection.ts:526-530` (compares objects by reference).
- Failure: a supervisor whose checks disagree with S2 (`already_current`, `state_incompatible`, as in finding 1) asks and exits again and again. It is restarted every 2 s, never demoted, and the selection is written each time (scenario 4: `writeSelection` true and `ends` null on every round).
- Smallest fix: call `countEnd` on the refused path too, and compare `last` and `counts` by value before setting the write flag.

**7. Medium. The trial limits are frozen: 100 s to be healthy (`selection.ts:83`), 120 s for a verdict (`selection.ts:84`) and 60 s for a hang (`config.ts:49`).**
- Design section 12 marks them unverified on the Pi.
- If real trials need more time (cold Chromium after the browser restart, a slow card, a large media cache), every trial fails while the restored release passes. Every release is then marked bad on every device, and only a reflash fixes it.
- Fix: measure them on the Pi before the first field image, or let the root-signed key set carry a bounded trial limit. The release on trial still would not set its own.

**8. Medium. A systemd stop can mark a good trial bad.**
- Where: `launcher.ts:534,619` and `tinnox-supervisor.service:41` (`KillMode=control-group` today).
- Failure: the child's exit is handled in a tick before the launcher's own SIGTERM arrives. That reads as a trial that exited, it is rolled back, and the release is marked bad once the restored release passes. The test at `launcher.test.ts:300` covers only the same-tick case.
- Fix: `KillMode=mixed`, held by piece 12's image build check. Alternatively, in the launcher, wait about 1-2 s after a trial child's end so a stop signal can land first.

**9. Low. Fixed 2 s restart gap, no backoff** (`config.ts:52`, `launcher.ts:488`). A factory or repair crash loop re-hashes up to 64 MiB on the factory tree every 2 s, for good. Use an exponential backoff up to about 60 s.

**10. Low. `stopChild` waits for the child's exit forever** (`launcher.ts:560`). A child stuck in uninterruptible sleep blocks the queue, including the stop signal. Time out after SIGKILL plus a grace and `fail`.

**11. Observation. Nothing pins the frozen files** (`release.ts`, `keyset.ts`, `tree-check.ts`, `selection*.ts`, `notes.ts`). A later PR changes the supervisor's copy while field launchers keep the old one: strict selection readers diverge, and so would a "fix" to S2. Add a fingerprint test that requires a `LAUNCHER_PROTOCOL` decision, like the state-level test.

**12. Observation. The image's Node is 20.19.2 (README:738), not 22.18.**
- If piece 4 writes `requires.node` ≥ 22, every release fails with `requires_unmet`, which counts as `damaged`, and gets trashed.
- The launcher runs as TypeScript source only on Node 23 in the tests. Piece 12 must bundle it and run it on Node 20.

**13. Observation. The child's `cwd` is the release directory** (`child.ts:97`). Any file written there (core dump, Node report) makes the tree `unlisted`, so the release is trashed. Use the player directory as `cwd`.

**14. Observation. `config.ts:190` refuses to start, for good, when the unit sets `TINNOX_SUPERVISOR_DATA_DIR` or `TINNOX_SUPERVISOR_BUNDLE_DIR`.** Today's unit sets both (`tinnox-supervisor.service:28-29`). Prefer ignoring them and logging. Piece 12 must drop them either way.

**15. Observation. Frozen size caps:** 200 files, 64 MiB, 16 keys and the `FILE_SEGMENT` rule. Confirm the margin against today's device bundle. The 16-key cap eventually forces old key records to be dropped, and a dropped record reads as `signature`, which trashes the release (finding 4).

**16. Tests that miss what they claim.**
- The revoked-key process test (`launcher.process.test.ts:373`) covers start only, not the request path of finding 1.
- No test demotes into the factory with an unreadable level.
- The stop-race test covers the same tick only.
- The decision property tests assume perfect writes.

### Builders' decisions I disagree with
- **Piece 2 #16** (lost selection with marks: level unknown, so the factory starts normally): keep the level in the marks as a running maximum. It is cheap, and it is now or never.
- **Piece 2 #9 and piece 3 #4** (factory ends not counted, 2 s gap): acceptable only with a backoff.
- **Piece 3 #8** (an unexpected I/O error means exit 1): see finding 3.
- **Piece 3 #1, with piece 1 #12** (a broken data key set falls back to the image set): fine only if check failures caused by trust no longer trash releases (finding 4).
- **The demotion and level rules as built:** they follow the design literally, but the design does not cover a factory left with no repair target (findings 2 and 5). The design needs an amendment as well as the code.

I agree with the rest, notably piece 1 #3, #7 and #11, piece 2 #5 and #8, and piece 3 #3 and its `KillMode=mixed` recommendation, which piece 12 should make mandatory.
