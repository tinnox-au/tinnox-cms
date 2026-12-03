# Poteto pyramid round assessment

Date: 1 December 2026, Australia/Melbourne (UTC+11).
Both reviewers worked read-only. The twenty-two merges under review end at [PR #69](https://github.com/tinnox-au/tinnox-cms/pull/69) (`167d5ec`, 1 December 2026). Counts, residuals and file:line citations were checked on `27bb2a6a8f706dfb4cb69d8ccc19a6dd73f51f45`, after [PR #70](https://github.com/tinnox-au/tinnox-cms/pull/70), unless an earlier commit is named.

## Status

This assessment is [docs-only PR #71](https://github.com/tinnox-au/tinnox-cms/pull/71). PRA-01 through PRA-09 were fixed on `fix/poteto-assessment`, merged to `main` by [PR #78](https://github.com/tinnox-au/tinnox-cms/pull/78) (`22c84ab`, 3 December 2026). Branch head before the merge of `main`: `7c03fd73ae3b10af5acfca75a1c9ddb285fe13e4`. The commits, oldest first:

- `a73a509ee76c0235ccc71fdd0aec8b5a24396994` fix(PRA-01): apply bulk tag edits to the locked item
- `83192cac72faad7bbf1921b0c624348feb228a7d` fix(PRA-02): guide unconfirmed players through pairing again
- `1d7d9e8f59c935691b066c76241284a17bc4b3fd` fix(PRA-03): keep the sign-out cookie until the session ends
- `be60e61f67226cc03502cf333d8a903483530d9c` fix(PRA-04): report stated upload refusals accurately
- `773eef73aa33f11268ece9dd010e3b5d1b8eaf45` fix(PRA-05): show editedFrom in the draft-save diagnostic
- `57a308bff94a3792fac532e73665e3f251db27db` fix(PRA-06): stagger control and residual review deadlines
- `1fda5a7933fd729e8a29c0c92bb41abaa7a5c815` docs(PRA-07..09): release notes for the Poteto fixes
- `688e28dfed42063f678bb55f4a966bb3733f16bf` fix(PRA-03, PRA-04): sign-out comment reads; a refused upload keeps Retry-After
- `8630bc6548ec50cba7eaee5b645668a27b0c6d69` fix(PRA-01): a tag change that changes nothing writes no audit row; removing an unknown tag does nothing
- `7c03fd73ae3b10af5acfca75a1c9ddb285fe13e4` fix(PRA-06): review dates in four batches by area, none brought forward

PRA-02 uses the narrower recovery in SEC-8 / D9. Collection stays single-use. Only the token hash is stored, so a later poll cannot recover the token. After a lost response to the collecting poll, a later poll reports `consumed`. The API and player tell the operator to pair the same screen again, and the player requests a fresh code. PRA-07 through PRA-09 remain release and operator steps outside those six commits.

| Item | Value |
|---|---|
| Repository | `tinnox-au/tinnox-cms` |
| Change under review | The Poteto pyramid plan ([docs/coding_guide/poteto_pyramid/](../../coding_guide/poteto_pyramid/README.md)): [PR #36](https://github.com/tinnox-au/tinnox-cms/pull/36) (guardrails), [#37](https://github.com/tinnox-au/tinnox-cms/pull/37) (A), [#38](https://github.com/tinnox-au/tinnox-cms/pull/38)–[#39](https://github.com/tinnox-au/tinnox-cms/pull/39) (B), [#40](https://github.com/tinnox-au/tinnox-cms/pull/40) (C), [#43](https://github.com/tinnox-au/tinnox-cms/pull/43), [#45](https://github.com/tinnox-au/tinnox-cms/pull/45), [#46](https://github.com/tinnox-au/tinnox-cms/pull/46), [#56](https://github.com/tinnox-au/tinnox-cms/pull/56)–[#62](https://github.com/tinnox-au/tinnox-cms/pull/62) (D), [#63](https://github.com/tinnox-au/tinnox-cms/pull/63)–[#68](https://github.com/tinnox-au/tinnox-cms/pull/68) (E), [#69](https://github.com/tinnox-au/tinnox-cms/pull/69) (F, CMS-34) |
| Codex reviewer | Codex CLI, gpt-6.2-astra, reasoning effort max. Assessment: [codex-assessment.md](codex-assessment.md). Written cross-examination reply: [codex-cross.md](codex-cross.md) |
| Grok reviewer | Cursor cloud agent, grok-4.7, reasoning effort xhigh, 500k context ([agent](https://cursor.com/agents/bc-d5230d7e-49ce-5fd9-98ee-baa76eadffff)). Assessment: [grok-assessment.md](grok-assessment.md). Grok's cross-examination reply is summarised only: it was not saved as a file, and that agent's transcript holds only the first assessment |
| Metrics | Ground-truth `git diff` counts for the 22 merges: [refactor-metrics.md](refactor-metrics.md) |
| Fix list for the dev agent | [fix-list.md](fix-list.md), findings `PRA-01` to `PRA-09` |

## Verdict

**Mixed: keep the core, stop growing the guard layer.** Both reviewers reached that verdict independently.

Keep the production architecture: tenant-scoped transactions, forced RLS, the audit row on the same transaction as the change, named commit outcomes, versioned playlist, schedule and layout saves, `useDraftSave`, append-only migrations, the grant catalogue, and real cross-tenant and database-fault tests.

Stop growing the envelope around it: the mutation, shortcut and controls registers, the power-set ESLint import blocks, the three extra nightly end-to-end copies, and the adoption plan (821 KB on `27bb2a6`), which should be frozen.

## What broke, and what did not

The round added migrations without editing a historical one. The cross-tenant integration tests passed and neither reviewer found an RLS hole or an API returning another tenant's row. Ordinary player playback was not shown to have broken.

Required CI was green on `494373f`, the status-only commit above #69's merge `167d5ec`, whose [own run](https://github.com/tinnox-au/tinnox-cms/actions/runs/46577697632) was cancelled (run 46577712895). The [green run](https://github.com/tinnox-au/tinnox-cms/actions/runs/46577712895) started on 1 December 2026 at 15:42 Australia/Melbourne / 04:42 UTC. The next two pushes to `main` changed only `STATUS.md`. Both failed the required quality job at `npm run audit` ([run 46579925802](https://github.com/tinnox-au/tinnox-cms/actions/runs/46579925802), [run 46589039802](https://github.com/tinnox-au/tinnox-cms/actions/runs/46589039802)). A new `cross-spawn` advisory turned the gate red without a code change. #70 updated the dependency and CI was green again on `27bb2a6`.

**Confirmed, and fixed inside the round.** From the merge of #66 (`50edc99`, 30 November 2026 14:51 Australia/Melbourne) until #68 (`ed7c48f`, 1 December 00:06), about nine hours, a portal PATCH could write an untouched field back over a newer stored value. A re-read moved `saved` while the draft stayed, and the save compared against that live copy. Commit `05a9cbb` ("saves compare with editedFrom", 30 November 20:53) fixed it; it reached `main` only via #68. Every PATCH form now builds its body from the `editedFrom` the hook hands `save`; the hook had handed it since #66. See `apps/portal/src/hooks/useDraftSave.ts:415-430` on `27bb2a6`.

The overwrite window may have started earlier. Before #66, Alerts already diffed against `base`. The Details and Canvas save callbacks forwarded the whole submitted patch. For Canvas that included every canvas field and rotation. Details included only the name or description that differed from the displayed record (`1cc0295`, `screenDetail.ts:175-178`, `screenDetailCanvas.ts:62-68`, `useScreenDrafts.ts:230-240`). Whether those forms could overwrite a newer value in practice is **unverified pending runtime**. Deploy runs by manual `workflow_dispatch` from `main`. In Actions, the Deploy workflow's last run before the fix was 28 November 11:11 UTC, so it cut no release in that window; a release by hand outside Actions is not recorded.

**Intentional contract and deployment changes on `27bb2a6`.**

- Playlist, schedule and layout PUT now require `expectedUpdatedAt` (the PUT schemas `packages/contracts/src/playlist.ts:167`, `schedule.ts:181`, `layout.ts:103`; the version check is `lockAtVersion`, `document-version.ts:64-78`). An old portal tab gets HTTP 400 until it is reloaded, even for an uncontested edit. A genuinely stale edit is 409, which is desirable. POST is unchanged. Display, media and app saves stay PATCH.
- #37 shipped an empty approved SMTP-host list (`apps/api/src/config.ts:296`). With `SMTP_HOST` unset the API starts and production alert e-mail is off. With `NODE_ENV=production`, a configured relay outside that list prevents the API from starting. This was deliberate pending provider review. There is no evidence of a customer outage.

**Findings on `27bb2a6`.** Detail, suggested fixes and acceptance tests are in [fix-list.md](fix-list.md).

| ID | Severity | Title | Where (checked on `27bb2a6`) |
|---|---|---|---|
| PRA-01 | Medium | A first save or retry can erase a tag added since the dialog opened. The new notice says retrying is safe | `apps/portal/src/features/shared/TagsDialog.tsx:144`, `:241`, `apps/api/src/tags.ts:49`, `apps/portal/src/lib/writeFailure.ts:180` |
| PRA-02 | Low | Any lost response to the collecting poll loses the token once collection commits. The player shows a new code, but the comment and “Try again” point to the consumed one. Predates this round | `apps/api/src/routes/player.ts:367-369` |
| PRA-03 | Low | Failed sign-out and fallback can leave a live session with its cookie cleared. A double timeout gives 503 with `Retry-After: 2` (RES-41). A non-timeout rollback and failed fallback can give 500 “Try again” without `Retry-After` | `apps/api/src/routes/auth.ts:500-515` |
| PRA-04 | Low | An upload 503 `service_unavailable` is treated as an unknown outcome | `apps/portal/src/api/upload.ts:94` |
| PRA-05 | Low | The lint message still says `base` instead of `editedFrom`, and can teach the PATCH overwrite again | `scripts/eslint-rules/no-write-outside-draft-save.ts:74`, `no-write-outside-draft-save.test.ts:21` (existing pin to update) |
| PRA-06 | Medium | 103 entries fall overdue from 00:00 UTC on 27 February (11:00 Melbourne). On the same UTC clock, S6 turns the job red from 13 February and B15 from 22 February 2027. A residual's `reviewBy` may be set at most 90 days ahead | `docs/security/controls.json` (S6 at `:281`), `scripts/lib/controls-check.ts:981` |

**Outcomes.** The fixes reached `main` in [PR #78](https://github.com/tinnox-au/tinnox-cms/pull/78).

| ID | Reviewers | Our severity | Outcome |
|---|---|---|---|
| PRA-01 | Medium | Medium | Fixed in `apps/api/src/tags.ts` and the tags dialog: a save sends the tags to add and remove, applied under the item's lock |
| PRA-02 | Medium | Low | Fixed in `apps/player-web/src/app.ts` and the route comment: the player says it received no registration and asks for pairing with the new code |
| PRA-03 | Medium | Low | Fixed in `apps/api/src/routes/auth.ts`: the cookie is cleared once the session has ended |
| PRA-04 | Low | Low | Fixed in `apps/portal/src/api/upload.ts`: a stated API refusal is reported as refused |
| PRA-05 | Low | Low | Fixed in the lint message and its pinned test |
| PRA-06 | Medium | Medium | Fixed in `docs/security/controls.json`: the residuals of 26 February are reviewed by area on four dates |
| PRA-07 | Rollout check | Rollout check | Fixed in section 8.1 of `docs/security/operations-and-release-checklist.md` |
| PRA-08 | Rollout check | Rollout check | Fixed in section 8.1 of `docs/security/operations-and-release-checklist.md` |
| PRA-09 | Rollout check | Rollout check | Fixed in section 8.1 of `docs/security/operations-and-release-checklist.md` |

## Rollout traps

These are pre-release checks, not standing defects. See PRA-07 to PRA-09 in the fix list.

1. **Reload stale editor tabs** before using playlist, schedule or layout Save, and preserve unsaved drafts first. Those three PUTs now need `expectedUpdatedAt`. External clients that omit it must be updated.
2. **Preflight migration 0016** against a copy of real data before the release that stops the API. It takes `ACCESS EXCLUSIVE` on `member_invite`, `alert_recipient` and `media` until commit, scans each table twice, and aborts if existing rows fail the new constraints (`db/migrations/0016_twin_guards.sql:35-40`). `infra/deploy/release.sh:205-206` stops the API, then migrates; a failed migration leaves it down until a release succeeds.
3. **Keep `SMTP_HOST` unset** in production until `REVIEWED_SMTP_HOSTS` names an approved host (`docs/security/operations-and-release-checklist.md:368`). Run the staging check with `NODE_ENV=production` and a dummy `SMTP_HOST` to exercise the startup refusal.

## Focus and volume

On `27bb2a6`, the supplied classification in [refactor-metrics.md](refactor-metrics.md) sums `git diff --numstat <merge>^1 <merge>` over the 22 merges: **1,649 file touches across 787 distinct paths, +123,746 / −15,030 lines**. Tests and rules are **74.9%** of the lines added (74,491 + 18,177). Product work did not stop (screen deletion in #54, AWS and Cognito work, a Yodeck gap note), but by the end the priority was the proof registers. The next product priority named in the field report is unattended Pi player recovery after power cuts (CMS-42, `docs/yodeck-gap-analysis-2026-11-28.md:107`).

| Category | File touches | + lines | − lines | Net |
|---|---:|---:|---:|---:|
| Existing production code (REFACTOR-existing) | 538 | 13,080 | 8,357 | +4,723 |
| New production code (NEW-IMPL) | 64 | 6,362 | 0 | +6,362 |
| TESTS | 699 | 74,491 | 4,249 | +70,242 |
| RULES | 150 | 18,177 | 926 | +17,251 |
| DOCS | 130 | 9,913 | 1,007 | +8,906 |
| OTHER | 63 | 1,667 | 470 | +1,197 |
| LOCK/GENERATED | 5 | 56 | 21 | +35 |
| **Total** | **1,649** | **123,746** | **15,030** | **+108,716** |

DOCS includes 5,859 added lines in the JSON registers that the checks read. Of the TESTS additions, 20,122 are under `scripts/`, chiefly tests of lint rules and check tooling, including their Vitest setup and reporter. NEW-IMPL includes two test-only files, `packages/db/src/audit-fault.ts` and `packages/db/src/audit-rows.ts`.

| Group | PRs | File touches | + lines | − lines |
|---|---|---:|---:|---:|
| Guardrails | #36 | 109 | 11,093 | 712 |
| A | #37 | 120 | 9,716 | 562 |
| B | #38, #39 | 328 | 24,350 | 3,645 |
| C | #40 | 90 | 7,663 | 1,258 |
| D | #43, #45, #46, #56–#62 | 243 | 25,141 | 1,756 |
| E | #63–#68 | 592 | 31,748 | 6,535 |
| F | #69 | 167 | 14,035 | 562 |

Group D spent heavily but found real concurrency and player faults. Group F added 14,035 lines while its application and database production edits were comments; much of that is the registers and the adoption plan.

Grok also classified by where a file lives (runtime under `apps/*/src`, `packages/*/src` and `db/migrations`: reported +19,861 / −8,322). The review could not reproduce the additions. That is a different bucket rule from the table above and is not a disagreement about the 1,649 / +123,746 / −15,030 totals. Test-count floors also differ by cutoff: at #69 they were 6,137 unit, 983 component and 1,264 integration, with 216 expected end-to-end tests. On `27bb2a6` the component floor is 1,275, with 73 controls and 118 residuals, consistent with Grok's post-#70 figures.

## Stability and maintainability

**Stability is up.** A tenant statement off an org transaction no longer type-checks. An audit row for a successful change is written on that change's transaction. Another organisation's id on the operator routes is 404. A whole-document save from a stale tab is 409, not a silent replace. A lost `COMMIT` on a write is a named 500. A late heartbeat from a replaced registration can no longer overwrite the new player's status. Migration 0015 closes the revoke window where a sign-in during the wait survived. A merged migration whose bytes change fails CI.

**Maintainability is mixed.** The database boundary and one draft-save hook make a route easier to review and remove hand-rolled save flags. The cost of crossing those boundaries is worse: a new entity now also needs an upgrade entry, grant-catalogue changes, cross-org and commit-outcome cases, a `DRAFT_SAVE_CASES` row, page and dialog scans, and often a controls or shortcuts entry. `useDraftSave` is one state machine used from many sites, with `editedFrom` versus `base` versus `saved` that the type checker does not choose between. The registers fail the build for a paperwork miss as often as for a wrong save. Comments and the lint message already disagree with the code and the recipe in two places (PRA-02, PRA-05).

## Trim

Both reviewers asked to cut the same envelope, not the core. The trim list in [fix-list.md](fix-list.md) is:

1. The mutation, shortcut and controls registers on `27bb2a6`: 143 mutations and 64 shortcuts, 59 whose `acceptedBy` is `unowned` (nobody is recorded as accepting them). Stagger the shared `reviewBy` on the residual cluster. Freeze the 2,445-line, 821 KB adoption plan. Keep `controls.json` as a short register of things a test does not hold.
2. The power-set import blocks in `eslint.config.js` (`importBoundaryBlocks`, `:2382-2394`) and tests whose subject is the linter. Codex warned that collapsing to one block per facet can lose protections, because a later ESLint options object replaces an earlier one; the comment at `:2389-2392` says the same. Any trim has to keep a file on the block of exactly the facets it matches.
3. The three extra nightly full-stack end-to-end copies (`.github/workflows/e2e.yml:102-108`) until the single End-to-end job is a required check. Keep a pull-request browser journey and accessibility checks on pages that have custom widgets.

## Where the reviewers agreed or disagreed

**Agreed.** The verdict; no RLS hole found in review and green required CI on `494373f`; the PATCH overwrite window and its fix in `05a9cbb`; the three PUT contract change, the empty SMTP list, and migration 0016 as rollout traps; stability up and maintainability mixed; the volume (about three quarters of added lines are tests and rules) and that the registers had grown past what this prototype needs; the trim list above; RES-41 on sign-out. In [codex-cross.md](codex-cross.md), Codex accepted Grok's pairing-token finding and the misleading lint message, which Codex had missed.

**Disagreed, or emphasised differently.**

- Codex led with the three PUT incompatibility, the SMTP startup failure, and the new assurance that bulk-tag retries were safe as what the round broke. Grok led with the nine-hour PATCH overwrite and the pairing-token and lint issues seen on `27bb2a6`. The combined record treats all of those as real.
- Grok's first assessment did not call out the bulk-tag retry (PRA-01) or the upload 503 classification (PRA-04). Those stand on Codex's assessment and probe. Grok's written reply to that evidence is not on file.
- Grok suggested one ESLint import-restriction block per facet. Codex said that would drop protections where a file matches several blocks, because later options replace earlier ones. The configuration comment supports Codex. Trim that layer only with that constraint in mind.
- Residual and test-count figures differ by cutoff (#69 vs after #70), not by a dispute about the code. On `27bb2a6`, 102 residuals plus control B9.1 share `reviewBy: 2027-02-26` (103 dates in the file). The S6 object opens at `controls.json:274`. Codex's citation `:275` is the `id` line, and `reviewBy: 2027-02-12` is at `:281`.

## Files in this folder

| File | What it is |
|---|---|
| [README.md](README.md) | This record |
| [fix-list.md](fix-list.md) | Ordered fixes and the pre-release checklist for the dev agent |
| [codex-assessment.md](codex-assessment.md) | Codex's five-section assessment, copied unchanged |
| [grok-assessment.md](grok-assessment.md) | Grok's five-section assessment, copied unchanged |
| [codex-cross.md](codex-cross.md) | Codex's written reply after reading Grok, copied unchanged |
| [refactor-metrics.md](refactor-metrics.md) | Per-category and per-PR file and line counts, copied unchanged from the metrics source |
