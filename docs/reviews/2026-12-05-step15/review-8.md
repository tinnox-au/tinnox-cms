## Review of piece 8 (HEAD e78784c): findings, most severe first

Line numbers are HEAD's. Other agents have since changed `trial.ts`, `main.ts` and `updater.ts` in the working tree; I reviewed the commit, not their edits. `npx vitest run --project unit apps/player-supervisor/src/update/trial* apps/player-supervisor/src/updater.test.ts`: 3 files, 120 tests pass, 25 s.

**1. High: a page bug that triggers a revoke strands a paired device.**
- **Where:** `apps/player-supervisor/src/state-file.ts:453`, reached through `file-state-store.ts:386` (`markRevoked`).
- **Failure:** the trial's page calls `markRevoked` on any API 401, including one its own broken auth header causes (`apps/player-web/src/app.ts:754`). That write nulls the token and now also deletes `state.json.before-trial`. The trial then fails with `revoked`, because the API answered 404, not 401. The restored release finds no copy, so nothing is put back. Its row is `revoked`, it confirms, and 13 is marked bad. The device stays revoked even though the server never revoked it, so it needs re-pairing at the screen.
- **Why it is wrong:** design 7.1 puts the registration back exactly for this case ("A token the server did revoke is refused anyway"). Through the store's own API, a registration can only be lost or changed by a write that drops the previous generation. So the put-back now only covers a raw rewrite of `state.json`, not a page bug.
- **Smallest fix:** remove the copy only in `replaceRegistration` (a pairing the server issued). Keep it on `markRevoked`, and on `restoreRegistration` (see 4). For `reset` (a person at the screen), either keep the removal and record it as a residual, or drop it too.

**2. High: a broken pointer request is counted as an API answer.**
- **Where:** `apps/player-supervisor/src/update/trial.ts:235` (any kind but `failed` counts), with `pointer.ts:177`.
- **Failure:** a release whose pointer path is wrong (404), or whose auth header is broken (401) while its page plays normally, meets rule 3. It is confirmed and can never learn of another release.
- **The builder's reason does not hold:** every `rules: all` trial exists because the old supervisor got a 200 pointer naming this release. The downloader stages only from `kind: 'pointer'` (`download.ts:689`). So the route exists, and a 404 inside a trial is evidence of breakage, not of U10 being unbuilt.
- **Smallest fix:**
  - count only `kind: 'pointer'`;
  - count `refused` only when the row is `revoked` or a `revoked` report has been seen;
  - a 404 alone is `inconclusive`;
  - the fake host in `trial.process.test.ts` must then serve a pointer.

**3. High: a file-host outage marks a good release bad for good.**
- **Where:** `trial.ts:436`, with `trial.ts:498-501` and `:505`.
- **Failure:** any answer short of `verified` (a 5xx, a 429, a stall, a DNS or CDN blip lasting the 100 s) while the API answers gives `failed file_host`. The restored release is judged without network, confirms, and the release is marked bad (U8). One CDN outage at 02:00 does this to every device trialling that night.
- **Smallest fix:** `failed file_host` only on `differs` or a definite 4xx (404, 403, 410). `unreachable`, 5xx and 429 give `inconclusive`. That is a deferral; the old release keeps running, so nothing is stranded.

**4. Medium: the put-back can lose the copy before it writes the registration.**
- **Where:** `file-state-store.ts:360`, which passes `DROP_PREVIOUS`, so `state-file.ts:453` removes the copy before the rename at `:465`.
- **Failure:** a power cut, or a rename error, after the remove-previous step leaves the trial's state (no registration) with no copy. The next start puts nothing back, and the paired device ends unpaired. The comment at `trial.ts:557` ("A put-back that cannot be written keeps the copy") is false for any failure after that step.
- **Smallest fix:** `restoreRegistration` must not remove the copy (a write option, or fix 1). `settleStateCopy` already removes it after the commit.

**5. Medium: a failure in the judge's start leaves a supervisor with no watchdog and a closed gate.**
- **Where:** `main.ts:264-291`.
- **Failure:** if `judge.start()` rejects (`#alone` reloads after a failed put-back write, and that read can throw EIO), `main()` rejects with the server still listening and `starting` still true. `main().catch` only sets the exit code, so the open server keeps the process alive. For a `restored` judge, which is the release the device falls back to, health keeps answering, so the launcher never restarts it. Every other `/local/` route answers 503 and no watchdog runs: a dead screen until power-off.
- **Smallest fix:** wrap the update block as the store and media opens are wrapped (close `running` and `state`, then rethrow), so the launcher sees an end. Or, for `restored`, log the error and go on with no judge and the gate open.

**6. Medium: the nightly 03:30 browser restart falls inside the update window.**
- **Where:** `trial.ts:420`, with `schedule.ts:152` (02:00 to 05:00 by default).
- **Failure:** `tinnox-browser-nightly.timer` restarts Chromium at 03:30 (`infra/player-image/README.md:788`). A trial that starts between about 03:28:30 and 03:30 sees `booting`, which resets the run of healthy reports. It can miss four in a row before the deadline: `failed reports`, then bad once the restored release confirms.
- **Smallest fix:** the schedule holds a switch from about 03:25 to 03:35 (or any time the trial window would cover 03:30). Design section 8 still calls this unverified.

**7. Medium: repair mode can dead-end.**
- **Where:** `updater.ts:462`.
- **Failure:** the offer uses `keysetVersion: 1`, so a newer key set is never fetched. Repair mode follows damage on `/data`. If `keyset.json` was lost too and the target is signed by a newer key, the download is rejected and retried forever with the holding page up. A `refused` outcome likewise leaves `run()` waiting forever. No other confirmed release is tried, although design 13 allows one. Repair mode is not process-tested.
- **Smallest fix:** carry the highest key set version seen (in the marks or the selection) and offer that, or probe versions upward. On `refused`, try the next confirmed release from the marks.

**8. Low: a verdict that was never written is treated as written.**
- **Where:** `trial.ts:446` sets `#verdict` before the write; `main.ts:383` and `:414` use it.
- **Failure:** a `confirmed` verdict whose four write attempts all failed still removes the copy and starts the downloader and schedule. The launcher meanwhile rolls back on `no_verdict`. Downloads also start in a trial that has just failed or been inconclusive, and the launcher is about to kill it.
- **Smallest fix:** track that the write succeeded; in a trial, start downloads only on a written `confirmed`.

**9. Low: once four healthy reports are seen, later reports no longer matter.**
- **Where:** `trial.ts:421`.
- **Failure:** `#reportsHold` latches. A page that was healthy for 30 s and then breaks (`booting`, `faulted`, silent) is still confirmed when rule 3 arrives later in the window.
- **Smallest fix:** clear it on an unhealthy report, or confirm only when the run is at least 4 at the moment rule 3 is met.

**10. Low (unverified pending runtime): on a device the start gate lasts milliseconds.**
- **Where:** `main.ts:313`, with the device's command `["/usr/bin/touch","/run/tinnox-watchdog/restart-browser"]`.
- **What happens:** the command returns at once and the path unit restarts the browser later. The gate opens before the browser restarts, so S3's "loaded after the restart" rests only on the sequence check. A restart that systemd never carries out cannot be seen as `browser_restart`.
- **The process test does not show it:** its `sleep 0.4` makes a 503 window the device will not have. In the one case where the old page has the same sequence (a release restored after a trial that exited before its own restart), that old page's reports are counted.

**11. Observation: the process tests do not cover the real page.**
- Test 4 ("revoked without a 401") does not do what the real page does: call `markRevoked`, which nulls the token and, here, deletes the copy. It never checks the registration afterwards, so finding 1 is untested.
- Test 6 loses the registration with a raw `mv` over `state.json`. The store's own API cannot do that while keeping the copy, so the put-back is shown only for a store bug, never for a page bug.
- Test 1 passes on a 404, which is finding 2.

**12. Observation: a longer trial lets the watchdog act inside it.**
- Key sets may lengthen the healthy window to 500 s (design 13), but `START_GRACE_MS` stays 120 s.
- Inside such a trial the watchdog's ladder can restart the browser, and with three restarts the device. Design 7.4's table assumes 100 s.

## Decisions I disagree with
- **404 counts as an API answer (`trial.ts:235`):** no; see 2. 401 should count only alongside revoked reports.
- **Review item 3 (dropping the previous generation also removes the copy):** no, for `markRevoked` and `restoreRegistration`; see 1 and 4. Keep it for `replaceRegistration`.
- **Any unverified file-host answer is `failed`:** no; only definite answers should fail (see 3).
- **Repair offers `keysetVersion: 1`:** no; see 7.
- **Downloads start after a trial verdict of any result:** start them only after a written `confirmed`.
- Agreed with the rest:
  - no baseline means every record must read, with the row paired-silent;
  - the restored release's baseline comes from the copy;
  - the revoked row decision;
  - `revoked` before any pointer answer is not healthy;
  - a restored release that fails rule 1 keeps running;
  - a copy with no registration puts nothing back;
  - a confirmed leftover is found through `selection.last`;
  - the fixed repair baseline;
  - `ALIVE_SEQUENCE_MAX` copied from `MAX_SEQUENCE`;
  - the `update_off` change to `main.test.ts`.

Without a launcher (no `TINNOX_UPDATE_*` and no sequence), I found no change today's devices would notice beyond the one `update_off` journal line.