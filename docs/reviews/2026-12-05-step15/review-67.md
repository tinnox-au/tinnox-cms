Review of commit fa48c1e (pieces 6 and 7). I only read code; nothing was edited. `npx vitest run --project unit` on download, pointer, schedule and release-config tests: 182 passed. One scratch file is in /private/tmp/claude-501/s/381143882734/scratchpad/review-67/ (eslint.js, the config at the commit).

## Findings, most severe first

**High: a release whose file host is wrong passes its trial and then can never update again** (unverified pending piece 8)
- **Where:**
  - `scripts/player-release/build.ts:139-148` and `apps/player-supervisor/src/update/release-config.ts:36-38` accept any https base, and also http on loopback, for any build.
  - The base is now fixed per release, inside the signed tree.
  - The trial's rule 3 (design 7.1, line 232) only checks that the API answered.
- **Failure:** a build with a typo, the other environment's host, or `http://127.0.0.1` in `--file-host` gets confirmed. That supervisor then fails every later download.
- **The API cannot route around it:** `download.ts:464` fetches `release.json` from the host before the decide step or the stage looks at `releases/`, so even a pointer back to the previous release, still on disk, fails.
- **Result:** a confirmed device is stuck until someone visits. This is the "never fixed without a visit" class.
- **Smallest fix:** add to rule 3 (piece 8) one verified 200 from the release's own file host, for example the running release's `release.json`, byte-equal to the one on disk, or `keyset-<held>`. Also:
  - make the builder refuse a loopback or http file host unless `--origin` is loopback too;
  - optionally, in `attempt()`, use the on-disk `release.json` when the target already sits under its final name and passes the check.

**Medium: a trial can run into the 03:30 nightly browser restart** (unverified pending runtime)
- **Where:** `schedule.ts:340-361` has no exclusion. `tinnox-browser-nightly.timer` (OnCalendar 03:30) and `usr/libexec/tinnox/browser-nightly-restart` restart Chromium with no knowledge of a trial (`infra/player-image/README.md:788`). That is inside the default 02:00–05:00 window.
- **When it happens:** switches happen at any 15-minute check, at `replan`, or after a late first pointer answer, not only at the opening. So a trial can start just before 03:30.
- **Two ways it can fail a good release:**
  - The supervisor's own S3 restart races `systemctl restart`, giving "the browser restart fails" and a failed verdict.
  - Or the extra black period leaves fewer than four reports in a row before 100 s.
- **Cost:** under U8, one clear failure marks a good release bad on that device for good.
- **Smallest fix:** hold the switch (a new hold reason) when the local time is within the trial limit before 03:30. With key set limits up to 5× (design 13), that is about 03:19–03:31. Or have the nightly script skip while `/data/update/request.json` exists or a trial is recorded.

**Low: no overall deadline on a request**
- **Where:**
  - `http.ts:157-163,222` re-arms the 60 s stall timer on every chunk;
  - `schedule.ts:655-662` awaits `check()` with `#running` set;
  - `download.ts:697` treats the same pointer as a no-op.
- **Failure:** an API answer that sends a byte every 59 s holds the 16 KiB pointer read for about 11 days. For that time there is no further check, no switch and no rule-3 answer, and `replan` returns early. A file host trickling the same way freezes the download job until a restart.
- **Fix:** give `httpGet` a total deadline: about 60 s for the pointer and key set, and `bytes / 16 KiB/s + 60 s` for a file.

**Low: a pointer that alternates targets re-downloads a whole release each time, with no backoff**
- **Where:** `download.ts:694-711` starts a new job with `failures = 0`, and `removeSuperseded` (`stage.ts:252-268`) plus `prepareDownload` delete the other staged release and its download.
- **Failure:** an API that flips A/B every hour (a misconfigured channel, two API instances) causes up to 64 MiB an hour on a metered line, plus card wear.
- **Fix:** keep a backoff per manifest hash across jobs, or keep the previously staged release while it fits the budget.

**Low: a 404 from the pointer route leaves an earlier staged release waiting, and still supplies the trusted time**
- **Where:** `download.ts:689` offers only on `kind: 'pointer'`; `pointer.ts:177-179`.
- **Failure:** once the API stops offering updates (404), the device still switches to what an earlier pointer named.
- **Fix:** on `not_offered`, clear the waiting release (offer a null target). Keep the 401 behaviour, which the design's revoked rule needs.

**Low: the before-trial copy is not covered by the store's rule for dropped tokens**
- **Where:** `schedule.ts:470-485`. `state-file.ts:438` (`dropPrevious`, used on revoke or replace) removes `state.json.previous` but not `state.json.before-trial`.
- **Failure:** a local reset or revoke during the trial, followed by a failed trial, gets the old registration and token put back by the restored supervisor.
- **Already planned:** piece 8's brief removes the copy on confirmation.
- **Fix:** the `dropPrevious` path also removes `state.json.before-trial`.

**Low: S1 reads the baseline before it makes the link**
- **Where:** `schedule.ts:497-501`.
- **Failure:** a store write in between (a pairing completing, a registration replaced) makes `request.json`'s baseline and the copy disagree. The trial is then judged against a registration the copy does not hold.
- **Fix:** stop the store's writes (close or freeze) before both reads, or read the baseline from the copy's bytes.

**Low: device setup accepts a zone the updater refuses**
- **Where:** `infra/player-image/.../device-setup:102` accepts `TINNOX_TIMEZONE=UTC`; `schedule.ts:126` treats it as not set.
- **Failure:** an installer who names UTC gets a device that never updates. Only `update_switch_held zone_not_set` says so.
- **Fix:** setup refuses UTC aliases with a message, or the two are reconciled (see the decisions below).

**Low: lint lets any supervisor file call `httpGet`, and two lint messages are now wrong**
- **Where:** `eslint.config.js:2193`, `:2205`, `:2212`.
- `httpGet` takes any URL and any headers, and nothing restricts who imports `update/http.ts`.
- The messages "It opens no connection" and "calls out to nothing" are no longer true.
- **Fix:** allow importing `./http.ts` only from `pointer.ts` and `download.ts`, and reword the two messages.

**Observations**
- **Hash-failure count:** a host that cuts off each first fetch and corrupts the resumed part is never counted (`download.ts:584`, `resumed`). The backoff still caps at 6 h, so the only effect is earlier retries.
- **Monotonic clock:** `performance.now` does not advance while the system is suspended. Freshness (15 min) bounds this; a Pi does not suspend.
- **Space:**
  - Update files come out of the media reserve, which is still 1 GiB (`config.ts:37`, `README.md:599`), not raised by 256 MiB as design section 2 says.
  - Piece 8's `keepFreeBytes` must stay at least journald's 256 MiB keep-free plus the state's room.
  - `checkSpace` is a snapshot, so a media download running at the same time can push free space below it by up to one release.
- **Window file:** nothing writes `window.json`. Step 14's key list (`device-setup:69`) has no window key, so every device uses 02:00–05:00.
- **Tests:** none that I read passes without testing its claim. Not covered: a file host that the release cannot reach after confirmation (High), a trickling body, a store write during S1, and a switch near 03:30.

## Decisions I disagree with, or agree with only in part

- **Piece 7, decision 1 ("UTC counts as not set"): right as a guard, but it does not give the design's rule.**
  - The image ships `Australia/Sydney` (`tinnox-common.yaml:41`), and setup without a file keeps it. "No zone configured" is therefore never what the device sees: a Perth device with no setup file switches at 23:00–02:00 local time, Sydney's 02:00–05:00 (Sydney daylight time).
  - And an explicit UTC is refused.
  - **Suggestion:** take the zone from an explicit setting the installer writes (setup writes it under `/data/update`, or a `zone` field in `window.json`), so "not set" means nobody named one. Otherwise keep Intl and have setup refuse UTC.
- **Piece 7, decision 8 (no guard while the supervisor is itself on trial):**
  - Key set limits may lengthen a trial up to 5× (design 13), so the first check at 120 s can fall inside a trial.
  - Spacing covers this only when `attempt.json` exists.
  - **Suggestion:** piece 8 starts the schedule only after its verdict is written.
- **Piece 6, decision 2 (the file host base as a build constant):** I agree with the mechanism. It needs the High fix, because no step checks the base before devices rely on it.
- **Agreed as built:**
  - Piece 6: decisions 1, 3–10. Retrying a bad signature every 6 h at most is harmless.
  - Piece 7: decisions 2–7. Decision 6 has the S1 Low findings above. Decision 9 (repair mode) is piece 8's.

## Unverified pending runtime
- Node 22.18 `fetch` with `redirect: 'manual'`, with `Range`, and with a body cut off: run only on Node 23.10.
- A real CDN's `Range`, `Age` and `Cache-Control` behaviour.
- The 03:30 collision.
- What Intl reports on the Pi with no `/etc/localtime`.