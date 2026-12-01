# Fix list for the Poteto pyramid assessment

For the development agent (Claude Code). Self-contained: you do not need the review reports to act on these items, but the assessments are in this folder if you want the evidence.

Checked against `origin/main` at `27bb2a6a8f706dfb4cb69d8ccc19a6dd73f51f45` on 1 December 2026, Australia/Melbourne (UTC+11). Every `file:line` below was read at that commit. If a line has moved, search for the quoted text rather than inventing a new number.

Do not start these changes until Michael says to. Prefer small, reviewable commits. Do not edit a historical migration. Do not grow the mutation, shortcut or controls registers except where a fix has to update a residual it closes (RES-41) or a review date it staggers.

## Code fixes

### PRA-01 — Bulk tag retry can erase another person's tags

- **Severity:** Medium
- **Where:** `apps/portal/src/features/shared/TagsDialog.tsx:241`, `apps/api/src/tags.ts:49`, `apps/portal/src/lib/writeFailure.ts:180`

**Problem.** After a bulk tag save loses its reply, "Try again" resends the complete tag set captured on the first attempt. `retry` at `TagsDialog.tsx:241-246` submits `failed.outcome.failed.map((failure) => failure.item)`, which is the original `Job` (`tagIds` computed from the items as the dialog opened, `TagsDialog.tsx:225-228` and `:157`). `replaceTags` in `tags.ts:49-53` then `DELETE`s every join row whose `tag_id` is not in that payload and inserts the rest. If a colleague added a tag after the first attempt, retry removes it. The notice is also wrong: `bulkWords` at `writeFailure.ts:180-184` says "Trying again is safe: it sets the same value, so nothing changes twice," and `failureNote` at `TagsDialog.tsx:112` can say "Nothing was changed." at the same time as the unconfirmed notice says the server may or may not have changed it. The replacement behaviour predates this round; the "safe to retry" assurance is new.

**Suggested fix.** On retry, apply the operator's intended additions and removals to the tags that are current now: re-read each failed item and apply `draft.changes` to its live `tagIds`, or send add/remove deltas instead of a full replacement. Do not resend the snapshot from the first attempt. Change the unconfirmed bulk notice so it does not say retrying is safe or that nothing was changed.

**Acceptance test.** Open the tags dialog on an item whose tags are `[one, two]`, add nothing else (or add `two` already present, then a change that produces `[one, two]`), and lose the save's reply. Meanwhile another session adds `three`. Retry must leave `[one, two, three]` (plus any tag the operator actually added or minus any they removed), not write `[one, two]`. The notice after an unconfirmed bulk save must not say that retrying is safe, and must not say "Nothing was changed." A component or integration test should fail if retry again sends the original complete set.

### PRA-02 — Pairing token lost after an unconfirmed collection commit

- **Severity:** Medium
- **Where:** `apps/api/src/routes/player.ts:367-369`
- **Note:** This predates the pyramid round. #40 kept the response and #46 added the integration case. Fix the behaviour or the advice; do not only reword the residual.

**Problem.** `GET /player/pairing/:id`, once the code is claimed, creates the registration and returns the only cleartext device token in that response. The comment at `player.ts:367-369` says a failure leaves the pairing claimed so the player's next poll can still collect. That is true when the transaction rolls back. It is false when `COMMIT` was sent and the answer never came back: the handler answers 500 `internal_error` with "Try again" (`apps/api/src/errors.ts:194-206`; GET is not treated as `commit_outcome_unknown`). If that commit landed, the registration and its `pairing.complete` audit row exist, and nobody holds the token. The next poll sees `completed` and returns `{ status: 'consumed' }` (`player.ts:352-353`). The player retries errors, then treats anything other than `pending` or `claimed` as pairing lost (`apps/player-web/src/app.ts:351-359`). The portal can show a paired screen whose player cannot authenticate until someone pairs again. The integration table already records the lost-commit path (`apps/api/test/commit-outcome.integration.test.ts:1002-1023`).

**Suggested fix.** Pick one recovery and make the comment, the status code and the client agree with it. Either let a later poll with the same polling token recover a registration that has never connected (and return the token only in that controlled recovery, or a one-time reissue), or stop telling the client to retry and show the operator that the screen is paired but the player never received the token, so they can revoke and pair again.

**Acceptance test.** Arrange a claimed pairing, land `COMMIT` on collection, and drop the HTTP answer. The player or the operator must have a documented, tested recovery: either a later poll with the same polling token completes pairing, or the UI tells them to revoke and pair again and does not say "Try again" in a way that ends at `consumed`. The comment at `player.ts:367-369` must match the behaviour. Extend the existing commit-outcome case so a lost collection answer is not only logged as `FAILED`.

### PRA-03 — Sign-out double lock timeout leaves the session live (RES-41)

- **Severity:** Medium
- **Where:** `apps/api/src/routes/auth.ts:500-515`
- **Residual:** RES-41 in `docs/security/controls.json` (entry at `:1556-1576`, guard test title at `:1574`)

**Problem.** The logout handler clears the browser cookie before the revocation transaction (`auth.ts:514-515`: "The browser forgets the session whatever happens next."). If the audited revoke and the fallback both time out, the `failed` case at `:500-505` returns `lockTimeoutAsUnavailable`, which is 503 `service_unavailable` with `Retry-After: 2` (`apps/api/src/auth/permissions.ts:497-505`). The session is still live and there is no audit row. The browser that just signed out retries into a 401. A copy of the cookie still works. This is pinned by `apps/api/test/commit-outcome.integration.test.ts:1552-1584`.

**Suggested fix.** Do not advertise a retry after the cookie has already been cleared. Clear the cookie only once the session is ended, or answer a code that does not invite a retry *and* leave the operator a way to finish revocation (removing `Retry-After` alone leaves the session live). Prefer: keep a usable credential until the server confirms the session ended; only then clear the cookie.

**Acceptance test.** Update the RES-41 test so the pinned bad combination is gone: after both revocation attempts time out, either the cookie is still present and a retry can finish the sign-out, or the response has no `Retry-After` and does not tell the client to try again, and the operator is not told that sign-out succeeded. A still-live session must not be paired with a cleared cookie and a retry header. Close or rewrite the RES-41 residual to match the new behaviour.

### PRA-04 — Upload 503 is treated as an unknown outcome

- **Severity:** Low
- **Where:** `apps/portal/src/api/upload.ts:94`

**Problem.** After a non-success status, `upload.ts:94-96` treats every remaining case, including an API 503, as `kind: 'unknown'` ("No status (0), a 5xx, or anything else a proxy may answer: the file may be stored."). The ordinary write path classifies API `service_unavailable` as a stated, definite outcome (`apps/portal/src/lib/writeFailure.ts:38-42`; a lock timeout is a rolled-back refusal). The media route rolls back and discards the file on that path. The upload UI therefore asks the operator to check the library for a failure that did not store the file.

**Suggested fix.** When the 503 is a parsed API `service_unavailable` (or another code already in `STATED_OUTCOMES`), report the upload as refused, not unknown. Keep genuine unknowns: status 0, a body that is not an API error, or a proxy's 5xx page.

**Acceptance test.** Give the upload handler the same API 503 `service_unavailable` body the write path already treats as a refusal. The outcome must be `refused` (or the equivalent "not uploaded, safe to try again"), not `unknown`, and the operator must not be told to check the library. A non-API 503 or a lost connection (status 0) must stay unknown. A unit test on `upload.ts` should fail if `service_unavailable` is classified as unknown again.

### PRA-05 — Lint message says `base` instead of `editedFrom`

- **Severity:** Low
- **Where:** `scripts/eslint-rules/no-write-outside-draft-save.ts:74`
- **Recipe to match:** `scripts/lib/draft-save-map.ts:30-33`

**Problem.** The `writeOutside` diagnostic at line 74 tells agents to write `save: ({ draft, base, value }) => …`. The recipe in `draft-save-map.ts:30-33` says to build a PATCH from `editedFrom`, never from `base`: `saved` can move under unsaved changes, and a field the person did not touch would then go back over what someone else saved. That is how the nine-hour overwrite in #66 happened. The hook already passes both `base` and `editedFrom` (`useDraftSave.ts:427-431`); the danger is the example in the lint message.

**Suggested fix.** Change the message so the `save` example destructures and uses `editedFrom` for the PATCH, matching `draft-save-map.ts:30-33`. Do not present `base` as the object to diff against. Keep any legitimate mention of `base` only if it matches the recipe (id, a no-op save, a pick compared with what the page showed).

**Acceptance test.** The diagnostic text contains `editedFrom` and does not prescribe `save: ({ draft, base, value })`. A unit test of the rule message should fail if `base` is again given as the PATCH source.

### PRA-06 — Stagger the shared `reviewBy` dates

- **Severity:** Medium (calendar cliff; first deadline 12 February 2027)
- **Where:** `docs/security/controls.json`

**Problem.** On current `main` the file has **103** `reviewBy: 2027-02-26` entries: **102 residuals** and control **B9.1** (e2e-only). The morning of 27 February 2027, `npm run check:controls` fails every branch with no code change, and the quality job is a required check. Sixteen residuals have no `reviewBy`. The first deadline is earlier: control **S6** (threat modelling reviewed against the as-built software), `reviewBy: 2027-02-12` at `controls.json:281` (`lastVerified: 2026-11-14`). Other manual dates are B15 on 2027-02-21 and S14 on 2027-02-28. The register's about text says the first review date is 2027-02-12 and `check:controls` keeps that sentence true.

**Suggested fix.** Before 27 February 2027, split or drop the 26 February cluster so that one day cannot turn the required quality job red. Give material residuals a real owner and a staggered date, and drop or fold low-value ones rather than copying the same date. Review or reschedule S6 in time for 12 February 2027. Do not "fix" this by moving every date to another single morning.

**Acceptance test.** `npm run check:controls` still passes. No more than a small, deliberate set share one `reviewBy` day. The about text's first review date remains true, or is updated in the same change if S6 moves. A listing of `reviewBy` values should show a spread, not 100+ copies of one day.

## Pre-release checklist

These are operational constraints of what already shipped. Record them in the release notes and follow them on the next production deploy. Code changes are needed only if the rollout docs still omit them.

### PRA-07 — Reload stale editor tabs; the three PUTs need `expectedUpdatedAt`

Since #66, replacing a playlist, schedule or layout requires `expectedUpdatedAt` (`apps/api/src/document-version.ts:70`; `apps/api/src/routes/playlists.ts:312`, `schedules.ts:124`, `layouts.ts:118`). A tab opened on an older portal bundle gets HTTP 400 until it is reloaded, even when nobody else has edited. External clients that omit the field need updating. The 409 for a genuinely stale edit is intended.

**Before release:** tell operators to note or preserve unsaved drafts, reload open portal tabs, and only then save playlists, schedules or layouts. Confirm any external PUT client sends `expectedUpdatedAt`.

**Acceptance:** the release note states the reload requirement. An old client body without `expectedUpdatedAt` is documented as 400.

### PRA-08 — Preflight migration 0016 on real data before stopping the API

Migration `0016_twin_guards.sql` takes `ACCESS EXCLUSIVE` on `member_invite`, `alert_recipient` and `media` until commit, and scans each table twice (`:35-40`). It aborts and changes nothing if existing rows fail the new e-mail-shape or media-year checks (`:65-68`). `infra/deploy/release.sh:205-206` runs `stop_api` then `run_migrations`. A failed migration leaves the API down until a release succeeds (`release.sh:62-69`). Application lock waits are 5 seconds; the migrator's own lock waits are 30 seconds.

**Before release:** run 0016 against a copy of production data (or a recently restored staging copy of the real library) *before* the cutover that stops the API. Correct, close or remove any named rows in their organisation, then migrate for real only when the copy has passed.

**Acceptance:** a preflight on realistic data has been recorded as passing, or the offending rows have been dealt with, before production is stopped for this migration.

### PRA-09 — Keep `SMTP_HOST` unset until a host is approved

`REVIEWED_SMTP_HOSTS` is empty (`apps/api/src/config.ts:296`). Production refuses any other `SMTP_HOST`, which disables the whole API for a deployment that has a relay configured. With `SMTP_HOST` unset the API starts, alert e-mail is off, and `alerts:once` exits 1. The operations checklist already says this (`docs/security/operations-and-release-checklist.md:368`).

**Before release, and until the provider review names an Australian endpoint:** leave `SMTP_HOST` unset in production. Do not schedule `alerts:once` there yet. Do not add a host to the approved list without that review.

**Acceptance:** the production configuration for the next release has no `SMTP_HOST`, and the API starts. A staging check with a dummy `SMTP_HOST` should still refuse to start, until the list is deliberately populated.

## Trim

Not fix-now unless Michael asks. Both reviewers recommended cutting this envelope and keeping the production architecture.

1. **Registers.** `docs/security/mutations.json` (143 hand-maintained mutations), `docs/shortcuts.json` (64 shortcuts, 59 accepted as `unowned`), and the residual cluster in `docs/security/controls.json`. Retain an owner and evidence for material risks. Retire low-value exact-text, hash and synchronised-date obligations. Keep `controls.json` as a short register of things a test does not hold.
2. **Freeze the adoption plan.** `docs/coding_guide/poteto_pyramid/adoption-plan.md` is 2,445 lines and 821 KB. It will not stay true, and agents will quote it. Stop growing it; treat it as a historical record.
3. **Power-set ESLint import blocks.** `eslint.config.js` `combinations` and `importBoundaryBlocks` at `:2382-2394`, plus tests whose subject is the linter. One block per facet is not a drop-in simplification: a later ESLint options object replaces an earlier one, so a file must stay on the block of exactly the facets it matches (comment at `:2389-2392`). Lint already runs with a 4 GB heap.
4. **Three extra nightly end-to-end copies.** `.github/workflows/e2e.yml:102-108` (`e2e-nightly`, matrix `copy: [1, 2, 3]`), on top of the single End-to-end job that already runs on the schedule. Drop or pause the extra copies after the flake-measurement period, and make the single job a required check once it has stayed green, or stop treating a red run as news. Keep a pull-request browser journey and accessibility checks on pages that have custom widgets.
