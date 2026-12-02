# Fix list for the Poteto pyramid assessment

For the development agent (Claude Code). Self-contained: you do not need the review reports to act on these items, but the assessments are in this folder if you want the evidence.

The round ends at #69 (`167d5ec`). Counts, residuals and file:line citations were checked on `27bb2a6a8f706dfb4cb69d8ccc19a6dd73f51f45` on 1 December 2026, Australia/Melbourne (UTC+11). Every `file:line` below was read at that commit. If a line has moved, search for the quoted text rather than inventing a new number.

## Status

PRA-01 through PRA-06 are implemented on `fix/poteto-assessment`, unmerged to `main` at the time of this note. Branch head: `57a308bff94a3792fac532e73665e3f251db27db`. The commits, oldest first:

- `a73a509ee76c0235ccc71fdd0aec8b5a24396994` fix(PRA-01): apply bulk tag edits to the locked item
- `83192cac72faad7bbf1921b0c624348feb228a7d` fix(PRA-02): guide unconfirmed players through pairing again
- `1d7d9e8f59c935691b066c76241284a17bc4b3fd` fix(PRA-03): keep the sign-out cookie until the session ends
- `be60e61f67226cc03502cf333d8a903483530d9c` fix(PRA-04): report stated upload refusals accurately
- `773eef73aa33f11268ece9dd010e3b5d1b8eaf45` fix(PRA-05): show editedFrom in the draft-save diagnostic
- `57a308bff94a3792fac532e73665e3f251db27db` fix(PRA-06): stagger control and residual review deadlines

PRA-02 uses the narrower recovery in SEC-8 / D9. Collection stays single-use. Only the token hash is stored, so a later poll cannot recover the token. After a lost response to the collecting poll, a later poll reports `consumed`. The API and player tell the operator to pair the same screen again, and the player requests a fresh code. PRA-07 through PRA-09 remain release and operator steps outside those six commits.

Do not start further changes until Michael says to. Prefer small, reviewable commits. Do not edit a historical migration. Do not grow the mutation, shortcut or controls registers except where a fix has to update a residual it closes (RES-41) or a review date it staggers.

## Code fixes assessed on `27bb2a6`

### PRA-01 — Bulk tag saves can erase another person's tags

- **Severity:** Medium (false assurance)
- **Status:** Implemented on `fix/poteto-assessment` in `a73a509`.
- **Where:** `apps/portal/src/features/shared/TagsDialog.tsx:144`, `:241`, `apps/api/src/tags.ts:49`, `apps/portal/src/lib/writeFailure.ts:180`

**Problem.** Any save, first or retry, erases a tag added by another session since the dialog opened if that tag is absent from the submitted set. The first save builds a complete set from the opening snapshot (`TagsDialog.tsx:144`, `:225-228`) and sends it at `:157`. A retry resends the original job (`failed.outcome.failed.map((failure) => failure.item)`, `:241-246`). `replaceTags` deletes every association missing from the payload (`tags.ts:49-53`). This replacement behaviour predates the round. The new defect is the false assurance in `bulkWords` at `writeFailure.ts:180-184`: "Trying again is safe: it sets the same value, so nothing changes twice." The dialog's `failureNote` at `TagsDialog.tsx:112` can also say "Nothing was changed." after an unconfirmed save.

**Suggested fix.** On both the first save and retry, apply the operator's additions and removals to the item's current tags under its row lock. Change only the tags dialog's unconfirmed notice and failure note. The three other dialogs using `bulkWords` can safely repeat their assignments.

**Acceptance test.** Open the dialog on an item with tags `[one, two]`. The operator adds `four` and saves. The reply is lost. Another session adds `three`. Retry must leave all four tags. Also check that a tag added by another session before the first save survives that save. After an unconfirmed save, the tags dialog must say neither that retrying is safe nor "Nothing was changed."

### PRA-02 — Pairing token lost with the collecting poll's response

- **Severity:** Low (no security exposure, and the screen displays a new code)
- **Status:** Implemented on `fix/poteto-assessment` in `83192ca`. Pair the same screen again with the fresh code.
- **Where:** `apps/api/src/routes/player.ts:367-369`
- **Note:** This predates the pyramid round. #40 kept the response and #46 added the integration case. The known GET outcome is recorded in `docs/coding_guide/poteto_pyramid/adoption-plan.md:1806` (SEC-8, D9).

**Problem.** `GET /player/pairing/:id`, once the code is claimed, creates the registration and returns the only cleartext device token in that response. The comment at `player.ts:367-369` says a failure leaves the pairing claimed so the player's next poll can still collect. That is true when the transaction rolls back. Once collection commits, any lost response to the collecting poll loses the token, including an ordinary HTTP reply lost after a confirmed commit. A lost `COMMIT` answer is one such path: the handler answers 500 `internal_error` with "Try again" (`apps/api/src/errors.ts:194-206`). If the commit landed, the registration and its `pairing.complete` audit row exist, and nobody holds the token. The next poll sees `completed` and returns `{ status: 'consumed' }` (`player.ts:352-353`). The player retries errors, then treats anything other than `pending` or `claimed` as pairing lost (`apps/player-web/src/app.ts:351-359`). The player requests a fresh code but gives no explanation for `consumed`. The portal can show a paired screen whose player cannot authenticate until someone pairs again. The integration table already records the lost-commit path (`apps/api/test/commit-outcome.integration.test.ts:1002-1023`).

**Suggested fix.** Keep collection single-use. Explain in the API response and on the player that a consumed code means the operator must pair the same screen again with the new code. Pairing that screen again replaces the old registration.

**Acceptance test.** Arrange a claimed pairing, commit collection, and drop the HTTP reply. A later poll must return `consumed` without a token. The player must request a fresh code and tell the operator to pair the same screen again. Confirm the new registration can authenticate. Extend the existing lost-`COMMIT` case to check the API's recovery advice, and update the comment at `player.ts:367-369`.

### PRA-03 — Failed sign-out and fallback can leave the session live (RES-41)

- **Severity:** Low (pinned as Low at `apps/api/test/commit-outcome.integration.test.ts:1577`)
- **Status:** Implemented on `fix/poteto-assessment` in `1d7d9e8`.
- **Where:** `apps/api/src/routes/auth.ts:500-515`
- **Accepted residual:** RES-41 in `docs/security/controls.json` (entry at `:1556-1576`, guard test title at `:1574`)

**Problem.** The logout handler clears the browser cookie before the revocation transaction (`auth.ts:514-515`: "The browser forgets the session whatever happens next."). If the audited revoke and the fallback both time out, the `failed` case at `:500-505` returns `lockTimeoutAsUnavailable`, which is 503 `service_unavailable` with `Retry-After: 2` (`apps/api/src/auth/permissions.ts:497-505`). The session is still live and there is no audit row. The browser that just signed out retries into a 401. A copy of the cookie still works. This is pinned by `apps/api/test/commit-outcome.integration.test.ts:1552-1584`. A non-timeout failure that rolls back the first attempt, followed by a failed fallback, also leaves the session live with the cookie cleared. A generic failure returns 500 “Something went wrong. Try again.” without `Retry-After` (`permissions.ts:497-505`, `apps/api/src/errors.ts:245-246`).

**Suggested fix.** Do not advertise a retry after the cookie has already been cleared. Clear the cookie only once the session is ended, or answer a code that does not invite a retry *and* leave the operator a way to finish revocation (removing `Retry-After` alone leaves the session live). Prefer: keep a usable credential until the server confirms the session ended; only then clear the cookie.

**Acceptance test.** Update the RES-41 test so the pinned bad combination is gone: after both revocation attempts time out, either the cookie is still present and a retry can finish the sign-out, or the response has no `Retry-After` and does not tell the client to try again, and the operator is not told that sign-out succeeded. A still-live session must not be paired with a cleared cookie and a retry header. Also cover a non-timeout rollback followed by a failed fallback. The browser must retain a way to finish signing out after the 500. Close or rewrite the RES-41 residual to match the new behaviour.

### PRA-04 — Upload 503 is treated as an unknown outcome

- **Severity:** Low
- **Status:** Implemented on `fix/poteto-assessment` in `be60e61`.
- **Where:** `apps/portal/src/api/upload.ts:94`

**Problem.** After a non-success status, `upload.ts:94-96` treats every remaining case, including an API 503, as `kind: 'unknown'` ("No status (0), a 5xx, or anything else a proxy may answer: the file may be stored."). The ordinary write path classifies API `service_unavailable` as a stated, definite outcome (`apps/portal/src/lib/writeFailure.ts:38-42`; a lock timeout is a rolled-back refusal). The media route rolls back and discards the file on that path. The upload UI therefore asks the operator to check the library for a failure that did not store the file.

**Suggested fix.** When the 503 is a parsed API `service_unavailable` (or another code already in `STATED_OUTCOMES`), report the upload as refused, not unknown. Keep genuine unknowns: status 0, a body that is not an API error, or a proxy's 5xx page.

**Acceptance test.** Give the upload handler the same API 503 `service_unavailable` body the write path already treats as a refusal. The outcome must be `refused` (or the equivalent "not uploaded, safe to try again"), not `unknown`, and the operator must not be told to check the library. A non-API 503 or a lost connection (status 0) must stay unknown. A unit test on `upload.ts` should fail if `service_unavailable` is classified as unknown again.

### PRA-05 — Lint message says `base` instead of `editedFrom`

- **Severity:** Low
- **Status:** Implemented on `fix/poteto-assessment` in `773eef7`.
- **Where:** `scripts/eslint-rules/no-write-outside-draft-save.ts:74`
- **Recipe to match:** `scripts/lib/draft-save-map.ts:30-33`

**Problem.** The `writeOutside` diagnostic at line 74 tells agents to write `save: ({ draft, base, value }) => …`. The recipe in `draft-save-map.ts:30-33` says to build a PATCH from `editedFrom`, never from `base`: `saved` can move under unsaved changes, and a field the person did not touch would then go back over what someone else saved. That is how the nine-hour overwrite in #66 happened. The hook already passes both `base` and `editedFrom` (`useDraftSave.ts:427-431`); the danger is the example in the lint message.

**Suggested fix.** Change the message so the `save` example destructures and uses `editedFrom` for the PATCH, matching `draft-save-map.ts:30-33`. Do not present `base` as the object to diff against. Keep any legitimate mention of `base` only if it matches the recipe (id, a no-op save, a pick compared with what the page showed).

**Acceptance test.** The diagnostic text contains `editedFrom` and does not prescribe `save: ({ draft, base, value })`. Update the existing word-for-word pin at `scripts/eslint-rules/no-write-outside-draft-save.test.ts:21`. It currently expects `base` and must fail if the diagnostic prescribes it as the PATCH source again.

### PRA-06 — Stagger the shared `reviewBy` dates

- **Severity:** Medium (calendar cliff; first deadline 12 February 2027)
- **Status:** Implemented on `fix/poteto-assessment` in `57a308b`.
- **Where:** `docs/security/controls.json`

**Problem.** On `27bb2a6` the file has **103** `reviewBy: 2027-02-26` entries: **102 residuals** and control **B9.1** (e2e-only). The check uses the UTC day (`scripts/controls.ts:88`). The cluster fails `npm run check:controls` from 00:00 UTC on 27 February (11:00 Melbourne), so the required quality job can fail with no code change. Sixteen residuals have no `reviewBy`. The first deadline is earlier: control **S6** (threat modelling reviewed against the as-built software), `reviewBy: 2027-02-12` at `controls.json:281` (`lastVerified: 2026-11-14`). If those dates stand, S6 turns the job red from 13 February and B15 from 22 February (due 21 February). S14 is due 28 February. The register's about text says the first review date is 2027-02-12 and `check:controls` keeps that sentence true.

**Suggested fix.** Before 27 February 2027, split or drop the 26 February cluster so that one day cannot turn the required quality job red. Give material residuals a real owner and a staggered date, and drop or fold low-value ones rather than copying the same date. A residual's `reviewBy` may be at most 90 days after the day it is set (`scripts/lib/controls-check.ts:981`). Review or reschedule S6 in time for 12 February 2027. Do not "fix" this by moving every date to another single morning.

**Acceptance test.** `npm run check:controls` still passes. No more than a small, deliberate set share one `reviewBy` day. The about text's first review date remains true, or is updated in the same change if S6 moves. A listing of `reviewBy` values should show a spread, not 100+ copies of one day.

## Pre-release checklist

These are operational constraints of what already shipped. Record them in the release notes and follow them on the next production deploy. Code changes are needed only if the rollout docs still omit them.

### PRA-07 — Reload stale editor tabs; the three PUTs need `expectedUpdatedAt`

Since #66, replacing a playlist, schedule or layout requires `expectedUpdatedAt` (the PUT schemas `packages/contracts/src/playlist.ts:167`, `schedule.ts:181`, `layout.ts:103`; the version check is `lockAtVersion`, `document-version.ts:64-78`; `apps/api/src/routes/playlists.ts:312`, `schedules.ts:124`, `layouts.ts:118`). A tab opened on an older portal bundle gets HTTP 400 until it is reloaded, even when nobody else has edited. External clients that omit the field need updating. The 409 for a genuinely stale edit is intended.

**Before release:** tell operators to note or preserve unsaved drafts, reload open portal tabs, and only then save playlists, schedules or layouts. Confirm any external PUT client sends `expectedUpdatedAt`.

**Acceptance:** the release note states the reload requirement. An old client body without `expectedUpdatedAt` is documented as 400.

### PRA-08 — Preflight migration 0016 on real data before stopping the API

Migration `0016_twin_guards.sql` takes `ACCESS EXCLUSIVE` on `member_invite`, `alert_recipient` and `media` until commit, and scans each table twice (`:35-40`). It aborts and changes nothing if existing rows fail the new e-mail-shape or media-year checks (`:65-68`). `infra/deploy/release.sh:205-206` runs `stop_api` then `run_migrations`. A failed migration leaves the API down until a release succeeds (`release.sh:62-69`). Application lock waits are 5 seconds; the migrator's own lock waits are 30 seconds.

**Before release:** run 0016 against a copy of production data (or a recently restored staging copy of the real library) *before* the cutover that stops the API. Correct, close or remove any named rows in their organisation, then migrate for real only when the copy has passed.

**Acceptance:** a preflight on realistic data has been recorded as passing, or the offending rows have been dealt with, before production is stopped for this migration.

### PRA-09 — Keep `SMTP_HOST` unset until a host is approved

`REVIEWED_SMTP_HOSTS` is empty (`apps/api/src/config.ts:296`). Production refuses any other `SMTP_HOST`, which disables the whole API for a deployment that has a relay configured. With `SMTP_HOST` unset the API starts, alert e-mail is off, and `alerts:once` exits 1. The operations checklist already says this (`docs/security/operations-and-release-checklist.md:368`).

**Before release, and until the provider review names an Australian endpoint:** leave `SMTP_HOST` unset in production. Do not schedule `alerts:once` there yet. Do not add a host to the approved list without that review.

**Acceptance:** the production configuration for the next release has no `SMTP_HOST`, and the API starts. Run the staging check with `NODE_ENV=production` and a dummy `SMTP_HOST`. The API must refuse to start until the host is approved (`apps/api/src/config.ts:491`, `:515-521`).

## Trim

Not fix-now unless Michael asks. Both reviewers recommended cutting this envelope and keeping the production architecture.

1. **Registers.** On `27bb2a6`, `docs/security/mutations.json` has 143 hand-maintained mutations and `docs/shortcuts.json` has 64 shortcuts, 59 whose `acceptedBy` is `unowned` (nobody is recorded as accepting them). Stagger the residual cluster in `docs/security/controls.json`. Retain an owner and evidence for material risks. Retire low-value exact-text, hash and synchronised-date obligations. Keep `controls.json` as a short register of things a test does not hold.
2. **Freeze the adoption plan.** On `27bb2a6`, `docs/coding_guide/poteto_pyramid/adoption-plan.md` is 2,445 lines and 821 KB. It will not stay true, and agents will quote it. Stop growing it; treat it as a historical record.
3. **Power-set ESLint import blocks.** `eslint.config.js` `combinations` and `importBoundaryBlocks` at `:2382-2394`, plus tests whose subject is the linter. One block per facet is not a drop-in simplification: a later ESLint options object replaces an earlier one, so a file must stay on the block of exactly the facets it matches (comment at `:2389-2392`). Lint already runs with a 4 GB heap.
4. **Three extra nightly end-to-end copies.** `.github/workflows/e2e.yml:102-108` (`e2e-nightly`, matrix `copy: [1, 2, 3]`), on top of the single End-to-end job that already runs on the schedule. Drop or pause the extra copies after the flake-measurement period, and make the single job a required check once it has stayed green, or stop treating a red run as news. Keep a pull-request browser journey and accessibility checks on pages that have custom widgets.
