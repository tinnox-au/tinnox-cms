**Mixed.** The database API, the versioned saves, and the checks that make a migration or a cross-tenant leak hard to write are worth keeping. About three quarters of the added lines are tests and guards around a prototype that is not yet shipping at the volume this machinery assumes, and the round put one real data-loss bug on `main` for nine hours. Nothing I can confirm is still broken in a way that fails RLS or silently overwrites a document today. Required CI on `main` after group F was green.

The totals you quoted match the twenty-two merges. Summing `git diff <merge>^1 <merge>` gives 1,649 file touches and +123,746 / −15,030. Classified by where the file lives: runtime code under `apps/*/src`, `packages/*/src` and `db/migrations` is +19,861 / −8,322; tests +75,528 / −4,339; guards (ESLint, `scripts/`, workflows) +17,409 / −1,222; docs +9,626 / −978. Tests and guards are 75% of the lines added. Runtime churn is mostly the portal (+9,328 / −4,867), then the API (+4,826 / −2,954) and `packages/db` (+3,504 / −312). The player moved +555 / −100. I did not re-run the suites locally. The green run on `main` after #69 (Actions run `46577712895`, 1 Dec 2026 04:42 UTC) is the runtime evidence below.

## 1. Did this round break anything?

No standing RLS hole, no edited historical migration, and no API that now returns another tenant's row. Required CI is green. Two things did break, and several behaviour changes are risky on purpose.

**Confirmed, and fixed inside the round.** From the merge of #66 (`50edc99`, 30 Nov 2026 14:51 +11) until #68 (`ed7c48f`, 1 Dec 00:06 +11), about nine hours, a portal PATCH could write an untouched field back over a newer stored value. Step 41a's automatic re-read moved `saved` while the draft stayed, and the save compared against that live copy. Media and app Save checks used the same copy, so an untouched field could also block the save. Commit `05a9cbb` ("saves compare with editedFrom", 30 Nov 20:53 +11) fixed it; it reached `main` only via #68. Deploy is a manual `workflow_dispatch` from `main` (`.github/workflows/deploy.yml`), so I cannot tell whether a release was cut in that window. The current hook compares with `editedFrom` (`apps/portal/src/hooks/useDraftSave.ts:266-278`).

The lint message that agents read still teaches the bug. `scripts/eslint-rules/no-write-outside-draft-save.ts:74` says `save: ({ draft, base, value }) => ...`. The recipe in `scripts/lib/draft-save-map.ts:30-33` says the opposite: build the PATCH from `editedFrom`, never `base`. The next agent will follow the error text.

**Confirmed hazard, still on `main`, and the route comment is false.** `GET /player/pairing/:id`, once the code is claimed, creates the registration and returns the only cleartext device token in that response (`apps/api/src/routes/player.ts:367-442`). The comment on lines 367-369 says a failure leaves the pairing claimed so the next poll can still collect. That is true when the transaction rolls back. It is false when `COMMIT` was sent and the answer never came back: `run()` raises `CommitOutcomeUnknownError` (`packages/db/src/tx.ts`), and because the method is GET the handler answers 500 `internal_error` with "Try again" (`apps/api/src/errors.ts:110-111`, `194-207`). If that commit landed, the registration and its `pairing.complete` audit row exist and nobody holds the token. The next poll sees `completed` and returns `{ status: 'consumed' }` (`player.ts:352-353`). The player retries errors, then treats anything other than `pending` or `claimed` as pairing lost (`apps/player-web/src/app.ts:330-359`). The portal shows a paired screen whose player cannot authenticate until someone pairs again. The integration table records this (`apps/api/test/commit-outcome.integration.test.ts:1002-1023`, merged with the classifier in #40, `fe2e577`). The protocol mentions it (`docs/player-protocol-v1.md:458`) and does not give this GET a harmless retry. A lost commit could already do this before the round. What the round added is a client message that says to try again, and a comment that says the retry works.

**Intentional contract changes.**

- Playlist, schedule, and layout PUT now require `expectedUpdatedAt`. Missing or malformed is 400. A different stored version is 409 `stale`, with no body and no audit row (`apps/api/src/document-version.ts:52-77`, shipped in `2042d14`, #66). A tab opened before this release gets 400 on those three saves until it reloads. POST is unchanged. Display, media, and app saves stay PATCH and last-writer-wins on the same field (RES-56).
- POST, PUT, PATCH, and DELETE whose `COMMIT` is unconfirmed answer 500 `commit_outcome_unknown` and must not be retried blindly (`errors.ts:114-115`). Reads stay `internal_error`.
- A lock timeout on operator writes, heartbeat, pairing, and one sign-out path is 503 `service_unavailable` with `Retry-After: 2` (#56, `60869c7`). Sign-out clears the cookie before the transaction (`apps/api/src/routes/auth.ts:514-515`; that order is older than this round). If the audited revoke and the fallback both time out, the answer is that 503, the session is still live, and there is no audit row (`auth.ts:500-505`). The browser that just signed out retries into a 401. A copy of the cookie still works. Registered as RES-41 (`docs/security/controls.json:1556-1576`).

**Migrations.** `0015_session_revoke_locks_first.sql` (#39) replaces `sec.session_revoke_membership` only. It locks the member row, then reads `clock_timestamp()`, so a sign-in that authenticated during the wait is refused. No grant change, no table lock, safe while the API runs (file header, lines 16-20). `0016_twin_guards.sql` (#43) tightens email shape and media-year checks. It takes `ACCESS EXCLUSIVE` on `member_invite`, `alert_recipient`, and `media` until commit and says to run it while the API is stopped or idle (lines 31-40). `NO FORCE ROW LEVEL SECURITY` is only so the owner can see every row for the pre-check; `ENABLE` stays, so `tinnox_app` is still under the policy, and `FORCE` is put back before commit. The database stays looser than the contract on a few Unicode spaces, never stricter. `0017` is screen deletion (#54), not this round.

**Still true, and registered rather than silent.** A save pressed before the re-read after a lost playlist, schedule, or layout save names the old version and comes back 409, worded as if someone else saved (RES-57, `useDraftSave.ts:288-289`). A re-read that fails changes nothing and shows nothing (RES-59). A second delete after a lost answer can say "was not deleted" when the object is gone (RES-60). A field the person did not touch, which changed under a dirty draft, keeps showing the old value until they save; only the touched key is sent (RES-56). None of these overwrite another person's document.

**Not a production hole.** The audit-debt trigger is installed by the integration setup (`scripts/vitest-integration-setup.ts`), not by a migration. In production a change can still return `unaudited('nothing_changed')` and commit a real write; `packages/db/src/change.ts:44-51` says so. `EXEMPT_SHAPES` lets every `DELETE` of `display_alert` through that test trigger (`audit-debt-guard.ts:148-151`). That matches the pre-round behaviour. It is a hole in the test, not a new production bypass.

I did not click through the portal or the player. The save-path and pairing behaviour above is from the code, the tests, and the merge history.

## 2. Did it mislead the focus?

Yes, on volume. No, in the sense that product and deploy work did not stop.

In the same ten days, `main` also took AWS stage 0 (#44, #47), Cognito provisioning and sign-out (#49, #50), screen deletion (#54, 76 files, +3,877 / −196, migration 0017), and a Yodeck gap note (#55). Those are real. Next to +124k / −15k they are small. `package.json` still describes an internal prototype. The talk this plan implements is about trusting thousands of agent pull requests a month. This repo is not there. The plan's own layer 4 goal, a shorter `AGENTS.md`, went the other way: 6.3 KB to 16.4 KB. The adoption plan, which did not exist before, is 2,445 lines and 821 KB.

**Worth the lines.**

- One transaction type per job. `OrgTx` / `OrgReadTx` / `PreOrgTx`, a branded `OrgId` that a path or body cannot satisfy, and `changeAsOperator` writing the audit row on the change's own transaction (`packages/db/src/change.ts:1-31`). The audit-atomicity bug had already been found three times in two days. This is the fix that removes the class.
- `expectedUpdatedAt` on the three whole-document PUTs, and one draft-save hook that locks the form, tells a lost answer from a refusal, and refuses a second Save (`useDraftSave.ts`, `writeFailure.ts`). Before this, three editors each kept their own busy flag, and a stale tab replaced the document with no warning.
- Append-only migrations (`npm run check:migrations`), the grant catalogue (`packages/db/test/catalogue/grants.json`, 66 objects), and an end-to-end job that runs on every pull request. Before, e2e ran only when someone dispatched it.

**Over-engineering and churn.**

- Eleven custom ESLint rules (`scripts/eslint-rules/index.ts`) plus an `eslint.config.js` that grew from 158 lines to 3,236. `importBoundaryBlocks()` (`eslint.config.js:2382-2394`) emits one config block per combination of facets, including combinations whose globs cannot meet. Lint is started with `--max-old-space-size=4096`.
- Eleven check scripts, about 6,800 lines, and another 6,700 lines of tests of those scripts. `npm run mutations` records 143 hand-made mutations in `docs/security/mutations.json` (123 KB) and is not a CI step. Forgetting to re-record after editing a tagged test fails `check:controls`.
- `docs/security/controls.json`: 73 controls and 118 residuals. 102 of the residuals share `reviewBy: 2027-02-26`. `docs/shortcuts.json`: 64 entries, 59 accepted by `unowned`.
- Group D's axe work turned one spec into 90 tests (`tests/e2e/11-accessibility.spec.ts`, `tests/test-counts.json`): routes times light and dark, plus viewer pages. Group F is +6,240 lines of docs and +3,288 of rules for a prose layer the plan said should shrink.
- The adoption plan is a diary. It records every step, every review id, and every ruling in paragraphs that run to thousands of characters. It will not stay true, and agents will quote it.

**Ongoing cost, measured.**

| Check | Where | Time on the green run after #69 |
|---|---|---|
| `npm run lint` | quality, required | 60s |
| `npm test` (unit floor 6,137) | quality, required | 53s |
| `npm run test:component` (floor 1,275) | quality, required | 88s |
| layout Playwright (18 tests) | quality, required | 12s |
| typecheck | quality, required | 38s |
| `npm run test:integration` (floor 1,264) | integration, required | 303s |
| real Keycloak sign-in | integration, required | 23s |
| End-to-end (216 tests) | `.github/workflows/e2e.yml`, not required | 22–23 min on the group E and F pull requests |

Required wall clock is about 6.5 minutes (the integration job). The ruleset `main` (id 28037660) requires the quality job, the integration job, and the secret scan. It does not require End-to-end. The comment in `ci.yml` that says the quality job does not block a merge is stale. The comment in `e2e.yml:6-9` is still true.

`it(` / `test(` call sites went from about 2,300 before #36 to about 4,500. The unit floor is 6,137 because of `it.each`, loops, and ESLint `RuleTester`. Guard-file call sites went from 38 to 959. Unit tests are cheap to run and expensive to keep honest. Integration at five minutes is the bill that grows with every new fault-injection case.

**Brittleness.** `check:controls` fails the UTC day after `reviewBy`, on every branch, with no code change. That is 102 failures on the morning of 27 Feb 2027. `check:shortcuts` hashes the words after `// shortcut:`. `mutations.json` stores the exact test title, a `find` string that must occur once, and a digest. `check:migrations` fails a squash or rebase that rewrites a merged file, and it needs a full clone. `check:docs` fails if `.cursor/BUGBOT.md` drifts from `AGENTS.md`. `scripts/lib/secret-scan-check.ts` fails if gitleaks changes its log wording. `tests/test-counts.json` was touched in 21 of the 22 pulls. Adding a test without raising a Vitest floor is silent. Dropping below the floor, or adding an e2e test without editing the exact count, fails.

## 3. Stability

**Failure classes that got harder.**

- A tenant statement off an org transaction, or an `OrgId` taken from a path, query, or body, does not type-check. The API holds a `Database` with no `query`.
- An audit row for a successful change is written on that change's transaction, before `COMMIT` (`change.ts:366` region, described at `change.ts:7-10`). A rollback takes the row with it. Splitting them was the bug that had come back three times.
- Another organisation's id on the operator routes answers 404, and the role refusal is a 403 decided before the lookup. New routes are pinned by the cross-org suite and `ROUTE_PERMISSIONS` (63 routes).
- A whole-document save from a stale tab is 409, not a silent replace.
- A lost `COMMIT` on a write is a named 500, not a success and not a clean refusal. The portal's copy says the change could not be confirmed and reads the object again (`apps/portal/src/lib/writeFailure.ts`).
- A second Save sends nothing, and fields do not take input while the save is pending (`useDraftSave.ts:392-424`).
- A merged migration whose bytes change fails CI. CI used to rebuild the database from scratch, so a rewritten migration was invisible.
- A layout with zero, one, or overlapping zones is rejected at publish (LYX-03, group D) instead of throwing later from `buildManifest`.
- A zone planned for another canvas or rotation is hidden until that zone adopts the new publication (`apps/player-web/src/core/layout-boxes.ts`). That is the LYX-01 fix: the property test had a 720 px band landing on a 405 px canvas. `PlaybackSession.wake()` is the only wake (LYX-02).
- Revoking a member stamps the cut-off after the row lock is held (migration 0015), closing the window where a sign-in during the wait survived.
- An e2e test skipped at runtime fails `check:test-results`. Playwright used to exit 0.

**Failure modes this round added.**

- The nine-hour PATCH overwrite, fixed in #68, and the lint text that still prescribes it.
- Pairing collection: an unconfirmed commit plus "Try again" produces a screen paired to a token nobody has.
- 409 `stale` for the user's own lost save, if they press Save before the re-read returns (RES-57). The words blame a newer version.
- 400 for an old portal bundle on those three PUTs, until reload.
- 503 with `Retry-After` on a sign-out whose cookie is already gone (RES-41).
- A designed audit gap: a pairing, revocation, upload, or publish attempt whose transaction rolls back writes no row. Only sign-in writes a failure row after a rollback (RES-34, `change.ts:12-14`). That was already true. It is now the architecture.
- A calendar failure: 102 residual dates expire together and turn the required quality job red.
- Migration 0016 blocks the media table until it commits. On a large library, with the API up, uploads stall and then hit the migrator's 30-second `lock_timeout`.

`changePreOrg` is allowed for the whole of `apps/api/src/routes/alert-recipients.ts` (`eslint.config.js` around the `PRE_ORG_CHANGE_FILES` list). Those routes call `changeAsOperator` today. A later `changePreOrg` in that file would skip the role re-check, and the lint would not see it. Nothing stops a second `enterOrg` in one transaction (`packages/db/src/tx.ts`, residual RES-07).

## 4. Maintainability

The module boundaries are better. The cost of crossing them is worse.

`packages/db` no longer hands out one structural `Tx` that a bare pool satisfies. A write in the API has to come back as `{ value, audit }` or `unaudited(reason)`, and the wrapper checks the action against the route's statement. That is a real boundary. The header of `change.ts` is fifty lines explaining what the types do not check. `useDraftSave` is one state machine, called from 35 sites, and it replaced three hand-rolled save patterns. Its options are a small language: `editedFrom` versus `base` versus `saved`, `onSaved` versus `onSavedAnywhere`, `reread`, `release`, `locked` on every control. Get `editedFrom` wrong and you either clobber a field or eat a 409. The type checker does not decide which of those you meant. Sixteen actions (delete, revoke, publish, push, sign-out) still keep their own busy flag, catch, and reload, on purpose, in `ACTIONS_WITHOUT_A_DRAFT` (`no-write-outside-draft-save.ts:36-55`).

Comments went the opposite direction from the talk. The talk's point was that comments are how agents justify a shortcut. This round wrote the specification into comments: `change.ts`, `useDraftSave.ts`, `draft-save-map.ts`, `document-version.ts`, the migration headers. They are accurate today. They are also how the pairing comment and the lint message already disagree with the tests.

`AGENTS.md` is more useful than it was. It names the check, then lists what the check cannot see. It is also longer, loaded into every agent turn, and paired with an 821 KB plan. A newcomer cannot tell which document is the rule.

**Adding a new entity with a CRUD page, compared with a tag dialog before this round.**

Before, a create/edit dialog held a draft, a busy flag, and an error notice, and called `api.createTag` or `api.patchTag` in the submit handler. Forgetting `disabled={busy}` was a local mistake. The API side already had `ROUTE_PERMISSIONS`, an audit row, and an RLS test. That part was not free before.

Now the page is smaller and the registers are the work.

On the API and database:

- A new migration, the next number, never an edit of an old file. `db/upgrade-tests.json` needs a test file or a written reason, or `check:migrations` fails.
- Grants land in `packages/db/test/catalogue/grants.json` or the catalogue integration test fails.
- The route goes in `ROUTE_PERMISSIONS` (`apps/api/src/auth/permissions.ts`, length pinned at 63) and in the route-audit table. The write runs through `changeAsOperator` on an `OrgTx` and returns `{ value, audit }` or `unaudited(...)`.
- A cross-org case: another tenant's id is 404. A new table needs a case in `packages/db/test/rls.integration.test.ts` or `tests/integration/cross-org.test.ts`.
- A whole-document replace also takes `expectedUpdatedAt` and `lockAtVersion`.

On the portal:

- `useDraftSave` in the component that renders `EditorPage` or `Dialog`. The hook throws if a tab or a card calls it (`useDraftSave.ts:294-298`).
- The `api` write lives only in `save`. A PATCH is `patchOf` against `editedFrom`. `reread` is required. `form.locked` goes on every control. The failure is a `WriteErrorNotice`, or `tinnox/write-error-notice` fails.
- A raw `<dialog>` fails `tinnox/no-raw-dialog`. A fetch inside `useEffect` fails `tinnox/no-read-in-effect`. A role-dependent sentence has to go through the `Guided` table in `apps/portal/src/lib/guidance.ts`.
- One row in `DRAFT_SAVE_CASES` (`apps/portal/src/draftSaves.test-support.tsx`). A `useDraftSave` with no row fails the held-save tests, including "moved under the draft".
- A new route needs `routes.manifest.ts` and a `PAGE_SCANS` entry. A dialog needs `DIALOG_SCANS`. An e2e spec needs its count in `tests/test-counts.json`.
- A `// shortcut:` needs `docs/shortcuts.json`. A new security claim needs `controls.json`, a test title that contains the control id, and a hand-recorded mutation.

The hook and the transaction wrapper are the part a second entity should not reimplement. The catalogues are a tax on every pull request, and most of them fail the build for a paperwork miss rather than a wrong save.

## 5. Verdict

**Mixed.** Keep the core. Stop growing the envelope.

**Keep.**

1. The database API: `OrgTx`, branded `OrgId`, `changeAsOperator`, the audit row on the same transaction, and migration 0015's lock-then-stamp revoke.
2. Versioned playlist, schedule, and layout PUT, plus `useDraftSave` distinguishing `editedFrom`, a lost answer, and a refusal.
3. Append-only migrations, the grant catalogue, and an end-to-end suite that runs on pull requests. Make that job a required check once it has stayed green, or stop treating a red run as news.

**Trim.**

1. The hand-maintained twins of the code: `mutations.json`, the shared `reviewBy` on 102 residuals, `shortcuts.json` entries accepted by `unowned`, and the 821 KB adoption plan. Freeze the plan. Keep `controls.json` as a short register of things a test does not hold.
2. The power-set import blocks in `eslint.config.js` and the tests whose subject is the linter. One block per facet is the same rule. Lint already takes a minute and a 4 GB heap.
3. Route-by-route, theme-by-theme axe multiplication, and the nightly three extra full-stack copies, until the single end-to-end job is required. Scan the pages that have custom widgets. The other pages are the same shell.

**Fix now.**

1. Change the lint message at `scripts/eslint-rules/no-write-outside-draft-save.ts:74` so it says `editedFrom`, matching `scripts/lib/draft-save-map.ts:30-33`. This is how the overwrite comes back.
2. Decide the pairing-token loss. The comment at `apps/api/src/routes/player.ts:367-369` is false for an unconfirmed `COMMIT`, and the 500 says "Try again", which makes the player give up. Either let a later poll with the same polling token recover a registration that has never connected, or stop telling the client to retry and show "paired, but the player never received the token" so someone can revoke and pair again.
3. On sign-out, do not send `Retry-After` after the cookie is already cleared (RES-41, `apps/api/src/routes/auth.ts:500-515`). Clear the cookie only once the session is ended, or answer a code that does not invite a retry.
4. Before 27 Feb 2027, split or drop the 102 copies of `reviewBy: 2027-02-26` in `docs/security/controls.json`. That morning `npm run check:controls` fails every branch, and the quality job is a required check.