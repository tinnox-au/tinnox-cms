## Review of 538bb9b (pieces 9 and 10) and 45dd97c (fix round for piece 8)

**What I ran.** I ran the unit tests for state-level, update-status, local-transport, build-checks, update-route and trial: 6 files, 183 tests pass. I also ran a short zod check (described in finding 2). To resolve imports, that check sat in `packages/player-state/` for one command as a hidden file, `.r9-refine.mjs`, and I deleted it straight away. Nothing else in the worktree was touched.

### Findings, most severe first

**1. High: a release bug in the token path is confirmed as a "revoked device" and strands the device.**
- **Where:** `apps/player-supervisor/src/update/trial.ts:153` (`if (facts.refused) return 'healthy'`), with `:424` (`#apiAnswered`) and the confirmed path that removes the copy (`main.ts`, `startDownloads`).
- **Failure:** the page and the supervisor both read the device token from the new release's store. A bug there gives two 401s:
  - the supervisor's pointer request gets 401, so `refused` is set;
  - the page gets 401, calls `markRevoked` and reports `revoked`, which counts as healthy;
  - `#sawRevoked` then satisfies rule 3, and the trial is **confirmed**;
  - the copy is removed. The token is nulled for good, so every device that trialled that night needs re-pairing at the screen.
- This is review-8 finding 1 again, from a shared cause instead of a page-only bug.
- **Smallest fix:** on a paired row, a `revoked` report never confirms. Settle `inconclusive` (or end at the deadline as inconclusive).
  - Since this round, `markRevoked` keeps the copy, so the restored release puts the registration back.
  - A real revocation loses nothing: the old release meets the 401 at its next sync, as design 7.1 already says. The cost is one deferral on a device that is really revoked.

**2. Medium: the fingerprint passes on a real change to any refinement.**
- **Where:** `apps/player-supervisor/src/update/state-level.test.ts:140`. `z.toJSONSchema(..., {unrepresentable:'any'})` drops `.refine`, `.superRefine` and `.transform`. I checked this: a schema with and without a `.refine`, at object or field level, gives identical JSON Schema.
- **Failure:** the stored `activeVersion` and `stagingVersion` hold `ManifestSchema`, whose checks are all `superRefine` (`packages/contracts/src/manifest.ts:105,160,191,211,281,360`; `ids.ts:59,71`). Suppose a release loosens one, so it stores manifests the previous release refuses. The test stays green at level 1, and after a rollback the old release reads those records as absent.
- **Smallest fix:** pin probe results per stored schema, as `windowFormat` already does: `safeParse(...).success` over the contract fixtures, one per manifest version, plus near-miss records. Or pin a hash of the source of the modules that define stored schemas. The source hash is noisier but complete.

**3. Low: stored names and formats the fingerprint does not cover.**
- **Where:** `state-level.test.ts:146-150` and `:216-225`.
- **Not pinned:**
  - the `state.json.before-trial` name (`schedule.ts:472`): written by one release's step S1, read by the restored release and the next one;
  - the place of `/data/update/keyset.json`;
  - the release directory names `<sequence>-<hash12>`, `.staging-` and `.trash-`;
  - `request.json` and `verdict.json` (`notes.ts:76,82`), read by the launcher, which never updates;
  - the `.synced` content.
- The state file is pinned only as `encodeStateFile({})`, so a change to how a non-empty record is framed or escaped is not seen.
- **Fix:** add these to the descriptions, and encode a fixed non-empty record set.

**4. Low: a page can take on another release's sequence after a switch.**
- **Where:** `apps/player-web/src/platform/device-platform.ts:118-125` retries a failed read. `apps/player-supervisor/src/server.ts:233-240` gates only `/local/`, so `/release-info.json` is served by whichever supervisor holds the port, even during its start gate.
- **Failure:** take a page whose first reads failed (no answer or a 5xx) around a switch. Its next read comes from the new supervisor, and its reports then count for the new release's trial. That matters if the browser restart then never happens, which is the "restart failed" row of 7.4.
- `no-store` and the absence of a service worker in the device build rule out a stale cached copy. The new page cannot send the old sequence.
- **Smallest fix:** have `scripts/player-release/build.ts` also write the sequence into `index.html` as a meta tag. The page reads it from its own loaded document, with no network read. That also removes finding 5.

**5. Low: a passing 404 on `release-info.json` can make a healthy page retire itself.**
- **Where:**
  - `apps/player-supervisor/src/bundle.ts` (`openBundleFile`) turns every error, EMFILE and EIO included, into a 404;
  - `device-platform.ts:110` then keeps "no sequence" for the page's life;
  - under the launcher every report then gets 409, and `:232` retires the page.
- **Failure:** in a trial this fails rule 2 (no reports), so the release is marked bad if the restored release passes. Outside a trial it costs one watchdog browser restart.
- **Smallest fix:** keep only a number in `known`. Read again after a null; a report without a sequence still goes out meanwhile.

**6. Low: when the selection cannot be read, the result letter drops out of the version string.**
- **Where:** `apps/player-supervisor/src/update-status.ts:111` and `updater.ts:249` (`selectionOrNull`).
- **Failure:** an unreadable selection answers 200 with `last: null`. The page then writes `r13` with no letter. Its "keep the string on failure" logic only covers a status read that fails outright.
- **Fix:** answer 503 when the selection read fails, or have the supervisor keep its last good `last`.

**7. Low (unverified pending runtime): repair mode judges the level from the selection only.**
- **Where:** `apps/player-supervisor/src/update/download.ts:212-213` and `:231-234`.
- **Failure:** with a selection the launcher could not rewrite, the level is null. A confirmed release that cannot read the marks' level is then asked for, the launcher refuses it, and the next repair start picks the same first candidate.
- I did not check whether the launcher always rewrites the selection before starting the child.
- **Fix:** use `higherLevel(selection.level, marks.level)`.

**8. Low: repair mode moves on only after `refused` or `rejected`.**
- **Where:** `apps/player-supervisor/src/updater.ts:648-655`.
- A 404 on `release.json` is `failed`, which the downloader retries for ever (`download.ts:340`). So does a file whose hash keeps failing.
- **Failure:** a repair target the host no longer serves keeps the holding page up for ever. The confirmed fallbacks are never tried.
- `no_release_left` (`:686`) also holds until power-off, with no later retry.
- **Fix:** in repair mode, treat a `not_found` manifest, or hash failures past `HASH_FAILURES_BEFORE_LONG_WAIT`, as a reason to try the next candidate. Retry the candidate list after a long backoff.

**9. Low: one 401 stops the judge's pointer requests on a paired row.**
- **Where:** `trial.ts:245` (`isFinal`).
- **Failure:** a single transient 401 makes the trial `inconclusive`, even if a pointer would arrive 10 s later.
- **Fix:** treat a 401 as final only when the row is `revoked` (or after finding 1, never on a paired row).

**10. Observation: the process tests do not use the real page.**
- The `FakePage` in `trial.process.test.ts` (around lines 300-370) does not model the real page's retirement on 409 or its read-once of the release sequence.
- So these are unverified pending runtime:
  - the real page against the real supervisor (409 and retirement, the sequence read, the version string);
  - `written()` as used in `main.ts`.

**11. Observation: two small inaccuracies in the version string work.**
- During a second trial of a release that failed before, the string reads `r14 f14` until the verdict.
- The piece 9 report says "9 digits each fit". In fact 9 and 9 gives 41 characters; 9 and 8 fit. The test holds the 40-character bound, so nothing overflows.

**12. Observation: `#nothingDue` is not cleared when the session changes.**
- **Where:** `apps/player-web/src/app.ts:721`. It is not cleared on a revoke, a reset or a new pairing.
- The judge's unchanged-active-record check limits the effect to the `paired_playing` row.

### Review-8 items: all closed
- **1 and 4 (the copy):** closed. `DROP_PREVIOUS_AND_COPY` is used only by `replaceRegistration` and `reset`.
  - `reset` is only a user gesture, and it releases the credential on the server (`app.ts:791`), so not undoing it is right.
  - `replaceRegistration` is only called by pairing (`app.ts:528`).
- **2 (404 counted as an API answer):** closed, but see findings 1 and 9.
- **3 (file-host outage):** closed.
- **5 (failure after the listen):** closed. The rule-1 exit leaves no open handles.
- **7 (repair dead end):** closed for `refused` and `rejected`; see findings 7 and 8.
- **8 (unwritten verdict):** closed.
- **9 (rule 2 latch):** closed.
- **12 (watchdog grace):** closed.
- **6 (03:30 restart):** the schedule now holds for `nightly_restart`.

The fixes broke nothing I could find in the copy rules, the start-failure exit, the written verdict or the grace.

### Decisions I disagree with
- **Design 7.1's "`revoked` is healthy after a supervisor 401":** see finding 1. With the copy now kept on a revoke, `inconclusive` costs nothing.
- **403 counted as `missing`:** a bucket-policy or CDN outage answers 403 for every object, and that marks every release trialling that night bad for good. I would count 403 as `status`, or require the same definite answer twice.
- **Pins keyed only by `STATE_WRITES`:** the first release of a two-step format change (reads widened, writes unchanged) must edit the pins without changing the level. A real write change made the same way looks identical. Key the pins by (writes, reads), or keep them per level, so that editing an existing level's pin stands out in review.

I agree with the rest:
- retiring for good on a 409: the watchdog restarts the browser after its grace even with no report (`watchdog.ts:155-160`), and there is no storm;
- the letter map, with `stopped` and `inconclusive` as `i`;
- `PLAYER_RELEASE` in the string rather than the manifest version;
- `update-last.json` outside the level;
- exiting on a start failure, the `repairMode` decide option, and the residuals listed in fix-8-report.md.

I found no browser-build change: `update-route.ts` is device-only, and the browser platform ignores `nothingDue`. The status route answers only codes, numbers and a time zone name.