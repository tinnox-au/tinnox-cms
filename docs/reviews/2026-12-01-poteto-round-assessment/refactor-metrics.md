# Poteto pyramid refactor: file and line metrics

Ground-truth counts from `git diff --numstat <merge>^1 <merge>` (and `--name-status -M`)
on each merge commit of `tinnox-au/tinnox-cms` as it stands on `origin/main`. This is
the first-parent view of the merge: the net change the pull request brought onto main.
Nothing in the repository was edited to produce these numbers.

Dates are in Australia/Melbourne time.

## Classification rules

A file is placed in the **first** bucket that matches, in this order:

1. **LOCK/GENERATED** — `package-lock.json`, snapshot files (`*.snap`), and `*.generated.ts`.
2. **DOCS** — anything under `docs/`, any `*.md` (including `README.md`, `AGENTS.md`,
   `tests/README.md`), and `.cursor/` (agent review notes).
3. **TESTS** — a test, spec, property-test or `*test-support*` file (`*.test.*`,
   `*.spec.*`, `*.property.test.*`, `*test-support*`); component/vitest setup
   modules named `*Tests.setup.*` (for example `apps/portal/src/componentTests.setup.ts`);
   test helpers such as `scripts/vitest-integration-*.ts`,
   `scripts/vitest-results-reporter.ts`, and `packages/db/src/testing.ts`; and
   other files under a `test/`, `tests/`, `e2e/`, `__tests__/` or `fixtures/`
   directory **except** the catalogue/snapshot guards and config files called
   out below. Tests of lint rules (for example `scripts/eslint-rules/*.test.ts`)
   count as TESTS, not RULES.
4. **RULES** — lint and CI gates, and catalogue / invariant / snapshot guards:
   - `eslint.config.js` and `scripts/eslint-rules/` (the rule implementations);
   - `scripts/check-*` and the check/lint helpers under `scripts/lib/` (names
     containing `check`, `lint`, `allowlist`, `inventory`, `rules`, plus the
     tightly coupled helpers `player-chart.ts`, `draft-save-map.ts`,
     `viewer-wording.ts`, `stylesheet-scan.ts`, `exact-pin.ts`, `workflow-yaml.ts`,
     `load-specifiers.ts`, `loopback-targets.ts`, `playwright-configs.ts`,
     `workspace-deps.ts`, `audit-check.ts`, `audit-row-scan.ts`);
   - `scripts/audit.ts` and `scripts/audit-exceptions.json`;
   - `.github/workflows/*`;
   - production invariant guards `packages/db/src/schema-invariants.ts` and
     `packages/db/src/audit-debt-guard.ts`;
   - catalogue snapshots under `packages/db/test/catalogue/` (for example
     `grants.json`, `never-mapped.ts`);
   - snapshot / allowlist inventories `tests/test-counts.json`,
     `tests/a11y-allowlist.json`, `tests/skip-allowlist.json`, and
     `db/upgrade-tests.json`.
5. **OTHER** — package manifests and tool config (`package.json`, `tsconfig*.json`,
   `vitest.config.ts`, Playwright configs, `.env.example`, `.gitignore`,
   `.gitattributes`, and so on), SQL migrations under `db/migrations/`,
   `infra/`, and remaining ops scripts under `scripts/` (migrate, seed, provision,
   secret scan, SQL helpers) plus `apps/*/scripts/` live-check tools.
6. **NEW-IMPL** — a production file (apps and packages source that did not match
   above) whose git status is **added** (`A`).
7. **REFACTOR-existing** — a production file that was **modified**, **deleted**,
   or **renamed** (`M`, `D`, `R`). Renames are counted against the new path;
   the old path is noted in the file list.

Line counts are the numstat added / deleted counts. Binary files (numstat `-`)
contribute to the file count but not to line totals. A file that appears in more
than one PR is counted in each PR (these are sequential merges, so the same path
can be touched again later).

Groups: **Guardrails** is PR #36 (the lint and CI foundation). **A** is #37,
**B** is #38–#39, **C** is #40, **D** is #43, #45, #46 and #56–#62, **E** is
#63–#68, **F** is #69 (CMS-34, the prose steps).


## Totals across all 22 PRs

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 538 | 13,080 | 8,357 | +4,723 |
| NEW-IMPL | 64 | 6,362 | 0 | +6,362 |
| TESTS | 699 | 74,491 | 4,249 | +70,242 |
| RULES | 150 | 18,177 | 926 | +17,251 |
| DOCS | 130 | 9,913 | 1,007 | +8,906 |
| OTHER | 63 | 1,667 | 470 | +1,197 |
| LOCK/GENERATED | 5 | 56 | 21 | +35 |
| **Total** | **1649** | **123,746** | **15,030** | **+108,716** |

These figures **sum the PRs**, so a path touched in two PRs is counted twice. That is the amount of work in this refactor series, not a unique-file inventory.

## Totals per group

| Group | PRs | Files | REFACTOR-existing | NEW-IMPL | TESTS | RULES | DOCS | OTHER | LOCK/GENERATED | + lines | − lines |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Guardrails** | #36 | 109 | 26 files, +251/−414 | 6 files, +374/−0 | 32 files, +5,112/−96 | 15 files, +3,732/−54 | 13 files, +1,476/−36 | 16 files, +138/−92 | 1 files, +10/−20 | 11,093 | 712 |
| **A** | #37 | 120 | 34 files, +761/−86 | 1 files, +23/−0 | 49 files, +6,210/−295 | 15 files, +2,327/−18 | 13 files, +352/−149 | 8 files, +43/−14 | — | 9,716 | 562 |
| **B** | #38, #39 | 328 | 81 files, +3,301/−1,754 | 23 files, +2,090/−0 | 164 files, +15,154/−1,290 | 26 files, +2,817/−144 | 20 files, +444/−174 | 13 files, +541/−282 | 1 files, +3/−1 | 24,350 | 3,645 |
| **C** | #40 | 90 | 30 files, +1,420/−1,000 | 4 files, +569/−0 | 40 files, +4,699/−109 | 3 files, +671/−29 | 10 files, +264/−107 | 3 files, +40/−13 | — | 7,663 | 1,258 |
| **D** | #43, #45, #46, #56, #57, #58, #59, #60, #61, #62 | 243 | 26 files, +478/−195 | 1 files, +114/−0 | 135 files, +20,934/−1,167 | 38 files, +2,916/−195 | 30 files, +501/−161 | 10 files, +155/−38 | 3 files, +43/−0 | 25,141 | 1,756 |
| **E** | #63, #64, #65, #66, #67, #68 | 592 | 309 files, +6,791/−4,898 | 29 files, +3,192/−0 | 189 files, +18,688/−978 | 33 files, +2,412/−443 | 28 files, +636/−206 | 4 files, +29/−10 | — | 31,748 | 6,535 |
| **F** | #69 | 167 | 32 files, +78/−10 | — | 90 files, +3,694/−314 | 20 files, +3,302/−43 | 16 files, +6,240/−174 | 9 files, +721/−21 | — | 14,035 | 562 |
| **All** | 22 PRs | 1649 | 538 files, +13,080/−8,357 | 64 files, +6,362/−0 | 699 files, +74,491/−4,249 | 150 files, +18,177/−926 | 130 files, +9,913/−1,007 | 63 files, +1,667/−470 | 5 files, +56/−21 | 123,746 | 15,030 |

### Group Guardrails

PRs: #36

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 26 | 251 | 414 | -163 |
| NEW-IMPL | 6 | 374 | 0 | +374 |
| TESTS | 32 | 5,112 | 96 | +5,016 |
| RULES | 15 | 3,732 | 54 | +3,678 |
| DOCS | 13 | 1,476 | 36 | +1,440 |
| OTHER | 16 | 138 | 92 | +46 |
| LOCK/GENERATED | 1 | 10 | 20 | -10 |
| **Total** | **109** | **11,093** | **712** | **+10,381** |

### Group A

PRs: #37

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 34 | 761 | 86 | +675 |
| NEW-IMPL | 1 | 23 | 0 | +23 |
| TESTS | 49 | 6,210 | 295 | +5,915 |
| RULES | 15 | 2,327 | 18 | +2,309 |
| DOCS | 13 | 352 | 149 | +203 |
| OTHER | 8 | 43 | 14 | +29 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **120** | **9,716** | **562** | **+9,154** |

### Group B

PRs: #38, #39

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 81 | 3,301 | 1,754 | +1,547 |
| NEW-IMPL | 23 | 2,090 | 0 | +2,090 |
| TESTS | 164 | 15,154 | 1,290 | +13,864 |
| RULES | 26 | 2,817 | 144 | +2,673 |
| DOCS | 20 | 444 | 174 | +270 |
| OTHER | 13 | 541 | 282 | +259 |
| LOCK/GENERATED | 1 | 3 | 1 | +2 |
| **Total** | **328** | **24,350** | **3,645** | **+20,705** |

### Group C

PRs: #40

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 30 | 1,420 | 1,000 | +420 |
| NEW-IMPL | 4 | 569 | 0 | +569 |
| TESTS | 40 | 4,699 | 109 | +4,590 |
| RULES | 3 | 671 | 29 | +642 |
| DOCS | 10 | 264 | 107 | +157 |
| OTHER | 3 | 40 | 13 | +27 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **90** | **7,663** | **1,258** | **+6,405** |

### Group D

PRs: #43, #45, #46, #56, #57, #58, #59, #60, #61, #62

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 26 | 478 | 195 | +283 |
| NEW-IMPL | 1 | 114 | 0 | +114 |
| TESTS | 135 | 20,934 | 1,167 | +19,767 |
| RULES | 38 | 2,916 | 195 | +2,721 |
| DOCS | 30 | 501 | 161 | +340 |
| OTHER | 10 | 155 | 38 | +117 |
| LOCK/GENERATED | 3 | 43 | 0 | +43 |
| **Total** | **243** | **25,141** | **1,756** | **+23,385** |

### Group E

PRs: #63, #64, #65, #66, #67, #68

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 309 | 6,791 | 4,898 | +1,893 |
| NEW-IMPL | 29 | 3,192 | 0 | +3,192 |
| TESTS | 189 | 18,688 | 978 | +17,710 |
| RULES | 33 | 2,412 | 443 | +1,969 |
| DOCS | 28 | 636 | 206 | +430 |
| OTHER | 4 | 29 | 10 | +19 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **592** | **31,748** | **6,535** | **+25,213** |

### Group F

PRs: #69

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 32 | 78 | 10 | +68 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 90 | 3,694 | 314 | +3,380 |
| RULES | 20 | 3,302 | 43 | +3,259 |
| DOCS | 16 | 6,240 | 174 | +6,066 |
| OTHER | 9 | 721 | 21 | +700 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **167** | **14,035** | **562** | **+13,473** |

## Per-PR metrics

| PR | Group | Merged (Melbourne) | Branch | Files | + lines | − lines |
| ---: | --- | --- | --- | ---: | ---: | ---: |
| [#36](#pr-36-refactor-poteto-pyramid-guardrails) | Guardrails | 2026-11-22 19:59:44 +1100 | `refactor/poteto-pyramid-guardrails` | 109 | 11,093 | 712 |
| [#37](#pr-37-refactor-poteto-pyramid-group-a-rest) | A | 2026-11-23 12:48:52 +1100 | `refactor/poteto-pyramid-group-a-rest` | 120 | 9,716 | 562 |
| [#38](#pr-38-refactor-poteto-pyramid-group-b) | B | 2026-11-24 15:31:59 +1100 | `refactor/poteto-pyramid-group-b` | 163 | 18,857 | 2,312 |
| [#39](#pr-39-refactor-poteto-pyramid-group-b-rest) | B | 2026-11-24 23:21:43 +1100 | `refactor/poteto-pyramid-group-b-rest` | 165 | 5,493 | 1,333 |
| [#40](#pr-40-refactor-poteto-pyramid-group-c) | C | 2026-11-25 09:03:26 +1100 | `refactor/poteto-pyramid-group-c` | 90 | 7,663 | 1,258 |
| [#43](#pr-43-refactor-poteto-pyramid-group-d) | D | 2026-11-25 17:24:42 +1100 | `refactor/poteto-pyramid-group-d` | 76 | 10,483 | 320 |
| [#45](#pr-45-refactor-poteto-pyramid-group-d-faults) | D | 2026-11-25 19:24:29 +1100 | `refactor/poteto-pyramid-group-d-faults` | 25 | 1,543 | 273 |
| [#46](#pr-46-refactor-poteto-pyramid-group-d-outcomes) | D | 2026-11-25 20:43:32 +1100 | `refactor/poteto-pyramid-group-d-outcomes` | 10 | 1,664 | 132 |
| [#56](#pr-56-refactor-poteto-pyramid-group-d-races) | D | 2026-11-29 02:42:26 +1100 | `refactor/poteto-pyramid-group-d-races` | 17 | 2,813 | 130 |
| [#57](#pr-57-refactor-poteto-pyramid-group-d-inventories) | D | 2026-11-29 05:11:52 +1100 | `refactor/poteto-pyramid-group-d-inventories` | 14 | 2,775 | 181 |
| [#58](#pr-58-refactor-poteto-pyramid-group-d-axe-manifest) | D | 2026-11-29 09:05:11 +1100 | `refactor/poteto-pyramid-group-d-axe-manifest` | 15 | 380 | 139 |
| [#59](#pr-59-refactor-poteto-pyramid-group-d-axe-rules) | D | 2026-11-29 10:16:06 +1100 | `refactor/poteto-pyramid-group-d-axe-rules` | 9 | 577 | 34 |
| [#60](#pr-60-refactor-poteto-pyramid-group-d-axe-component) | D | 2026-11-29 10:16:15 +1100 | `refactor/poteto-pyramid-group-d-axe-component` | 27 | 1,057 | 97 |
| [#61](#pr-61-refactor-poteto-pyramid-group-d-axe) | D | 2026-11-29 10:16:25 +1100 | `refactor/poteto-pyramid-group-d-axe` | 18 | 964 | 28 |
| [#62](#pr-62-refactor-poteto-pyramid-group-d-e2e-ci) | D | 2026-11-29 16:03:20 +1100 | `refactor/poteto-pyramid-group-d-e2e-ci` | 32 | 2,885 | 422 |
| [#63](#pr-63-refactor-poteto-pyramid-group-e) | E | 2026-11-30 00:58:38 +1100 | `refactor/poteto-pyramid-group-e` | 60 | 5,886 | 682 |
| [#64](#pr-64-refactor-poteto-pyramid-group-e-draft-save) | E | 2026-11-30 03:58:32 +1100 | `refactor/poteto-pyramid-group-e-draft-save` | 58 | 3,824 | 877 |
| [#65](#pr-65-refactor-poteto-pyramid-group-e-editors) | E | 2026-11-30 08:32:30 +1100 | `refactor/poteto-pyramid-group-e-editors` | 61 | 3,812 | 1,375 |
| [#66](#pr-66-refactor-poteto-pyramid-group-e-writes) | E | 2026-11-30 14:51:11 +1100 | `refactor/poteto-pyramid-group-e-writes` | 175 | 7,333 | 2,061 |
| [#67](#pr-67-refactor-poteto-pyramid-group-e-small) | E | 2026-11-30 20:09:40 +1100 | `refactor/poteto-pyramid-group-e-small` | 166 | 8,118 | 1,048 |
| [#68](#pr-68-refactor-poteto-pyramid-group-e-review-fixes) | E | 2026-12-01 00:06:05 +1100 | `refactor/poteto-pyramid-group-e-review-fixes` | 72 | 2,775 | 492 |
| [#69](#pr-69-refactor-poteto-pyramid-group-f) | F | 2026-12-01 15:42:40 +1100 | `refactor/poteto-pyramid-group-f` | 167 | 14,035 | 562 |

### PR #36: `refactor/poteto-pyramid-guardrails`

- **Group:** Guardrails
- **Merge commit:** `5627794428f9a7a067c754dee83a761e5f217835`
- **Merged:** 2026-11-22 19:59:44 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #36 from tinnox-au/refactor/poteto-pyramid-guardrails
- **Diff:** 109 files, +11,093 / −712

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 26 | 251 | 414 | -163 |
| NEW-IMPL | 6 | 374 | 0 | +374 |
| TESTS | 32 | 5,112 | 96 | +5,016 |
| RULES | 15 | 3,732 | 54 | +3,678 |
| DOCS | 13 | 1,476 | 36 | +1,440 |
| OTHER | 16 | 138 | 92 | +46 |
| LOCK/GENERATED | 1 | 10 | 20 | -10 |
| **Total** | **109** | **11,093** | **712** | **+10,381** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 10 | 2 | `apps/api/src/alerts.ts` |
| M | 2 | 1 | `apps/api/src/errors.ts` |
| M | 7 | 3 | `apps/api/src/logger.ts` |
| M | 4 | 1 | `apps/api/src/main.ts` |
| M | 3 | 2 | `apps/api/src/media/pipeline.ts` |
| M | 24 | 2 | `apps/api/src/publishing.ts` |
| M | 1 | 32 | `apps/api/src/routes/apps.ts` |
| M | 3 | 133 | `apps/api/src/routes/displays.ts` |
| M | 4 | 108 | `apps/api/src/routes/media.ts` |
| M | 3 | 3 | `apps/api/src/routes/overview.ts` |
| M | 6 | 1 | `apps/api/src/routes/player.ts` |
| M | 2 | 2 | `apps/api/src/routes/playlists.ts` |
| M | 3 | 25 | `apps/api/src/routes/push.ts` |
| M | 0 | 56 | `apps/api/src/routes/tags.ts` |
| M | 2 | 2 | `apps/media-worker/src/inspect.ts` |
| M | 6 | 1 | `apps/player-web/src/core/machine.ts` |
| M | 4 | 3 | `apps/player-web/src/platform/leader.ts` |
| M | 2 | 1 | `apps/player-web/sw/sw.ts` |
| M | 2 | 2 | `apps/portal/src/features/styleguide/ActionSections.tsx` |
| M | 3 | 3 | `apps/portal/src/features/styleguide/FormSections.tsx` |
| M | 44 | 1 | `apps/portal/src/lib/activity.ts` |
| M | 1 | 0 | `apps/portal/src/lib/screenDetail.ts` |
| M | 3 | 1 | `packages/db/src/constraints.ts` |
| M | 1 | 0 | `packages/db/src/index.ts` |
| M | 108 | 27 | `packages/db/src/migrate.ts` |
| M | 3 | 2 | `packages/db/src/pool.ts` |

<details><summary>NEW-IMPL: 6 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 36 | 0 | `apps/api/src/app-rows.ts` |
| A | 143 | 0 | `apps/api/src/display-state.ts` |
| A | 103 | 0 | `apps/api/src/media/rows.ts` |
| A | 16 | 0 | `apps/api/src/media/upload-name.ts` |
| A | 64 | 0 | `apps/api/src/tags.ts` |
| A | 12 | 0 | `packages/db/src/error-field.ts` |

</details>

<details><summary>TESTS: 32 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 74 | 1 | `apps/api/src/logger.test.ts` |
| M | 1 | 1 | `apps/api/src/security.test.ts` |
| M | 3 | 1 | `apps/api/test/player.integration.test.ts` |
| M | 4 | 0 | `apps/api/test/support.ts` |
| M | 2 | 0 | `apps/api/test/upload.integration.test.ts` |
| M | 1 | 1 | `apps/portal/src/features/playlists/editor/PlaylistEditor.test.tsx` |
| A | 138 | 0 | `packages/contracts/src/org-id.test.ts` |
| A | 49 | 0 | `packages/db/src/error-field.test.ts` |
| A | 89 | 0 | `packages/db/src/migrate.test.ts` |
| M | 65 | 3 | `packages/db/test/migrate.integration.test.ts` |
| M | 22 | 0 | `packages/db/test/rls.integration.test.ts` |
| M | 9 | 3 | `packages/db/test/support.ts` |
| M | 5 | 2 | `packages/domain/src/playlist.test.ts` |
| M | 37 | 1 | `scripts/lib/audit-check.test.ts` |
| A | 765 | 0 | `scripts/lib/banned-patterns-lint.test.ts` |
| A | 614 | 0 | `scripts/lib/docs-check.test.ts` |
| A | 120 | 0 | `scripts/lib/exact-pin.test.ts` |
| A | 539 | 0 | `scripts/lib/import-boundaries-lint.test.ts` |
| A | 56 | 0 | `scripts/lib/load-specifiers.test.ts` |
| A | 821 | 0 | `scripts/lib/migrations-check.test.ts` |
| A | 75 | 0 | `scripts/lib/playwright-configs.test.ts` |
| A | 222 | 0 | `scripts/lib/secret-scan-check.test.ts` |
| A | 328 | 0 | `scripts/lib/strictness-lint.test.ts` |
| A | 223 | 0 | `scripts/lib/test-hygiene-lint.test.ts` |
| A | 106 | 0 | `scripts/lib/test-inventory.test.ts` |
| A | 486 | 0 | `scripts/lib/workspace-deps.test.ts` |
| M | 1 | 1 | `tests/integration/credential-audit.test.ts` |
| M | 7 | 6 | `tests/integration/production-refusal.test.ts` |
| M | 56 | 73 | `tests/integration/provision-member.test.ts` |
| M | 1 | 1 | `tests/integration/reauth.test.ts` |
| A | 191 | 0 | `tests/integration/seed.test.ts` |
| M | 2 | 2 | `tests/integration/support.ts` |

</details>

<details><summary>RULES: 15 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 15 | 0 | `.github/workflows/ci.yml` |
| A | 66 | 0 | `db/upgrade-tests.json` |
| M | 1,088 | 49 | `eslint.config.js` |
| M | 5 | 5 | `scripts/audit.ts` |
| A | 116 | 0 | `scripts/check-docs.ts` |
| A | 26 | 0 | `scripts/check-migrations.ts` |
| M | 29 | 0 | `scripts/lib/audit-check.ts` |
| A | 733 | 0 | `scripts/lib/docs-check.ts` |
| A | 73 | 0 | `scripts/lib/exact-pin.ts` |
| A | 41 | 0 | `scripts/lib/load-specifiers.ts` |
| A | 875 | 0 | `scripts/lib/migrations-check.ts` |
| A | 42 | 0 | `scripts/lib/playwright-configs.ts` |
| A | 129 | 0 | `scripts/lib/secret-scan-check.ts` |
| A | 53 | 0 | `scripts/lib/test-inventory.ts` |
| A | 441 | 0 | `scripts/lib/workspace-deps.ts` |

</details>

<details><summary>DOCS: 13 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 5 | 5 | `.cursor/BUGBOT.md` |
| M | 5 | 5 | `AGENTS.md` |
| M | 4 | 4 | `README.md` |
| A | 1,428 | 0 | `docs/coding_guide/poteto_pyramid/adoption-plan.md` |
| M | 1 | 0 | `docs/decisions-2026-11.md` |
| M | 5 | 5 | `docs/dev-handoff.md` |
| M | 1 | 0 | `docs/portal-v2/stage-c-roles-decision.md` |
| M | 2 | 1 | `docs/portal-v2/stage-c.md` |
| M | 1 | 1 | `docs/prototype-m0.md` |
| M | 9 | 8 | `docs/security/control-matrix.md` |
| M | 9 | 3 | `docs/security/operations-and-release-checklist.md` |
| M | 4 | 2 | `docs/security/threat-model.md` |
| M | 2 | 2 | `tests/README.md` |

</details>

<details><summary>OTHER: 16 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `.env.example` |
| A | 3 | 0 | `.gitattributes` |
| M | 2 | 0 | `.gitignore` |
| M | 6 | 4 | `apps/api/package.json` |
| M | 1 | 0 | `apps/media-worker/package.json` |
| M | 2 | 1 | `infra/postgres/init/01-roles.sh` |
| M | 6 | 1 | `package.json` |
| M | 1 | 0 | `packages/contracts/tsconfig.json` |
| M | 1 | 2 | `packages/delivery/package.json` |
| M | 1 | 0 | `packages/domain/tsconfig.json` |
| M | 11 | 6 | `scripts/lib/idp.ts` |
| M | 10 | 28 | `scripts/lib/provision.ts` |
| M | 6 | 9 | `scripts/provision-member.ts` |
| M | 66 | 11 | `scripts/scan-secrets.mjs` |
| M | 19 | 25 | `scripts/seed.ts` |
| M | 2 | 4 | `tests/package.json` |

</details>

<details><summary>LOCK/GENERATED: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 10 | 20 | `package-lock.json` |

</details>

### PR #37: `refactor/poteto-pyramid-group-a-rest`

- **Group:** A
- **Merge commit:** `e4b8b335517d9e2ab5ece622d37b8bfcd397030c`
- **Merged:** 2026-11-23 12:48:52 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #37 from tinnox-au/refactor/poteto-pyramid-group-a-rest
- **Diff:** 120 files, +9,716 / −562

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 34 | 761 | 86 | +675 |
| NEW-IMPL | 1 | 23 | 0 | +23 |
| TESTS | 49 | 6,210 | 295 | +5,915 |
| RULES | 15 | 2,327 | 18 | +2,309 |
| DOCS | 13 | 352 | 149 | +203 |
| OTHER | 8 | 43 | 14 | +29 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **120** | **9,716** | **562** | **+9,154** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 29 | 6 | `apps/api/src/alerts-once.ts` |
| M | 17 | 10 | `apps/api/src/auth/permissions.ts` |
| M | 150 | 8 | `apps/api/src/config.ts` |
| M | 22 | 5 | `apps/api/src/main.ts` |
| M | 41 | 4 | `apps/api/src/routes/alert-recipients.ts` |
| M | 1 | 0 | `apps/portal/src/features/apps/AppEditor.tsx` |
| M | 7 | 0 | `apps/portal/src/features/apps/AppsPage.tsx` |
| M | 10 | 8 | `apps/portal/src/features/apps/DeleteAppDialog.tsx` |
| M | 1 | 0 | `apps/portal/src/features/displays/detail/ScreenDetail.tsx` |
| M | 1 | 1 | `apps/portal/src/features/displays/detail/WorkingHoursTab.tsx` |
| M | 1 | 0 | `apps/portal/src/features/displays/list/ScreensList.tsx` |
| M | 19 | 8 | `apps/portal/src/features/layouts/DeleteLayoutDialog.tsx` |
| M | 1 | 0 | `apps/portal/src/features/layouts/LayoutEditor.tsx` |
| M | 7 | 0 | `apps/portal/src/features/layouts/LayoutsPage.tsx` |
| M | 1 | 0 | `apps/portal/src/features/media/detail/useMediaDelete.tsx` |
| M | 22 | 1 | `apps/portal/src/features/media/library/FolderChips.tsx` |
| M | 9 | 1 | `apps/portal/src/features/media/library/FolderDialogs.tsx` |
| M | 1 | 0 | `apps/portal/src/features/media/library/MediaLibrary.tsx` |
| M | 1 | 0 | `apps/portal/src/features/playlists/editor/PlaylistEditor.tsx` |
| M | 2 | 2 | `apps/portal/src/features/push/PushDialog.tsx` |
| M | 19 | 8 | `apps/portal/src/features/schedules/DeleteScheduleDialog.tsx` |
| M | 1 | 0 | `apps/portal/src/features/schedules/ScheduleEditor.tsx` |
| M | 1 | 1 | `apps/portal/src/features/schedules/ScheduleEventRow.tsx` |
| M | 7 | 0 | `apps/portal/src/features/schedules/SchedulesPage.tsx` |
| M | 1 | 0 | `apps/portal/src/features/shared/index.ts` |
| M | 1 | 0 | `apps/portal/src/features/shared/useLeaveGuard.tsx` |
| M | 8 | 4 | `apps/portal/src/features/shared/useRowFocusReturn.ts` |
| M | 1 | 0 | `apps/portal/src/features/styleguide/ActionSections.tsx` |
| M | 1 | 0 | `apps/portal/src/features/users/UsersPage.tsx` |
| M | 8 | 3 | `apps/portal/src/ui/ConfirmDialog.tsx` |
| M | 18 | 8 | `apps/portal/src/ui/Dialog.tsx` |
| M | 1 | 1 | `apps/portal/src/ui/index.ts` |
| M | 68 | 2 | `packages/db/src/migrate.ts` |
| M | 283 | 5 | `packages/db/src/pool.ts` |

<details><summary>NEW-IMPL: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 23 | 0 | `apps/portal/src/features/shared/InUseList.tsx` |

</details>

<details><summary>TESTS: 49 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 52 | 0 | `apps/api/src/alerts.test.ts` |
| M | 326 | 13 | `apps/api/src/config.test.ts` |
| A | 6 | 0 | `apps/api/test/runtime-env.ts` |
| M | 16 | 3 | `apps/api/test/support.ts` |
| A | 29 | 0 | `apps/portal/src/componentTests.setup.test.tsx` |
| M | 6 | 0 | `apps/portal/src/componentTests.setup.ts` |
| A | 88 | 0 | `apps/portal/src/features/apps/AppsPage.test.tsx` |
| A | 109 | 0 | `apps/portal/src/features/layouts/LayoutsPage.test.tsx` |
| A | 121 | 0 | `apps/portal/src/features/media/library/MediaLibrary.test.tsx` |
| A | 107 | 0 | `apps/portal/src/features/schedules/SchedulesPage.test.tsx` |
| M | 4 | 1 | `apps/portal/src/features/settings/AlertsPage.test.tsx` |
| A | 130 | 0 | `apps/portal/src/features/shared/InUseList.test.tsx` |
| M | 15 | 1 | `apps/portal/src/hooks/useLoad.test.tsx` |
| M | 43 | 32 | `apps/portal/src/session/SessionContext.test.tsx` |
| A | 174 | 0 | `packages/db/src/pool.test.ts` |
| A | 290 | 0 | `packages/db/src/schema-invariants.test.ts` |
| A | 1,466 | 0 | `packages/db/test/catalogue.integration.test.ts` |
| M | 307 | 9 | `packages/db/test/migrate.integration.test.ts` |
| M | 5 | 4 | `packages/db/test/migration-0014.integration.test.ts` |
| M | 268 | 5 | `packages/db/test/rls.integration.test.ts` |
| M | 5 | 5 | `packages/db/test/sec.integration.test.ts` |
| M | 7 | 0 | `packages/db/test/support.ts` |
| M | 137 | 13 | `scripts/lib/banned-patterns-lint.test.ts` |
| M | 3 | 0 | `scripts/lib/import-boundaries-lint.test.ts` |
| A | 218 | 0 | `scripts/lib/loopback-targets.test.ts` |
| M | 44 | 0 | `scripts/lib/migrations-check.test.ts` |
| M | 186 | 8 | `scripts/lib/playwright-configs.test.ts` |
| M | 51 | 12 | `scripts/lib/test-inventory.test.ts` |
| A | 837 | 0 | `scripts/lib/test-results-check.test.ts` |
| A | 121 | 0 | `scripts/vitest-results-reporter.ts` |
| M | 7 | 4 | `tests/e2e/03-isolation.spec.ts` |
| M | 1 | 0 | `tests/e2e/09-schedules-portal.spec.ts` |
| M | 2 | 1 | `tests/e2e/11-accessibility.spec.ts` |
| M | 4 | 3 | `tests/e2e/12-layouts-portal.spec.ts` |
| M | 30 | 15 | `tests/e2e/14-roles.spec.ts` |
| M | 2 | 2 | `tests/e2e/15-alerts.spec.ts` |
| M | 5 | 2 | `tests/e2e/global-setup.ts` |
| M | 35 | 11 | `tests/e2e/global-teardown.ts` |
| M | 20 | 0 | `tests/e2e/support/operator.ts` |
| M | 18 | 0 | `tests/e2e/support/portal.ts` |
| M | 154 | 31 | `tests/e2e/support/stack.ts` |
| A | 10 | 0 | `tests/e2e/support/urls.ts` |
| A | 124 | 0 | `tests/integration/administrator-credential-refusal.test.ts` |
| M | 15 | 28 | `tests/integration/cross-org.test.ts` |
| M | 297 | 31 | `tests/integration/display-alerts.test.ts` |
| M | 33 | 58 | `tests/integration/production-refusal.test.ts` |
| M | 49 | 0 | `tests/integration/provision-member.test.ts` |
| A | 138 | 0 | `tests/integration/runtime-role-refusal.test.ts` |
| M | 95 | 3 | `tests/integration/support.ts` |

</details>

<details><summary>RULES: 15 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 26 | 1 | `.github/workflows/ci.yml` |
| M | 60 | 8 | `eslint.config.js` |
| A | 420 | 0 | `packages/db/src/schema-invariants.ts` |
| A | 287 | 0 | `packages/db/test/catalogue/grants.json` |
| A | 67 | 0 | `packages/db/test/catalogue/member-references.ts` |
| A | 377 | 0 | `packages/db/test/catalogue/null-passing-checks.ts` |
| A | 135 | 0 | `packages/db/test/catalogue/sec-functions.ts` |
| A | 55 | 0 | `scripts/check-test-results.ts` |
| A | 163 | 0 | `scripts/lib/loopback-targets.ts` |
| M | 28 | 2 | `scripts/lib/migrations-check.ts` |
| M | 186 | 3 | `scripts/lib/playwright-configs.ts` |
| M | 30 | 4 | `scripts/lib/test-inventory.ts` |
| A | 459 | 0 | `scripts/lib/test-results-check.ts` |
| A | 4 | 0 | `tests/skip-allowlist.json` |
| A | 30 | 0 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 13 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 2 | `.cursor/BUGBOT.md` |
| M | 2 | 2 | `AGENTS.md` |
| M | 2 | 0 | `README.md` |
| M | 16 | 4 | `apps/portal/src/features/shared/README.md` |
| M | 7 | 5 | `apps/portal/src/ui/README.md` |
| M | 246 | 123 | `docs/coding_guide/poteto_pyramid/adoption-plan.md` |
| M | 1 | 1 | `docs/decisions-2026-11.md` |
| M | 5 | 4 | `docs/dev-handoff.md` |
| M | 2 | 1 | `docs/portal-v2/stage-c-alerts.md` |
| M | 4 | 4 | `docs/security/control-matrix.md` |
| M | 11 | 3 | `docs/security/operations-and-release-checklist.md` |
| M | 11 | 0 | `docs/security/threat-model.md` |
| M | 43 | 0 | `tests/README.md` |

</details>

<details><summary>OTHER: 8 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 12 | 3 | `.env.example` |
| M | 5 | 4 | `apps/api/package.json` |
| M | 5 | 1 | `apps/api/vitest.config.ts` |
| M | 1 | 0 | `package.json` |
| M | 1 | 1 | `tests/package.json` |
| M | 11 | 3 | `tests/playwright.config.ts` |
| M | 3 | 1 | `tests/playwright.layout.config.ts` |
| M | 5 | 1 | `vitest.config.ts` |

</details>

### PR #38: `refactor/poteto-pyramid-group-b`

- **Group:** B
- **Merge commit:** `0d5f793c8a01909c37ab950cc7d53bdac3bb78d7`
- **Merged:** 2026-11-24 15:31:59 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #38 from tinnox-au/refactor/poteto-pyramid-group-b
- **Diff:** 163 files, +18,857 / −2,312

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 36 | 2,740 | 1,233 | +1,507 |
| NEW-IMPL | 14 | 1,582 | 0 | +1,582 |
| TESTS | 81 | 11,817 | 745 | +11,072 |
| RULES | 13 | 2,166 | 47 | +2,119 |
| DOCS | 10 | 123 | 37 | +86 |
| OTHER | 8 | 426 | 249 | +177 |
| LOCK/GENERATED | 1 | 3 | 1 | +2 |
| **Total** | **163** | **18,857** | **2,312** | **+16,545** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 33 | 14 | `apps/api/src/alerts.ts` |
| M | 9 | 1 | `apps/api/src/app.ts` |
| M | 23 | 24 | `apps/api/src/auth/permission-audit.ts` |
| M | 198 | 115 | `apps/api/src/auth/permissions.ts` |
| M | 16 | 19 | `apps/api/src/auth/session.ts` |
| M | 6 | 17 | `apps/api/src/db-helpers.ts` |
| M | 2 | 2 | `apps/api/src/display-state.ts` |
| M | 55 | 46 | `apps/api/src/media/pipeline.ts` |
| M | 2 | 2 | `apps/api/src/media/rows.ts` |
| M | 3 | 1 | `apps/api/src/media/serve.ts` |
| M | 90 | 75 | `apps/api/src/publishing.ts` |
| M | 55 | 47 | `apps/api/src/routes/alert-recipients.ts` |
| M | 45 | 38 | `apps/api/src/routes/apps.ts` |
| M | 9 | 9 | `apps/api/src/routes/audit.ts` |
| M | 104 | 78 | `apps/api/src/routes/auth.ts` |
| M | 152 | 126 | `apps/api/src/routes/displays.ts` |
| M | 43 | 36 | `apps/api/src/routes/folders.ts` |
| M | 44 | 35 | `apps/api/src/routes/layouts.ts` |
| M | 101 | 79 | `apps/api/src/routes/media.ts` |
| M | 108 | 81 | `apps/api/src/routes/members.ts` |
| M | 2 | 1 | `apps/api/src/routes/ops.ts` |
| M | 2 | 2 | `apps/api/src/routes/overview.ts` |
| M | 122 | 68 | `apps/api/src/routes/player.ts` |
| M | 117 | 76 | `apps/api/src/routes/playlists.ts` |
| M | 42 | 27 | `apps/api/src/routes/push.ts` |
| M | 44 | 37 | `apps/api/src/routes/schedules.ts` |
| M | 43 | 36 | `apps/api/src/routes/tags.ts` |
| M | 9 | 5 | `apps/api/src/tags.ts` |
| M | 0 | 8 | `apps/portal/src/lib/activity.ts` |
| M | 577 | 3 | `packages/contracts/src/audit.ts` |
| M | 69 | 3 | `packages/db/src/index.ts` |
| M | 10 | 8 | `packages/db/src/members.ts` |
| M | 94 | 1 | `packages/db/src/migrate.ts` |
| M | 11 | 1 | `packages/db/src/pool.ts` |
| M | 225 | 78 | `packages/db/src/sec.ts` |
| M | 275 | 34 | `packages/db/src/tx.ts` |

<details><summary>NEW-IMPL: 14 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 87 | 0 | `apps/api/src/auth/device.ts` |
| A | 55 | 0 | `apps/api/src/auth/refusal.ts` |
| A | 48 | 0 | `apps/api/src/jobs.ts` |
| A | 402 | 0 | `apps/api/src/route-audit.ts` |
| A | 126 | 0 | `packages/db/src/audit-fault.ts` |
| A | 23 | 0 | `packages/db/src/audit-note.ts` |
| A | 88 | 0 | `packages/db/src/audit-rows.ts` |
| A | 415 | 0 | `packages/db/src/change.ts` |
| A | 175 | 0 | `packages/db/src/definer.ts` |
| A | 36 | 0 | `packages/db/src/org-id.ts` |
| A | 30 | 0 | `packages/db/src/pre-org.ts` |
| A | 41 | 0 | `packages/db/src/sql-audit.ts` |
| A | 41 | 0 | `packages/db/src/sql.ts` |
| A | 15 | 0 | `packages/db/src/tx-pool.ts` |

</details>

<details><summary>TESTS: 81 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 193 | 0 | `apps/api/src/auth/device.test.ts` |
| M | 25 | 3 | `apps/api/src/auth/permissions.test.ts` |
| A | 211 | 0 | `apps/api/src/auth/refusal.test.ts` |
| D | 0 | 59 | `apps/api/src/auth/write-guard.test.ts` |
| A | 228 | 0 | `apps/api/src/auth/write-permit.test.ts` |
| A | 90 | 0 | `apps/api/src/change.test-support.ts` |
| A | 183 | 0 | `apps/api/src/jobs.test.ts` |
| A | 125 | 0 | `apps/api/src/org-from-request.test.ts` |
| A | 98 | 0 | `apps/api/src/read-handles.test.ts` |
| A | 360 | 0 | `apps/api/src/route-audit.test.ts` |
| M | 7 | 2 | `apps/api/test/audit-trail.integration.test.ts` |
| M | 1 | 1 | `apps/api/test/global-setup.ts` |
| M | 12 | 8 | `apps/api/test/library.integration.test.ts` |
| M | 14 | 9 | `apps/api/test/members.integration.test.ts` |
| A | 89 | 0 | `apps/api/test/ops.integration.test.ts` |
| M | 1 | 1 | `apps/api/test/playlists.integration.test.ts` |
| M | 1 | 1 | `apps/api/test/publish.integration.test.ts` |
| M | 57 | 26 | `apps/api/test/push.integration.test.ts` |
| M | 12 | 3 | `apps/api/test/roles.integration.test.ts` |
| M | 1 | 1 | `apps/api/test/schedules.integration.test.ts` |
| M | 93 | 18 | `apps/api/test/support.ts` |
| M | 6 | 4 | `apps/api/test/upload.integration.test.ts` |
| A | 94 | 0 | `packages/contracts/src/audit.test.ts` |
| M | 1 | 1 | `packages/contracts/src/portal-v2.test.ts` |
| A | 205 | 0 | `packages/db/src/audit-debt-guard.test.ts` |
| A | 891 | 0 | `packages/db/src/change.test.ts` |
| A | 252 | 0 | `packages/db/src/entries.test.ts` |
| A | 60 | 0 | `packages/db/src/org-id.test.ts` |
| M | 26 | 0 | `packages/db/src/pool.test.ts` |
| A | 426 | 0 | `packages/db/src/sec.test.ts` |
| A | 66 | 0 | `packages/db/src/sql.test.ts` |
| A | 59 | 0 | `packages/db/src/testing.ts` |
| M | 520 | 10 | `packages/db/src/tx.test.ts` |
| A | 671 | 0 | `packages/db/test/audit-debt-guard.integration.test.ts` |
| M | 16 | 3 | `packages/db/test/catalogue.integration.test.ts` |
| A | 576 | 0 | `packages/db/test/change.integration.test.ts` |
| A | 206 | 0 | `packages/db/test/definer.integration.test.ts` |
| M | 1 | 1 | `packages/db/test/migrate.integration.test.ts` |
| M | 7 | 11 | `packages/db/test/migration-0005.integration.test.ts` |
| M | 68 | 21 | `packages/db/test/migration-0012.integration.test.ts` |
| M | 53 | 36 | `packages/db/test/migration-0013.integration.test.ts` |
| M | 4 | 11 | `packages/db/test/migration-0014.integration.test.ts` |
| M | 10 | 10 | `packages/db/test/portal-v2.integration.test.ts` |
| M | 36 | 28 | `packages/db/test/rls.integration.test.ts` |
| M | 497 | 235 | `packages/db/test/sec.integration.test.ts` |
| M | 5 | 4 | `packages/db/test/stage-b-apps.integration.test.ts` |
| M | 8 | 13 | `packages/db/test/stage-b-layouts.integration.test.ts` |
| M | 8 | 13 | `packages/db/test/stage-b-schedules.integration.test.ts` |
| M | 3 | 2 | `packages/db/test/stage-b.integration.test.ts` |
| M | 19 | 6 | `packages/db/test/support.ts` |
| A | 131 | 0 | `scripts/eslint-rules/index.test.ts` |
| A | 148 | 0 | `scripts/eslint-rules/no-legacy-transaction.test.ts` |
| A | 351 | 0 | `scripts/eslint-rules/no-nested-transaction.test.ts` |
| A | 217 | 0 | `scripts/eslint-rules/no-query-off-transaction.test.ts` |
| A | 131 | 0 | `scripts/eslint-rules/no-raw-audit-insert.test.ts` |
| A | 235 | 0 | `scripts/eslint-rules/sql-fragments.test.ts` |
| A | 149 | 0 | `scripts/lib/audit-row-scan.test.ts` |
| M | 1 | 0 | `scripts/lib/banned-patterns-lint.test.ts` |
| A | 856 | 0 | `scripts/lib/db-access-lint.test.ts` |
| M | 98 | 2 | `scripts/lib/import-boundaries-lint.test.ts` |
| A | 737 | 0 | `scripts/lib/legacy-transaction-lint.test.ts` |
| A | 87 | 0 | `scripts/lib/nested-transaction-lint.test.ts` |
| M | 31 | 1 | `scripts/lib/provision.test.ts` |
| M | 221 | 0 | `scripts/lib/strictness-lint.test.ts` |
| M | 1 | 0 | `scripts/lib/test-hygiene-lint.test.ts` |
| M | 3 | 0 | `scripts/lib/workspace-deps.test.ts` |
| A | 73 | 0 | `scripts/vitest-integration-file-setup.ts` |
| M | 7 | 2 | `scripts/vitest-integration-setup.ts` |
| M | 1 | 1 | `tests/e2e/support/database.ts` |
| A | 1,146 | 0 | `tests/integration/audit-failure.test.ts` |
| M | 1 | 1 | `tests/integration/backup-restore-check.test.ts` |
| M | 127 | 30 | `tests/integration/credential-audit.test.ts` |
| M | 1 | 1 | `tests/integration/cross-org.test.ts` |
| M | 15 | 7 | `tests/integration/display-alerts.test.ts` |
| M | 3 | 2 | `tests/integration/migration-backfill.test.ts` |
| M | 51 | 0 | `tests/integration/pairing-and-credentials.test.ts` |
| M | 351 | 138 | `tests/integration/provision-member.test.ts` |
| M | 6 | 3 | `tests/integration/reauth.test.ts` |
| M | 24 | 12 | `tests/integration/seed.test.ts` |
| M | 17 | 3 | `tests/integration/support.ts` |
| M | 2 | 1 | `tests/integration/suspect-registrations.test.ts` |

</details>

<details><summary>RULES: 13 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 666 | 43 | `eslint.config.js` |
| A | 609 | 0 | `packages/db/src/audit-debt-guard.ts` |
| A | 19 | 0 | `scripts/eslint-rules/create-rule.ts` |
| A | 22 | 0 | `scripts/eslint-rules/index.ts` |
| A | 100 | 0 | `scripts/eslint-rules/no-legacy-transaction.ts` |
| A | 246 | 0 | `scripts/eslint-rules/no-nested-transaction.ts` |
| A | 113 | 0 | `scripts/eslint-rules/no-query-off-transaction.ts` |
| A | 102 | 0 | `scripts/eslint-rules/no-raw-audit-insert.ts` |
| A | 157 | 0 | `scripts/eslint-rules/sql-fragments.ts` |
| A | 49 | 0 | `scripts/eslint-rules/typed.ts` |
| A | 79 | 0 | `scripts/lib/audit-row-scan.ts` |
| M | 1 | 1 | `scripts/lib/migrations-check.ts` |
| M | 3 | 3 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 10 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 4 | `.cursor/BUGBOT.md` |
| M | 4 | 4 | `AGENTS.md` |
| M | 1 | 1 | `README.md` |
| M | 39 | 14 | `docs/dev-handoff.md` |
| M | 1 | 1 | `docs/manual-test-plan.md` |
| M | 2 | 2 | `docs/portal-v2/stage-c.md` |
| M | 1 | 1 | `docs/prototype-m0.md` |
| M | 6 | 6 | `docs/security/control-matrix.md` |
| M | 6 | 4 | `docs/security/threat-model.md` |
| M | 59 | 0 | `tests/README.md` |

</details>

<details><summary>OTHER: 8 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 0 | `apps/api/vitest.config.ts` |
| M | 3 | 2 | `package.json` |
| M | 4 | 1 | `packages/db/package.json` |
| M | 382 | 209 | `scripts/lib/provision.ts` |
| M | 1 | 1 | `scripts/migrate.ts` |
| M | 4 | 26 | `scripts/provision-member.ts` |
| M | 25 | 10 | `scripts/seed.ts` |
| M | 3 | 0 | `vitest.config.ts` |

</details>

<details><summary>LOCK/GENERATED: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 3 | 1 | `package-lock.json` |

</details>

### PR #39: `refactor/poteto-pyramid-group-b-rest`

- **Group:** B
- **Merge commit:** `39ac8c4adeb765665f1ea318ead06db5b9d9c335`
- **Merged:** 2026-11-24 23:21:43 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #39 from tinnox-au/refactor/poteto-pyramid-group-b-rest
- **Diff:** 165 files, +5,493 / −1,333

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 45 | 561 | 521 | +40 |
| NEW-IMPL | 9 | 508 | 0 | +508 |
| TESTS | 83 | 3,337 | 545 | +2,792 |
| RULES | 13 | 651 | 97 | +554 |
| DOCS | 10 | 321 | 137 | +184 |
| OTHER | 5 | 115 | 33 | +82 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **165** | **5,493** | **1,333** | **+4,160** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 10 | 5 | `apps/api/src/alerts-once.ts` |
| M | 46 | 80 | `apps/api/src/alerts.ts` |
| M | 2 | 2 | `apps/api/src/auth/device.ts` |
| M | 5 | 2 | `apps/api/src/auth/permission-audit.ts` |
| M | 6 | 9 | `apps/api/src/auth/permissions.ts` |
| M | 1 | 1 | `apps/api/src/auth/refusal.ts` |
| M | 4 | 3 | `apps/api/src/auth/session.ts` |
| M | 8 | 8 | `apps/api/src/config.ts` |
| M | 6 | 2 | `apps/api/src/context.ts` |
| M | 3 | 3 | `apps/api/src/housekeeping.ts` |
| M | 3 | 3 | `apps/api/src/jobs.ts` |
| M | 2 | 1 | `apps/api/src/mail.ts` |
| M | 14 | 9 | `apps/api/src/main.ts` |
| M | 32 | 40 | `apps/api/src/media/pipeline.ts` |
| M | 7 | 4 | `apps/api/src/publishing.ts` |
| M | 3 | 3 | `apps/api/src/route-audit.ts` |
| M | 50 | 30 | `apps/api/src/routes/alert-recipients.ts` |
| M | 3 | 3 | `apps/api/src/routes/apps.ts` |
| M | 1 | 1 | `apps/api/src/routes/audit.ts` |
| M | 9 | 9 | `apps/api/src/routes/auth.ts` |
| M | 6 | 6 | `apps/api/src/routes/displays.ts` |
| M | 38 | 22 | `apps/api/src/routes/folders.ts` |
| M | 3 | 3 | `apps/api/src/routes/layouts.ts` |
| M | 64 | 57 | `apps/api/src/routes/media.ts` |
| M | 58 | 42 | `apps/api/src/routes/members.ts` |
| M | 1 | 1 | `apps/api/src/routes/ops.ts` |
| M | 2 | 2 | `apps/api/src/routes/overview.ts` |
| M | 18 | 13 | `apps/api/src/routes/player.ts` |
| M | 3 | 3 | `apps/api/src/routes/playlists.ts` |
| M | 3 | 3 | `apps/api/src/routes/push.ts` |
| M | 3 | 3 | `apps/api/src/routes/schedules.ts` |
| M | 39 | 23 | `apps/api/src/routes/tags.ts` |
| M | 6 | 7 | `apps/media-worker/src/main.ts` |
| M | 9 | 10 | `packages/contracts/src/audit.ts` |
| M | 1 | 0 | `packages/contracts/src/index.ts` |
| M | 13 | 6 | `packages/db/src/change.ts` |
| M | 22 | 1 | `packages/db/src/index.ts` |
| M | 9 | 3 | `packages/db/src/migrate.ts` |
| M | 3 | 40 | `packages/db/src/pool.ts` |
| M | 20 | 12 | `packages/db/src/sec.ts` |
| M | 11 | 38 | `packages/db/src/tx.ts` |
| M | 2 | 1 | `packages/domain/src/layout.ts` |
| M | 6 | 2 | `packages/domain/src/manifest.ts` |
| M | 2 | 1 | `packages/domain/src/schedule.ts` |
| M | 4 | 4 | `packages/domain/src/sources.ts` |

<details><summary>NEW-IMPL: 9 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 58 | 0 | `apps/api/src/media/exchange-file.ts` |
| A | 36 | 0 | `apps/media-worker/src/exchange-file.ts` |
| A | 40 | 0 | `packages/contracts/src/loopback.ts` |
| A | 71 | 0 | `packages/db/src/counted-limit.ts` |
| A | 111 | 0 | `packages/db/src/database.ts` |
| A | 27 | 0 | `packages/db/src/listing.ts` |
| A | 40 | 0 | `packages/db/src/nesting.ts` |
| A | 105 | 0 | `packages/db/src/session-lock.ts` |
| A | 20 | 0 | `packages/domain/src/planned.ts` |

</details>

<details><summary>TESTS: 83 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 5 | 4 | `apps/api/src/auth/device.test.ts` |
| M | 2 | 2 | `apps/api/src/auth/refusal.test.ts` |
| M | 11 | 7 | `apps/api/src/auth/write-permit.test.ts` |
| M | 5 | 3 | `apps/api/src/change.test-support.ts` |
| M | 16 | 0 | `apps/api/src/config.test.ts` |
| A | 26 | 0 | `apps/api/src/context.test.ts` |
| M | 25 | 22 | `apps/api/src/jobs.test.ts` |
| M | 11 | 0 | `apps/api/src/mail.test.ts` |
| A | 62 | 0 | `apps/api/src/media/exchange-file.test.ts` |
| M | 22 | 22 | `apps/api/src/org-from-request.test.ts` |
| A | 50 | 0 | `apps/api/src/planned-publication.test.ts` |
| M | 10 | 10 | `apps/api/src/read-handles.test.ts` |
| M | 2 | 2 | `apps/api/src/route-audit.test.ts` |
| M | 1 | 1 | `apps/api/test/abuse.integration.test.ts` |
| A | 250 | 0 | `apps/api/test/counted-limits.integration.test.ts` |
| M | 2 | 2 | `apps/api/test/members.integration.test.ts` |
| M | 2 | 2 | `apps/api/test/ops.integration.test.ts` |
| M | 9 | 21 | `apps/api/test/push.integration.test.ts` |
| M | 1 | 1 | `apps/api/test/roles.integration.test.ts` |
| M | 35 | 14 | `apps/api/test/support.ts` |
| M | 5 | 5 | `apps/api/test/upload.integration.test.ts` |
| A | 44 | 0 | `apps/media-worker/src/exchange-file.test.ts` |
| M | 1 | 1 | `packages/contracts/src/audit.test.ts` |
| A | 56 | 0 | `packages/contracts/src/loopback.test.ts` |
| M | 3 | 3 | `packages/db/src/audit-debt-guard.test.ts` |
| M | 100 | 74 | `packages/db/src/change.test.ts` |
| A | 135 | 0 | `packages/db/src/counted-limit.test.ts` |
| A | 102 | 0 | `packages/db/src/database.test.ts` |
| M | 38 | 3 | `packages/db/src/entries.test.ts` |
| A | 36 | 0 | `packages/db/src/listing.test.ts` |
| M | 0 | 26 | `packages/db/src/pool.test.ts` |
| M | 25 | 21 | `packages/db/src/sec.test.ts` |
| A | 146 | 0 | `packages/db/src/session-lock.test.ts` |
| M | 121 | 1 | `packages/db/src/testing.ts` |
| M | 15 | 13 | `packages/db/src/tx.test.ts` |
| M | 29 | 26 | `packages/db/test/audit-debt-guard.integration.test.ts` |
| M | 1 | 2 | `packages/db/test/catalogue.integration.test.ts` |
| M | 40 | 30 | `packages/db/test/change.integration.test.ts` |
| A | 63 | 0 | `packages/db/test/counted-limit.integration.test.ts` |
| M | 2 | 2 | `packages/db/test/definer.integration.test.ts` |
| M | 2 | 2 | `packages/db/test/migration-0005.integration.test.ts` |
| M | 8 | 3 | `packages/db/test/migration-0012.integration.test.ts` |
| M | 2 | 3 | `packages/db/test/migration-0013.integration.test.ts` |
| M | 4 | 4 | `packages/db/test/migration-0014.integration.test.ts` |
| A | 336 | 0 | `packages/db/test/migration-0015.integration.test.ts` |
| M | 2 | 19 | `packages/db/test/portal-v2.integration.test.ts` |
| M | 13 | 6 | `packages/db/test/rls.integration.test.ts` |
| M | 48 | 12 | `packages/db/test/sec.integration.test.ts` |
| A | 185 | 0 | `packages/db/test/session-lock.integration.test.ts` |
| M | 2 | 2 | `packages/db/test/stage-b-apps.integration.test.ts` |
| M | 2 | 2 | `packages/db/test/stage-b-layouts.integration.test.ts` |
| M | 2 | 2 | `packages/db/test/stage-b-schedules.integration.test.ts` |
| M | 1 | 2 | `packages/db/test/stage-b.integration.test.ts` |
| M | 5 | 35 | `packages/db/test/support.ts` |
| M | 8 | 3 | `packages/domain/src/layout.test.ts` |
| M | 7 | 3 | `packages/domain/src/push.test.ts` |
| M | 7 | 3 | `packages/domain/src/schedule.test.ts` |
| A | 188 | 0 | `scripts/eslint-rules/exchange-files.test.ts` |
| M | 1 | 1 | `scripts/eslint-rules/index.test.ts` |
| M | 1 | 1 | `scripts/eslint-rules/no-legacy-transaction.test.ts` |
| M | 31 | 0 | `scripts/eslint-rules/no-nested-transaction.test.ts` |
| M | 10 | 4 | `scripts/eslint-rules/no-query-off-transaction.test.ts` |
| M | 9 | 1 | `scripts/eslint-rules/no-raw-audit-insert.test.ts` |
| M | 21 | 0 | `scripts/eslint-rules/sql-fragments.test.ts` |
| A | 71 | 0 | `scripts/lib/audit-exemptions.test.ts` |
| M | 79 | 0 | `scripts/lib/banned-patterns-lint.test.ts` |
| M | 394 | 32 | `scripts/lib/db-access-lint.test.ts` |
| A | 66 | 0 | `scripts/lib/exchange-files-lint.test.ts` |
| M | 5 | 1 | `scripts/lib/import-boundaries-lint.test.ts` |
| M | 11 | 7 | `scripts/lib/legacy-transaction-lint.test.ts` |
| M | 48 | 18 | `scripts/lib/loopback-targets.test.ts` |
| M | 73 | 1 | `scripts/lib/strictness-lint.test.ts` |
| M | 2 | 1 | `tests/e2e/05-hardening.spec.ts` |
| M | 3 | 1 | `tests/e2e/11-accessibility.spec.ts` |
| M | 1 | 1 | `tests/e2e/15-alerts.spec.ts` |
| M | 2 | 1 | `tests/e2e/support/portal.ts` |
| M | 21 | 13 | `tests/integration/credential-audit.test.ts` |
| M | 6 | 16 | `tests/integration/display-alerts.test.ts` |
| M | 1 | 1 | `tests/integration/pairing-and-credentials.test.ts` |
| M | 23 | 19 | `tests/integration/provision-member.test.ts` |
| M | 51 | 0 | `tests/integration/reauth.test.ts` |
| M | 1 | 1 | `tests/integration/seed.test.ts` |
| M | 75 | 4 | `tests/integration/session-revoke-all.test.ts` |

</details>

<details><summary>RULES: 13 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 0 | `db/upgrade-tests.json` |
| M | 341 | 55 | `eslint.config.js` |
| M | 6 | 6 | `packages/db/src/audit-debt-guard.ts` |
| M | 2 | 2 | `packages/db/test/catalogue/grants.json` |
| A | 220 | 0 | `scripts/eslint-rules/exchange-files.ts` |
| M | 2 | 0 | `scripts/eslint-rules/index.ts` |
| M | 1 | 1 | `scripts/eslint-rules/no-legacy-transaction.ts` |
| M | 19 | 4 | `scripts/eslint-rules/no-nested-transaction.ts` |
| M | 13 | 5 | `scripts/eslint-rules/no-query-off-transaction.ts` |
| M | 5 | 4 | `scripts/eslint-rules/no-raw-audit-insert.ts` |
| M | 34 | 4 | `scripts/eslint-rules/sql-fragments.ts` |
| M | 1 | 13 | `scripts/lib/loopback-targets.ts` |
| M | 3 | 3 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 10 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 4 | `.cursor/BUGBOT.md` |
| M | 4 | 4 | `AGENTS.md` |
| M | 1 | 1 | `README.md` |
| M | 280 | 103 | `docs/coding_guide/poteto_pyramid/adoption-plan.md` |
| M | 1 | 1 | `docs/decisions-2026-11.md` |
| M | 22 | 17 | `docs/dev-handoff.md` |
| M | 4 | 2 | `docs/portal-v2/stage-c.md` |
| M | 2 | 2 | `docs/security/control-matrix.md` |
| M | 1 | 1 | `docs/security/operations-and-release-checklist.md` |
| M | 2 | 2 | `tests/README.md` |

</details>

<details><summary>OTHER: 5 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 3 | `apps/api/vitest.config.ts` |
| A | 84 | 0 | `db/migrations/0015_session_revoke_locks_first.sql` |
| M | 2 | 2 | `scripts/lib/provision.ts` |
| M | 24 | 27 | `scripts/revoke-subject-sessions.sql` |
| M | 1 | 1 | `scripts/seed.ts` |

</details>

### PR #40: `refactor/poteto-pyramid-group-c`

- **Group:** C
- **Merge commit:** `66d7dfdb708ae763d2267c8f7c60265bec4005a1`
- **Merged:** 2026-11-25 09:03:26 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #40 from tinnox-au/refactor/poteto-pyramid-group-c
- **Diff:** 90 files, +7,663 / −1,258

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 30 | 1,420 | 1,000 | +420 |
| NEW-IMPL | 4 | 569 | 0 | +569 |
| TESTS | 40 | 4,699 | 109 | +4,590 |
| RULES | 3 | 671 | 29 | +642 |
| DOCS | 10 | 264 | 107 | +157 |
| OTHER | 3 | 40 | 13 | +27 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **90** | **7,663** | **1,258** | **+6,405** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 28 | 9 | `apps/api/src/alerts.ts` |
| M | 1 | 1 | `apps/api/src/app.ts` |
| M | 24 | 10 | `apps/api/src/auth/permission-audit.ts` |
| M | 83 | 43 | `apps/api/src/auth/permissions.ts` |
| M | 24 | 14 | `apps/api/src/auth/session.ts` |
| M | 72 | 11 | `apps/api/src/errors.ts` |
| M | 62 | 56 | `apps/api/src/media/pipeline.ts` |
| M | 3 | 8 | `apps/api/src/media/serve.ts` |
| M | 87 | 3 | `apps/api/src/publishing.ts` |
| M | 20 | 6 | `apps/api/src/routes/alert-recipients.ts` |
| M | 19 | 20 | `apps/api/src/routes/apps.ts` |
| M | 2 | 1 | `apps/api/src/routes/audit.ts` |
| M | 13 | 6 | `apps/api/src/routes/auth.ts` |
| M | 33 | 49 | `apps/api/src/routes/displays.ts` |
| M | 21 | 34 | `apps/api/src/routes/folders.ts` |
| M | 46 | 41 | `apps/api/src/routes/layouts.ts` |
| M | 149 | 147 | `apps/api/src/routes/media.ts` |
| M | 98 | 97 | `apps/api/src/routes/members.ts` |
| M | 16 | 29 | `apps/api/src/routes/player.ts` |
| M | 139 | 157 | `apps/api/src/routes/playlists.ts` |
| M | 93 | 96 | `apps/api/src/routes/push.ts` |
| M | 50 | 45 | `apps/api/src/routes/schedules.ts` |
| M | 25 | 44 | `apps/api/src/routes/tags.ts` |
| M | 14 | 20 | `apps/api/src/tags.ts` |
| M | 10 | 7 | `apps/portal/src/features/settings/TagsPage.tsx` |
| M | 51 | 0 | `packages/contracts/src/errors.ts` |
| M | 208 | 4 | `packages/db/src/constraints.ts` |
| M | 2 | 1 | `packages/db/src/index.ts` |
| M | 20 | 6 | `packages/db/src/migrate.ts` |
| M | 7 | 35 | `packages/db/src/tx.ts` |

<details><summary>NEW-IMPL: 4 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 25 | 0 | `apps/api/src/auth/player-refusals.ts` |
| A | 302 | 0 | `packages/contracts/src/responses.ts` |
| A | 105 | 0 | `packages/db/src/commit-outcome.ts` |
| A | 137 | 0 | `packages/db/src/outcome.ts` |

</details>

<details><summary>TESTS: 40 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 139 | 0 | `apps/api/src/auth/change-outcome.test.ts` |
| A | 124 | 0 | `apps/api/src/auth/constraint-answers.test.ts` |
| M | 29 | 4 | `apps/api/src/auth/permissions.test.ts` |
| A | 206 | 0 | `apps/api/src/auth/refusal-record.test.ts` |
| A | 166 | 0 | `apps/api/src/errors.test.ts` |
| A | 244 | 0 | `apps/api/src/keyed-publish.test.ts` |
| M | 10 | 0 | `apps/api/src/route-audit.test.ts` |
| M | 7 | 1 | `apps/api/test/members.integration.test.ts` |
| M | 44 | 0 | `apps/api/test/publish.integration.test.ts` |
| M | 42 | 0 | `apps/api/test/push.integration.test.ts` |
| A | 118 | 0 | `apps/api/test/response-contract.ts` |
| M | 125 | 5 | `apps/api/test/support.ts` |
| M | 99 | 1 | `apps/api/test/upload.integration.test.ts` |
| M | 2 | 0 | `apps/portal/src/api/client.test.ts` |
| A | 102 | 0 | `apps/portal/src/features/settings/TagsPage.test.tsx` |
| M | 45 | 0 | `packages/contracts/src/contracts.test.ts` |
| A | 155 | 0 | `packages/contracts/src/responses.test.ts` |
| A | 77 | 0 | `packages/db/src/commit-outcome.test.ts` |
| A | 269 | 0 | `packages/db/src/outcome.test.ts` |
| M | 112 | 0 | `packages/db/src/tx.test.ts` |
| M | 3 | 0 | `packages/db/test/audit-debt-guard.integration.test.ts` |
| M | 501 | 0 | `packages/db/test/catalogue.integration.test.ts` |
| A | 67 | 0 | `packages/db/test/commit-outcome.integration.test.ts` |
| M | 16 | 0 | `packages/db/test/migrate.integration.test.ts` |
| A | 207 | 0 | `scripts/lib/commit-outcome-lint.test.ts` |
| M | 36 | 2 | `scripts/lib/db-access-lint.test.ts` |
| M | 70 | 1 | `scripts/lib/provision.test.ts` |
| A | 323 | 0 | `scripts/lib/route-refusal-lint.test.ts` |
| A | 150 | 0 | `scripts/lib/sqlstate-lint.test.ts` |
| M | 171 | 0 | `scripts/lib/test-hygiene-lint.test.ts` |
| M | 4 | 1 | `tests/e2e/01-journey.spec.ts` |
| M | 666 | 8 | `tests/integration/cross-org.test.ts` |
| M | 72 | 0 | `tests/integration/display-alerts.test.ts` |
| M | 8 | 19 | `tests/integration/media-worker.test.ts` |
| M | 10 | 13 | `tests/integration/pairing-and-credentials.test.ts` |
| M | 86 | 1 | `tests/integration/reauth.test.ts` |
| A | 96 | 0 | `tests/integration/response-contract.test.ts` |
| M | 52 | 41 | `tests/integration/roles-matrix.test.ts` |
| M | 34 | 3 | `tests/integration/routes.ts` |
| M | 12 | 9 | `tests/integration/session-csrf.test.ts` |

</details>

<details><summary>RULES: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 478 | 25 | `eslint.config.js` |
| A | 189 | 0 | `packages/db/test/catalogue/never-mapped.ts` |
| M | 4 | 4 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 10 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `.cursor/BUGBOT.md` |
| M | 1 | 1 | `AGENTS.md` |
| M | 227 | 82 | `docs/coding_guide/poteto_pyramid/adoption-plan.md` |
| M | 1 | 1 | `docs/decisions-2026-11.md` |
| M | 1 | 1 | `docs/dev-handoff.md` |
| M | 2 | 2 | `docs/player-protocol-v1.md` |
| M | 15 | 15 | `docs/portal-v2/stage-c.md` |
| M | 3 | 3 | `docs/security/control-matrix.md` |
| M | 1 | 1 | `docs/security/threat-model.md` |
| M | 12 | 0 | `tests/README.md` |

</details>

<details><summary>OTHER: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 1 | `packages/contracts/package.json` |
| M | 32 | 0 | `scripts/lib/provision.ts` |
| M | 6 | 12 | `scripts/provision-member.ts` |

</details>

### PR #43: `refactor/poteto-pyramid-group-d`

- **Group:** D
- **Merge commit:** `73a3623f50ba7e505413c935e93963c71bb195ac`
- **Merged:** 2026-11-25 17:24:42 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #43 from tinnox-au/refactor/poteto-pyramid-group-d
- **Diff:** 76 files, +10,483 / −320

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 8 | 108 | 21 | +87 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 56 | 9,887 | 274 | +9,613 |
| RULES | 7 | 293 | 21 | +272 |
| DOCS | 2 | 50 | 4 | +46 |
| OTHER | 2 | 104 | 0 | +104 |
| LOCK/GENERATED | 1 | 41 | 0 | +41 |
| **Total** | **76** | **10,483** | **320** | **+10,163** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 16 | 2 | `apps/api/src/auth/device.ts` |
| M | 27 | 7 | `apps/api/src/routes/player.ts` |
| M | 6 | 0 | `apps/player-web/src/core/machine.ts` |
| M | 1 | 1 | `packages/contracts/src/alerts.ts` |
| M | 4 | 1 | `packages/contracts/src/members.ts` |
| M | 2 | 0 | `packages/contracts/src/playlist.ts` |
| M | 3 | 3 | `packages/contracts/src/push.ts` |
| M | 49 | 7 | `packages/domain/src/layout.ts` |

<details><summary>TESTS: 56 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 64 | 0 | `apps/api/src/auth/oidc.property.test.ts` |
| A | 31 | 0 | `apps/api/src/auth/oidc.test-support.ts` |
| A | 120 | 0 | `apps/api/src/security.property.test.ts` |
| A | 47 | 0 | `apps/api/src/security.test-support.ts` |
| M | 67 | 0 | `apps/api/test/push.integration.test.ts` |
| A | 480 | 0 | `apps/api/test/revocation-window.integration.test.ts` |
| A | 123 | 0 | `apps/player-web/src/core/sync.property.test.ts` |
| A | 30 | 0 | `apps/player-web/src/core/sync.test-support.ts` |
| A | 137 | 0 | `apps/player-web/src/core/time-rules.property.test.ts` |
| A | 270 | 0 | `apps/player-web/src/core/time-rules.test-support.ts` |
| A | 78 | 0 | `apps/portal/src/hooks/useLoad.property.test.tsx` |
| A | 27 | 0 | `apps/portal/src/hooks/useLoad.test-support.ts` |
| A | 40 | 0 | `packages/contracts/src/schedule.property.test.ts` |
| A | 43 | 0 | `packages/contracts/src/schedule.test-support.ts` |
| A | 49 | 0 | `packages/db/test/levels.test.ts` |
| A | 349 | 0 | `packages/db/test/levels.ts` |
| A | 264 | 0 | `packages/db/test/levels/seed-0004.ts` |
| A | 52 | 0 | `packages/db/test/levels/seed-0005.ts` |
| A | 39 | 0 | `packages/db/test/levels/seed-0006.ts` |
| A | 34 | 0 | `packages/db/test/levels/seed-0007.ts` |
| A | 8 | 0 | `packages/db/test/levels/seed-0008.ts` |
| A | 35 | 0 | `packages/db/test/levels/seed-0009.ts` |
| A | 8 | 0 | `packages/db/test/levels/seed-0010.ts` |
| A | 164 | 0 | `packages/db/test/levels/seed-0011.ts` |
| A | 8 | 0 | `packages/db/test/levels/seed-0012.ts` |
| A | 61 | 0 | `packages/db/test/levels/seed-0013.ts` |
| A | 56 | 0 | `packages/db/test/levels/seed-0014.ts` |
| A | 8 | 0 | `packages/db/test/levels/seed-0015.ts` |
| A | 8 | 0 | `packages/db/test/levels/seed-0016.ts` |
| A | 71 | 0 | `packages/db/test/levels/sql.ts` |
| A | 582 | 0 | `packages/db/test/migrate-forward.integration.test.ts` |
| M | 21 | 63 | `packages/db/test/migration-0005.integration.test.ts` |
| M | 66 | 120 | `packages/db/test/migration-0012.integration.test.ts` |
| M | 45 | 43 | `packages/db/test/migration-0014.integration.test.ts` |
| M | 35 | 45 | `packages/db/test/migration-0015.integration.test.ts` |
| A | 341 | 0 | `packages/db/test/migration-0016.integration.test.ts` |
| A | 678 | 0 | `packages/db/test/pairing-model.integration.test.ts` |
| A | 447 | 0 | `packages/db/test/pairing-model.test-support.ts` |
| A | 385 | 0 | `packages/db/test/pairing-races.integration.test.ts` |
| M | 4 | 3 | `packages/db/test/support.ts` |
| A | 457 | 0 | `packages/domain/src/delivery-state.property.test.ts` |
| A | 131 | 0 | `packages/domain/src/delivery-state.test-support.ts` |
| A | 118 | 0 | `packages/domain/src/geometry.property.test.ts` |
| A | 209 | 0 | `packages/domain/src/layout.property.test.ts` |
| A | 106 | 0 | `packages/domain/src/layout.test-support.ts` |
| A | 460 | 0 | `packages/domain/src/manifest.property.test.ts` |
| A | 167 | 0 | `packages/domain/src/schedule.property.test.ts` |
| A | 240 | 0 | `packages/domain/src/schedule.test-support.ts` |
| M | 95 | 0 | `scripts/lib/import-boundaries-lint.test.ts` |
| A | 150 | 0 | `scripts/lib/player-chart.test.ts` |
| M | 67 | 0 | `scripts/lib/test-hygiene-lint.test.ts` |
| A | 522 | 0 | `tests/integration/alert-episode-model.test-support.ts` |
| A | 597 | 0 | `tests/integration/alert-episode-model.test.ts` |
| A | 239 | 0 | `tests/integration/twins-registers.ts` |
| A | 252 | 0 | `tests/integration/twins.test-support.ts` |
| A | 702 | 0 | `tests/integration/twins.test.ts` |

</details>

<details><summary>RULES: 7 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 0 | `db/upgrade-tests.json` |
| M | 95 | 10 | `eslint.config.js` |
| M | 4 | 3 | `packages/db/test/catalogue/never-mapped.ts` |
| M | 6 | 1 | `packages/db/test/catalogue/null-passing-checks.ts` |
| M | 24 | 3 | `scripts/check-docs.ts` |
| A | 156 | 0 | `scripts/lib/player-chart.ts` |
| M | 4 | 4 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `docs/dev-handoff.md` |
| M | 49 | 3 | `docs/player-protocol-v1.md` |

</details>

<details><summary>OTHER: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 103 | 0 | `db/migrations/0016_twin_guards.sql` |
| M | 1 | 0 | `package.json` |

</details>

<details><summary>LOCK/GENERATED: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 41 | 0 | `package-lock.json` |

</details>

### PR #45: `refactor/poteto-pyramid-group-d-faults`

- **Group:** D
- **Merge commit:** `dd6e701b790833b62f35a8f2e86f867bc2c8b219`
- **Merged:** 2026-11-25 19:24:29 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #45 from tinnox-au/refactor/poteto-pyramid-group-d-faults
- **Diff:** 25 files, +1,543 / −273

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 0 | 0 | 0 | 0 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 23 | 1,538 | 268 | +1,270 |
| RULES | 2 | 5 | 5 | 0 |
| DOCS | 0 | 0 | 0 | 0 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **25** | **1,543** | **273** | **+1,270** |

<details><summary>TESTS: 23 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 1 | `apps/api/test/counted-limits.integration.test.ts` |
| A | 537 | 0 | `apps/api/test/faults.integration.test.ts` |
| M | 19 | 49 | `apps/api/test/members.integration.test.ts` |
| M | 3 | 2 | `apps/api/test/publish.integration.test.ts` |
| M | 3 | 2 | `apps/api/test/push.integration.test.ts` |
| M | 4 | 1 | `apps/api/test/revocation-window.integration.test.ts` |
| M | 4 | 1 | `apps/api/test/roles.integration.test.ts` |
| M | 5 | 114 | `apps/api/test/support.ts` |
| A | 649 | 0 | `apps/api/test/support/faults.ts` |
| A | 60 | 0 | `apps/api/test/support/race.ts` |
| M | 24 | 10 | `apps/api/test/upload.integration.test.ts` |
| M | 2 | 1 | `packages/db/src/entries.test.ts` |
| M | 59 | 17 | `packages/db/src/testing.ts` |
| M | 41 | 10 | `packages/db/test/migration-0013.integration.test.ts` |
| M | 17 | 3 | `packages/db/test/migration-0015.integration.test.ts` |
| M | 21 | 3 | `packages/db/test/portal-v2.integration.test.ts` |
| M | 19 | 4 | `packages/db/test/sec.integration.test.ts` |
| M | 5 | 4 | `packages/db/test/session-lock.integration.test.ts` |
| M | 3 | 3 | `packages/db/test/support.ts` |
| M | 3 | 0 | `scripts/lib/import-boundaries-lint.test.ts` |
| M | 46 | 24 | `tests/integration/display-alerts.test.ts` |
| M | 4 | 1 | `tests/integration/reauth.test.ts` |
| M | 6 | 18 | `tests/integration/session-revoke-all.test.ts` |

</details>

<details><summary>RULES: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 2 | `eslint.config.js` |
| M | 3 | 3 | `tests/test-counts.json` |

</details>

### PR #46: `refactor/poteto-pyramid-group-d-outcomes`

- **Group:** D
- **Merge commit:** `30a46e8c8f8f8414a832f46733aef0b90cf87d53`
- **Merged:** 2026-11-25 20:43:32 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #46 from tinnox-au/refactor/poteto-pyramid-group-d-outcomes
- **Diff:** 10 files, +1,664 / −132

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 2 | 74 | 26 | +48 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 5 | 1,586 | 102 | +1,484 |
| RULES | 1 | 2 | 2 | 0 |
| DOCS | 2 | 2 | 2 | 0 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **10** | **1,664** | **132** | **+1,532** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 72 | 26 | `apps/api/src/routes/auth.ts` |
| M | 2 | 0 | `packages/contracts/src/audit.ts` |

<details><summary>TESTS: 5 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 1,239 | 0 | `apps/api/test/commit-outcome.integration.test.ts` |
| M | 2 | 44 | `apps/api/test/publish.integration.test.ts` |
| M | 113 | 29 | `apps/api/test/upload.integration.test.ts` |
| A | 230 | 0 | `packages/db/test/migrate-lost-commit.integration.test.ts` |
| M | 2 | 29 | `tests/integration/display-alerts.test.ts` |

</details>

<details><summary>RULES: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 2 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `docs/security/control-matrix.md` |
| M | 1 | 1 | `docs/security/threat-model.md` |

</details>

### PR #56: `refactor/poteto-pyramid-group-d-races`

- **Group:** D
- **Merge commit:** `a8b8741ebabf8d46f2fc289f4b63ecd484e54535`
- **Merged:** 2026-11-29 02:42:26 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #56 from tinnox-au/refactor/poteto-pyramid-group-d-races
- **Diff:** 17 files, +2,813 / −130

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 3 | 109 | 29 | +80 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 10 | 2,697 | 97 | +2,600 |
| RULES | 1 | 2 | 2 | 0 |
| DOCS | 3 | 5 | 2 | +3 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **17** | **2,813** | **130** | **+2,683** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 84 | 22 | `apps/api/src/routes/auth.ts` |
| M | 16 | 3 | `apps/api/src/routes/player.ts` |
| M | 9 | 4 | `packages/db/src/sec.ts` |

<details><summary>TESTS: 10 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 363 | 22 | `apps/api/test/commit-outcome.integration.test.ts` |
| M | 100 | 0 | `apps/api/test/faults.integration.test.ts` |
| A | 1,852 | 0 | `apps/api/test/races.integration.test.ts` |
| M | 37 | 5 | `apps/api/test/support.ts` |
| M | 44 | 0 | `apps/api/test/support/faults.ts` |
| M | 74 | 1 | `apps/api/test/support/race.ts` |
| M | 12 | 6 | `packages/db/src/sec.test.ts` |
| M | 2 | 1 | `packages/db/test/audit-debt-guard.integration.test.ts` |
| M | 8 | 5 | `packages/db/test/sec.integration.test.ts` |
| M | 205 | 57 | `tests/integration/reauth.test.ts` |

</details>

<details><summary>RULES: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 2 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `docs/dev-handoff.md` |
| M | 3 | 0 | `docs/player-protocol-v1.md` |
| M | 1 | 1 | `docs/security/control-matrix.md` |

</details>

### PR #57: `refactor/poteto-pyramid-group-d-inventories`

- **Group:** D
- **Merge commit:** `70d0198889b3e5a6351fd877eeeab13f5c719bf4`
- **Merged:** 2026-11-29 05:11:52 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #57 from tinnox-au/refactor/poteto-pyramid-group-d-inventories
- **Diff:** 14 files, +2,775 / −181

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 0 | 0 | 0 | 0 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 8 | 1,813 | 140 | +1,673 |
| RULES | 3 | 924 | 3 | +921 |
| DOCS | 1 | 1 | 1 | 0 |
| OTHER | 2 | 37 | 37 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **14** | **2,775** | **181** | **+2,594** |

<details><summary>TESTS: 8 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 353 | 0 | `apps/api/test/commit-outcome.integration.test.ts` |
| A | 244 | 0 | `scripts/lib/pointer-writer-check.test.ts` |
| A | 597 | 0 | `scripts/lib/worker-runtime-check.test.ts` |
| M | 201 | 5 | `tests/integration/backup-restore-check.test.ts` |
| M | 8 | 24 | `tests/integration/routes.ts` |
| M | 271 | 85 | `tests/integration/session-csrf.test.ts` |
| M | 26 | 26 | `tests/integration/support.ts` |
| A | 113 | 0 | `tests/integration/worker-runtime.test.ts` |

</details>

<details><summary>RULES: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 232 | 0 | `scripts/lib/pointer-writer-check.ts` |
| A | 689 | 0 | `scripts/lib/worker-runtime-check.ts` |
| M | 3 | 3 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `docs/security/control-matrix.md` |

</details>

<details><summary>OTHER: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 16 | 37 | `apps/media-worker/scripts/direct-check.mjs` |
| A | 21 | 0 | `scripts/worker-run-args.ts` |

</details>

### PR #58: `refactor/poteto-pyramid-group-d-axe-manifest`

- **Group:** D
- **Merge commit:** `e09326d21a72e1ca6da60c5c3eb21000c38a084d`
- **Merged:** 2026-11-29 09:05:11 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #58 from tinnox-au/refactor/poteto-pyramid-group-d-axe-manifest
- **Diff:** 15 files, +380 / −139

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 1 | 91 | 89 | +2 |
| NEW-IMPL | 1 | 114 | 0 | +114 |
| TESTS | 4 | 147 | 36 | +111 |
| RULES | 2 | 8 | 6 | +2 |
| DOCS | 4 | 15 | 8 | +7 |
| OTHER | 2 | 4 | 0 | +4 |
| LOCK/GENERATED | 1 | 1 | 0 | +1 |
| **Total** | **15** | **380** | **139** | **+241** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 91 | 89 | `apps/portal/src/App.tsx` |

<details><summary>NEW-IMPL: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 114 | 0 | `apps/portal/src/routes.manifest.ts` |

</details>

<details><summary>TESTS: 4 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 46 | 0 | `apps/portal/src/App.test.tsx` |
| M | 23 | 10 | `apps/portal/src/shell/RequirePermission.test.tsx` |
| M | 5 | 0 | `scripts/lib/import-boundaries-lint.test.ts` |
| M | 73 | 26 | `tests/e2e/11-accessibility.spec.ts` |

</details>

<details><summary>RULES: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 5 | 3 | `eslint.config.js` |
| M | 3 | 3 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 4 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 6 | 2 | `apps/portal/README.md` |
| M | 2 | 2 | `apps/portal/src/ui/README.md` |
| M | 1 | 1 | `docs/portal-v2/design-system.md` |
| M | 6 | 3 | `tests/README.md` |

</details>

<details><summary>OTHER: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 3 | 0 | `apps/portal/package.json` |
| M | 1 | 0 | `tests/package.json` |

</details>

<details><summary>LOCK/GENERATED: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 0 | `package-lock.json` |

</details>

### PR #59: `refactor/poteto-pyramid-group-d-axe-rules`

- **Group:** D
- **Merge commit:** `1f63dfb7898bf47cabe4666fae86b2b8a77417ad`
- **Merged:** 2026-11-29 10:16:06 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #59 from tinnox-au/refactor/poteto-pyramid-group-d-axe-rules
- **Diff:** 9 files, +577 / −34

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 0 | 0 | 0 | 0 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 3 | 329 | 26 | +303 |
| RULES | 4 | 234 | 3 | +231 |
| DOCS | 2 | 14 | 5 | +9 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **9** | **577** | **34** | **+543** |

<details><summary>TESTS: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 181 | 0 | `scripts/lib/a11y-allowlist.test.ts` |
| M | 17 | 7 | `tests/e2e/11-accessibility.spec.ts` |
| M | 131 | 19 | `tests/e2e/support/a11y.ts` |

</details>

<details><summary>RULES: 4 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 22 | 2 | `scripts/check-test-results.ts` |
| A | 207 | 0 | `scripts/lib/a11y-allowlist.ts` |
| A | 4 | 0 | `tests/a11y-allowlist.json` |
| M | 1 | 1 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `docs/portal-v2/design-system.md` |
| M | 13 | 4 | `tests/README.md` |

</details>

### PR #60: `refactor/poteto-pyramid-group-d-axe-component`

- **Group:** D
- **Merge commit:** `d058278db76931b02f453635cc62988ff09cbb17`
- **Merged:** 2026-11-29 10:16:15 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #60 from tinnox-au/refactor/poteto-pyramid-group-d-axe-component
- **Diff:** 27 files, +1,057 / −97

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 3 | 18 | 3 | +15 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 10 | 801 | 71 | +730 |
| RULES | 7 | 208 | 21 | +187 |
| DOCS | 2 | 19 | 1 | +18 |
| OTHER | 4 | 10 | 1 | +9 |
| LOCK/GENERATED | 1 | 1 | 0 | +1 |
| **Total** | **27** | **1,057** | **97** | **+960** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 9 | 0 | `apps/player-web/src/ui/screens.ts` |
| M | 5 | 3 | `apps/portal/src/routes.manifest.ts` |
| M | 4 | 0 | `apps/portal/src/shell/Screens.tsx` |

<details><summary>TESTS: 10 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 77 | 0 | `apps/portal/src/a11y.test-support.ts` |
| A | 302 | 0 | `apps/portal/src/shellScreens.a11y.test.tsx` |
| M | 17 | 0 | `scripts/lib/a11y-allowlist.test.ts` |
| A | 146 | 0 | `scripts/lib/a11y-rules.test.ts` |
| M | 5 | 0 | `scripts/lib/import-boundaries-lint.test.ts` |
| M | 1 | 4 | `scripts/lib/workspace-deps.test.ts` |
| M | 66 | 0 | `tests/e2e/09-review-round-2.spec.ts` |
| M | 33 | 67 | `tests/e2e/support/a11y.ts` |
| A | 44 | 0 | `tests/e2e/support/player-screens.ts` |
| A | 110 | 0 | `tests/support/component-axe.ts` |

</details>

<details><summary>RULES: 7 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 1 | `.github/workflows/ci.yml` |
| M | 14 | 5 | `eslint.config.js` |
| M | 4 | 2 | `scripts/check-test-results.ts` |
| M | 27 | 8 | `scripts/lib/a11y-allowlist.ts` |
| A | 156 | 0 | `scripts/lib/a11y-rules.ts` |
| M | 1 | 1 | `tests/a11y-allowlist.json` |
| M | 4 | 4 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `docs/portal-v2/design-system.md` |
| M | 18 | 0 | `tests/README.md` |

</details>

<details><summary>OTHER: 4 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 3 | 0 | `apps/player-web/package.json` |
| M | 1 | 0 | `tests/package.json` |
| M | 2 | 1 | `tests/playwright.layout.config.ts` |
| M | 4 | 0 | `vitest.config.ts` |

</details>

<details><summary>LOCK/GENERATED: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 0 | `package-lock.json` |

</details>

### PR #61: `refactor/poteto-pyramid-group-d-axe`

- **Group:** D
- **Merge commit:** `dd411124f3d30c5baa18f3971c271faf050146c1`
- **Merged:** 2026-11-29 10:16:25 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #61 from tinnox-au/refactor/poteto-pyramid-group-d-axe
- **Diff:** 18 files, +964 / −28

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 7 | 55 | 18 | +37 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 6 | 688 | 6 | +682 |
| RULES | 2 | 203 | 3 | +200 |
| DOCS | 3 | 18 | 1 | +17 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **18** | **964** | **28** | **+936** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 6 | 1 | `apps/portal/src/features/displays/detail/CanvasTab.tsx` |
| M | 1 | 0 | `apps/portal/src/features/layouts/LayoutEditor.tsx` |
| M | 9 | 4 | `apps/portal/src/features/layouts/LayoutZoneFields.tsx` |
| M | 15 | 5 | `apps/portal/src/features/media/detail/MediaDetailForm.tsx` |
| M | 5 | 1 | `apps/portal/src/features/settings/FoldersOverview.tsx` |
| M | 17 | 6 | `apps/portal/src/features/shared/TagPicker.tsx` |
| M | 2 | 1 | `apps/portal/src/lib/settingsView.ts` |

<details><summary>TESTS: 6 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 19 | 0 | `apps/portal/src/features/media/detail/MediaDetailForm.test.tsx` |
| A | 48 | 0 | `apps/portal/src/features/shared/TagPicker.test.tsx` |
| M | 2 | 2 | `apps/portal/src/lib/settingsView.test.ts` |
| A | 204 | 0 | `scripts/lib/viewer-wording.test.ts` |
| M | 247 | 4 | `tests/e2e/11-accessibility.spec.ts` |
| A | 168 | 0 | `tests/e2e/support/viewer-walk.ts` |

</details>

<details><summary>RULES: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 200 | 0 | `scripts/lib/viewer-wording.ts` |
| M | 3 | 3 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 0 | `apps/portal/src/features/shared/README.md` |
| M | 1 | 1 | `docs/portal-v2/design-system.md` |
| M | 16 | 0 | `tests/README.md` |

</details>

### PR #62: `refactor/poteto-pyramid-group-d-e2e-ci`

- **Group:** D
- **Merge commit:** `6c6dc1c109b553d13c6c535abd8c6c3504de3266`
- **Merged:** 2026-11-29 16:03:20 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #62 from tinnox-au/refactor/poteto-pyramid-group-d-e2e-ci
- **Diff:** 32 files, +2,885 / −422

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 2 | 23 | 9 | +14 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 10 | 1,448 | 147 | +1,301 |
| RULES | 9 | 1,037 | 129 | +908 |
| DOCS | 11 | 377 | 137 | +240 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **32** | **2,885** | **422** | **+2,463** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 21 | 8 | `apps/api/src/routes/auth.ts` |
| M | 2 | 1 | `apps/portal/src/features/displays/detail/TagsTab.tsx` |

<details><summary>TESTS: 10 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 246 | 56 | `apps/api/test/commit-outcome.integration.test.ts` |
| M | 29 | 12 | `apps/api/test/support/race.ts` |
| A | 108 | 0 | `apps/portal/src/features/displays/detail/TagsTab.test.tsx` |
| A | 316 | 0 | `scripts/lib/e2e-workflow-check.test.ts` |
| M | 181 | 21 | `scripts/lib/playwright-configs.test.ts` |
| M | 51 | 0 | `scripts/lib/test-results-check.test.ts` |
| A | 222 | 0 | `scripts/lib/workflow-yaml.test.ts` |
| M | 154 | 3 | `tests/e2e/11-accessibility.spec.ts` |
| M | 27 | 3 | `tests/integration/reauth.test.ts` |
| M | 114 | 52 | `tests/integration/session-csrf.test.ts` |

</details>

<details><summary>RULES: 9 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 3 | 45 | `.github/workflows/ci.yml` |
| A | 135 | 0 | `.github/workflows/e2e.yml` |
| M | 7 | 3 | `scripts/check-docs.ts` |
| M | 10 | 2 | `scripts/check-test-results.ts` |
| A | 329 | 0 | `scripts/lib/e2e-workflow-check.ts` |
| M | 186 | 74 | `scripts/lib/playwright-configs.ts` |
| M | 38 | 1 | `scripts/lib/test-results-check.ts` |
| A | 325 | 0 | `scripts/lib/workflow-yaml.ts` |
| M | 4 | 4 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 11 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `.cursor/BUGBOT.md` |
| M | 1 | 1 | `AGENTS.md` |
| M | 1 | 1 | `README.md` |
| M | 321 | 112 | `docs/coding_guide/poteto_pyramid/adoption-plan.md` |
| M | 1 | 1 | `docs/decisions-2026-11.md` |
| M | 2 | 2 | `docs/player-protocol-v1.md` |
| M | 1 | 1 | `docs/prototype-m0.md` |
| M | 5 | 5 | `docs/security/control-matrix.md` |
| M | 2 | 2 | `docs/security/operations-and-release-checklist.md` |
| M | 1 | 1 | `docs/security/threat-model.md` |
| M | 41 | 10 | `tests/README.md` |

</details>

### PR #63: `refactor/poteto-pyramid-group-e`

- **Group:** E
- **Merge commit:** `f66d9fb538b83acc447dbf3cd8a7fb484a9c4f68`
- **Merged:** 2026-11-30 00:58:38 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #63 from tinnox-au/refactor/poteto-pyramid-group-e
- **Diff:** 60 files, +5,886 / −682

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 18 | 652 | 629 | +23 |
| NEW-IMPL | 4 | 581 | 0 | +581 |
| TESTS | 24 | 4,118 | 30 | +4,088 |
| RULES | 9 | 488 | 9 | +479 |
| DOCS | 5 | 47 | 14 | +33 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **60** | **5,886** | **682** | **+5,204** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 16 | 34 | `apps/player-web/src/app.ts` |
| M | 28 | 2 | `apps/player-web/src/core/playback.ts` |
| M | 13 | 2 | `apps/player-web/src/core/zones.ts` |
| M | 46 | 31 | `apps/player-web/src/ui/stage.ts` |
| M | 68 | 65 | `apps/portal/src/features/audit/useAuditNames.ts` |
| M | 120 | 92 | `apps/portal/src/features/dashboard/useActivityNames.ts` |
| M | 56 | 24 | `apps/portal/src/features/displays/detail/ScreenDetail.tsx` |
| M | 37 | 11 | `apps/portal/src/features/displays/list/ScreensList.tsx` |
| M | 86 | 41 | `apps/portal/src/features/displays/wizard/useWizardScreen.ts` |
| M | 37 | 14 | `apps/portal/src/features/media/library/MediaLibrary.tsx` |
| M | 34 | 11 | `apps/portal/src/features/playlists/editor/PlaylistEditor.tsx` |
| M | 27 | 71 | `apps/portal/src/features/push/PushContext.tsx` |
| M | 1 | 1 | `apps/portal/src/features/settings/AlertsPage.tsx` |
| M | 39 | 14 | `apps/portal/src/features/shared/useLeaveGuard.tsx` |
| M | 3 | 3 | `apps/portal/src/features/users/UsersPage.tsx` |
| M | 16 | 81 | `apps/portal/src/shell/Sidebar.tsx` |
| M | 24 | 132 | `apps/portal/src/ui/Dialog.tsx` |
| M | 1 | 0 | `apps/portal/src/ui/index.ts` |

<details><summary>NEW-IMPL: 4 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 108 | 0 | `apps/player-web/src/core/layout-boxes.ts` |
| A | 153 | 0 | `apps/player-web/src/core/session.ts` |
| A | 115 | 0 | `apps/portal/src/hooks/usePoll.ts` |
| A | 205 | 0 | `apps/portal/src/ui/ModalSurface.tsx` |

</details>

<details><summary>TESTS: 24 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 355 | 0 | `apps/player-web/src/core/layout-boxes.property.test.ts` |
| A | 218 | 0 | `apps/player-web/src/core/layout-boxes.test-support.ts` |
| A | 319 | 0 | `apps/player-web/src/core/session.test.ts` |
| M | 18 | 0 | `apps/player-web/src/core/zones.test.ts` |
| M | 18 | 7 | `apps/portal/src/a11y.test-support.ts` |
| A | 1,228 | 0 | `apps/portal/src/dialogScans.test-support.tsx` |
| A | 156 | 0 | `apps/portal/src/dialogs.a11y.test.tsx` |
| A | 153 | 0 | `apps/portal/src/features/audit/useAuditNames.test.tsx` |
| A | 164 | 0 | `apps/portal/src/features/dashboard/useActivityNames.test.tsx` |
| A | 218 | 0 | `apps/portal/src/features/displays/wizard/useWizardScreen.test.tsx` |
| A | 139 | 0 | `apps/portal/src/features/push/PushContext.test.tsx` |
| A | 50 | 0 | `apps/portal/src/hooks/heldReads.test-support.ts` |
| A | 144 | 0 | `apps/portal/src/hooks/usePoll.test.tsx` |
| A | 160 | 0 | `apps/portal/src/shell/modalFocus.test.tsx` |
| M | 10 | 4 | `apps/portal/src/shellScreens.a11y.test.tsx` |
| A | 79 | 0 | `scripts/eslint-rules/no-raw-dialog.test.ts` |
| A | 225 | 0 | `scripts/eslint-rules/no-read-in-effect.test.ts` |
| M | 43 | 0 | `scripts/lib/a11y-rules.test.ts` |
| M | 68 | 0 | `scripts/lib/banned-patterns-lint.test.ts` |
| A | 91 | 0 | `scripts/lib/raw-dialog-lint.test.ts` |
| A | 98 | 0 | `scripts/lib/read-in-effect-lint.test.ts` |
| M | 143 | 1 | `tests/e2e/13-layouts-player.spec.ts` |
| M | 5 | 17 | `tests/e2e/support/a11y.ts` |
| M | 16 | 1 | `tests/support/component-axe.ts` |

</details>

<details><summary>RULES: 9 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 61 | 0 | `eslint.config.js` |
| M | 3 | 2 | `scripts/check-test-results.ts` |
| M | 4 | 0 | `scripts/eslint-rules/index.ts` |
| A | 74 | 0 | `scripts/eslint-rules/no-raw-dialog.ts` |
| A | 293 | 0 | `scripts/eslint-rules/no-read-in-effect.ts` |
| M | 3 | 2 | `scripts/lib/a11y-allowlist.ts` |
| M | 46 | 1 | `scripts/lib/a11y-rules.ts` |
| M | 1 | 1 | `tests/a11y-allowlist.json` |
| M | 3 | 3 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 5 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 9 | 3 | `apps/player-web/README.md` |
| M | 1 | 1 | `apps/portal/src/features/push/README.md` |
| M | 18 | 2 | `apps/portal/src/ui/README.md` |
| M | 1 | 1 | `docs/player-protocol-v1.md` |
| M | 18 | 7 | `tests/README.md` |

</details>

### PR #64: `refactor/poteto-pyramid-group-e-draft-save`

- **Group:** E
- **Merge commit:** `ecfdc3403d63d357ffa1275063fe7c378ff4d6f9`
- **Merged:** 2026-11-30 03:58:32 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #64 from tinnox-au/refactor/poteto-pyramid-group-e-draft-save
- **Diff:** 58 files, +3,824 / −877

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 30 | 378 | 768 | -390 |
| NEW-IMPL | 5 | 836 | 0 | +836 |
| TESTS | 16 | 2,171 | 100 | +2,071 |
| RULES | 5 | 408 | 2 | +406 |
| DOCS | 2 | 31 | 7 | +24 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **58** | **3,824** | **877** | **+2,947** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 0 | `apps/portal/src/features/apps/AppEditor.tsx` |
| M | 4 | 3 | `apps/portal/src/features/apps/AppEditorPage.tsx` |
| M | 4 | 3 | `apps/portal/src/features/displays/DisplayDetailPage.tsx` |
| M | 31 | 62 | `apps/portal/src/features/displays/DisplayWizardPage.tsx` |
| M | 18 | 65 | `apps/portal/src/features/displays/detail/AlertsTab.tsx` |
| M | 24 | 73 | `apps/portal/src/features/displays/detail/CanvasTab.tsx` |
| M | 24 | 49 | `apps/portal/src/features/displays/detail/DetailsCard.tsx` |
| M | 18 | 80 | `apps/portal/src/features/displays/detail/ScreenDetail.tsx` |
| M | 15 | 76 | `apps/portal/src/features/displays/detail/ScreenTabs.tsx` |
| M | 18 | 54 | `apps/portal/src/features/displays/detail/TagsTab.tsx` |
| M | 21 | 63 | `apps/portal/src/features/displays/detail/WorkingHoursTab.tsx` |
| M | 0 | 13 | `apps/portal/src/features/displays/detail/types.ts` |
| D | 0 | 9 | `apps/portal/src/features/displays/detail/useSectionSave.ts` |
| M | 12 | 28 | `apps/portal/src/features/displays/wizard/ContentStep.tsx` |
| M | 30 | 70 | `apps/portal/src/features/displays/wizard/DetailsStep.tsx` |
| M | 2 | 0 | `apps/portal/src/features/layouts/LayoutEditor.tsx` |
| M | 4 | 3 | `apps/portal/src/features/layouts/LayoutEditorPage.tsx` |
| M | 4 | 3 | `apps/portal/src/features/media/MediaDetailPage.tsx` |
| M | 2 | 0 | `apps/portal/src/features/media/detail/MediaEditor.tsx` |
| M | 6 | 1 | `apps/portal/src/features/media/detail/MediaPendingView.tsx` |
| M | 3 | 2 | `apps/portal/src/features/playlists/PlaylistEditorPage.tsx` |
| M | 10 | 4 | `apps/portal/src/features/playlists/editor/DetailsCard.tsx` |
| M | 22 | 7 | `apps/portal/src/features/playlists/editor/LibraryCard.tsx` |
| M | 54 | 58 | `apps/portal/src/features/playlists/editor/PlaylistEditor.tsx` |
| M | 11 | 4 | `apps/portal/src/features/playlists/editor/SequenceCard.tsx` |
| M | 16 | 7 | `apps/portal/src/features/playlists/editor/SequenceTile.tsx` |
| M | 2 | 0 | `apps/portal/src/features/schedules/ScheduleEditor.tsx` |
| M | 4 | 3 | `apps/portal/src/features/schedules/ScheduleEditorPage.tsx` |
| M | 0 | 26 | `apps/portal/src/lib/playlistEditor.ts` |
| M | 17 | 2 | `apps/portal/src/shell/EditorPage.tsx` |

<details><summary>NEW-IMPL: 5 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 195 | 0 | `apps/portal/src/features/displays/detail/useScreenDrafts.ts` |
| A | 121 | 0 | `apps/portal/src/features/displays/wizard/useWizardDrafts.ts` |
| A | 345 | 0 | `apps/portal/src/hooks/useDraftSave.ts` |
| A | 115 | 0 | `apps/portal/src/lib/draftSave.ts` |
| A | 60 | 0 | `apps/portal/src/shell/DraftLeaveGuard.tsx` |

</details>

<details><summary>TESTS: 16 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 440 | 0 | `apps/portal/src/draftSaves.test-support.tsx` |
| A | 416 | 0 | `apps/portal/src/draftSaves.test.tsx` |
| M | 19 | 29 | `apps/portal/src/features/displays/detail/AlertsTab.test.tsx` |
| M | 8 | 19 | `apps/portal/src/features/displays/detail/CanvasTab.test.tsx` |
| M | 19 | 9 | `apps/portal/src/features/displays/detail/DetailsCard.test.tsx` |
| M | 6 | 11 | `apps/portal/src/features/displays/detail/ScreenDetail.test.tsx` |
| M | 17 | 14 | `apps/portal/src/features/displays/detail/TagsTab.test.tsx` |
| A | 36 | 0 | `apps/portal/src/features/displays/detail/screenDrafts.test-support.tsx` |
| M | 1 | 0 | `apps/portal/src/features/playlists/editor/LibraryCard.test.tsx` |
| M | 4 | 17 | `apps/portal/src/features/playlists/editor/PlaylistEditor.test.tsx` |
| A | 510 | 0 | `apps/portal/src/hooks/useDraftSave.test.tsx` |
| A | 144 | 0 | `apps/portal/src/lib/draftSave.test.ts` |
| M | 20 | 1 | `apps/portal/src/lib/playlistEditor.test.ts` |
| A | 36 | 0 | `apps/portal/src/shell/EditorPage.test-support.tsx` |
| A | 195 | 0 | `scripts/eslint-rules/no-write-outside-draft-save.test.ts` |
| A | 300 | 0 | `scripts/lib/draft-save-lint.test.ts` |

</details>

<details><summary>RULES: 5 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 18 | 0 | `eslint.config.js` |
| M | 2 | 0 | `scripts/eslint-rules/index.ts` |
| A | 253 | 0 | `scripts/eslint-rules/no-write-outside-draft-save.ts` |
| A | 133 | 0 | `scripts/lib/draft-save-map.ts` |
| M | 2 | 2 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 2 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 9 | 3 | `apps/portal/README.md` |
| M | 22 | 4 | `apps/portal/src/ui/README.md` |

</details>

### PR #65: `refactor/poteto-pyramid-group-e-editors`

- **Group:** E
- **Merge commit:** `5cbd2618b4f66e88151ea24a1df2ec3bf3dfa92f`
- **Merged:** 2026-11-30 08:32:30 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #65 from tinnox-au/refactor/poteto-pyramid-group-e-editors
- **Diff:** 61 files, +3,812 / −1,375

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 42 | 1,936 | 1,204 | +732 |
| NEW-IMPL | 1 | 32 | 0 | +32 |
| TESTS | 12 | 1,723 | 52 | +1,671 |
| RULES | 3 | 50 | 78 | -28 |
| DOCS | 3 | 71 | 41 | +30 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **61** | **3,812** | **1,375** | **+2,437** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 35 | 39 | `apps/portal/src/features/apps/AppEditor.tsx` |
| M | 60 | 50 | `apps/portal/src/features/apps/CreateAppDialog.tsx` |
| M | 15 | 10 | `apps/portal/src/features/displays/DisplayWizardPage.tsx` |
| M | 71 | 89 | `apps/portal/src/features/displays/detail/ContentCard.tsx` |
| M | 30 | 23 | `apps/portal/src/features/displays/detail/PairingTab.tsx` |
| M | 31 | 13 | `apps/portal/src/features/displays/detail/ScreenDetail.tsx` |
| M | 17 | 8 | `apps/portal/src/features/displays/detail/ScreenTabs.tsx` |
| M | 16 | 7 | `apps/portal/src/features/displays/detail/TagsTab.tsx` |
| M | 102 | 4 | `apps/portal/src/features/displays/detail/useScreenDrafts.ts` |
| M | 132 | 95 | `apps/portal/src/features/displays/list/ScreensList.tsx` |
| M | 33 | 24 | `apps/portal/src/features/displays/wizard/PairStep.tsx` |
| M | 34 | 6 | `apps/portal/src/features/displays/wizard/useWizardDrafts.ts` |
| M | 62 | 55 | `apps/portal/src/features/layouts/CreateLayoutDialog.tsx` |
| M | 60 | 54 | `apps/portal/src/features/layouts/LayoutEditor.tsx` |
| M | 4 | 0 | `apps/portal/src/features/media/detail/DurationStepper.tsx` |
| M | 13 | 2 | `apps/portal/src/features/media/detail/MediaDetailForm.tsx` |
| M | 90 | 68 | `apps/portal/src/features/media/detail/MediaEditor.tsx` |
| M | 43 | 26 | `apps/portal/src/features/media/detail/useAddToPlaylist.tsx` |
| M | 39 | 29 | `apps/portal/src/features/media/library/AddToPlaylist.tsx` |
| M | 28 | 15 | `apps/portal/src/features/media/library/FolderDialogs.tsx` |
| M | 5 | 3 | `apps/portal/src/features/playlists/editor/PlaylistEditor.tsx` |
| M | 89 | 43 | `apps/portal/src/features/playlists/editor/PushCard.tsx` |
| M | 59 | 28 | `apps/portal/src/features/playlists/list/AssignToScreens.tsx` |
| M | 44 | 42 | `apps/portal/src/features/playlists/list/NewPlaylistDialog.tsx` |
| M | 65 | 52 | `apps/portal/src/features/schedules/CreateScheduleDialog.tsx` |
| M | 73 | 67 | `apps/portal/src/features/schedules/ScheduleEditor.tsx` |
| M | 17 | 13 | `apps/portal/src/features/shared/FolderSelect.tsx` |
| M | 137 | 93 | `apps/portal/src/features/shared/MoveToFolderDialog.tsx` |
| M | 63 | 37 | `apps/portal/src/features/shared/NewFolderForm.tsx` |
| M | 10 | 1 | `apps/portal/src/features/shared/PlaylistPickerDialog.tsx` |
| M | 10 | 1 | `apps/portal/src/features/shared/ScreenPickerDialog.tsx` |
| M | 38 | 37 | `apps/portal/src/features/shared/TagChecklist.tsx` |
| M | 10 | 9 | `apps/portal/src/features/shared/TagPicker.tsx` |
| M | 134 | 104 | `apps/portal/src/features/shared/TagsDialog.tsx` |
| M | 15 | 2 | `apps/portal/src/features/shared/index.ts` |
| M | 59 | 15 | `apps/portal/src/features/shared/useFolders.ts` |
| M | 69 | 18 | `apps/portal/src/features/shared/useTags.ts` |
| M | 46 | 5 | `apps/portal/src/hooks/useDraftSave.ts` |
| M | 20 | 8 | `apps/portal/src/shell/DraftLeaveGuard.tsx` |
| M | 31 | 5 | `apps/portal/src/ui/Dialog.tsx` |
| M | 23 | 3 | `apps/portal/src/ui/ModalSurface.tsx` |
| M | 4 | 1 | `apps/portal/src/ui/SearchField.tsx` |

<details><summary>NEW-IMPL: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 32 | 0 | `apps/portal/src/hooks/useOpening.ts` |

</details>

<details><summary>TESTS: 12 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 2 | `apps/portal/src/dialogScans.test-support.tsx` |
| M | 1,308 | 7 | `apps/portal/src/draftSaves.test-support.tsx` |
| M | 94 | 22 | `apps/portal/src/draftSaves.test.tsx` |
| M | 36 | 8 | `apps/portal/src/features/displays/detail/ContentCard.test.tsx` |
| M | 1 | 1 | `apps/portal/src/features/displays/detail/TagsTab.test.tsx` |
| M | 2 | 0 | `apps/portal/src/features/displays/detail/screenDrafts.test-support.tsx` |
| M | 2 | 2 | `apps/portal/src/features/media/detail/MediaDetailForm.test.tsx` |
| M | 1 | 1 | `apps/portal/src/features/shared/TagPicker.test.tsx` |
| A | 98 | 0 | `apps/portal/src/hooks/useOpening.test.tsx` |
| A | 164 | 0 | `apps/portal/src/shell/DraftLeaveGuard.test.tsx` |
| M | 1 | 1 | `scripts/eslint-rules/no-write-outside-draft-save.test.ts` |
| M | 14 | 8 | `scripts/lib/draft-save-lint.test.ts` |

</details>

<details><summary>RULES: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `scripts/eslint-rules/no-write-outside-draft-save.ts` |
| M | 47 | 75 | `scripts/lib/draft-save-map.ts` |
| M | 2 | 2 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 5 | 1 | `apps/portal/README.md` |
| M | 45 | 34 | `apps/portal/src/features/shared/README.md` |
| M | 21 | 6 | `apps/portal/src/ui/README.md` |

</details>

### PR #66: `refactor/poteto-pyramid-group-e-writes`

- **Group:** E
- **Merge commit:** `50edc992532f3b933a47c461b6cb5d48308c7a08`
- **Merged:** 2026-11-30 14:51:11 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #66 from tinnox-au/refactor/poteto-pyramid-group-e-writes
- **Diff:** 175 files, +7,333 / −2,061

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 100 | 2,468 | 1,462 | +1,006 |
| NEW-IMPL | 7 | 706 | 0 | +706 |
| TESTS | 57 | 3,497 | 461 | +3,036 |
| RULES | 6 | 589 | 111 | +478 |
| DOCS | 4 | 53 | 22 | +31 |
| OTHER | 1 | 20 | 5 | +15 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **175** | **7,333** | **2,061** | **+5,272** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 3 | 2 | `apps/api/src/routes/alert-recipients.ts` |
| M | 25 | 15 | `apps/api/src/routes/layouts.ts` |
| M | 8 | 9 | `apps/api/src/routes/playlists.ts` |
| M | 24 | 14 | `apps/api/src/routes/schedules.ts` |
| M | 22 | 4 | `apps/portal/src/api/client.ts` |
| M | 51 | 23 | `apps/portal/src/api/endpoints.ts` |
| M | 105 | 60 | `apps/portal/src/api/upload.ts` |
| M | 21 | 6 | `apps/portal/src/features/alerts/AlertConfirmPage.tsx` |
| M | 21 | 10 | `apps/portal/src/features/apps/AppEditor.tsx` |
| M | 2 | 0 | `apps/portal/src/features/apps/AppsPage.tsx` |
| M | 20 | 5 | `apps/portal/src/features/apps/CreateAppDialog.tsx` |
| M | 43 | 19 | `apps/portal/src/features/apps/DeleteAppDialog.tsx` |
| M | 25 | 30 | `apps/portal/src/features/displays/DeleteScreenDialog.tsx` |
| M | 4 | 0 | `apps/portal/src/features/displays/DisplayWizardPage.tsx` |
| M | 7 | 8 | `apps/portal/src/features/displays/detail/AlertsTab.tsx` |
| M | 11 | 12 | `apps/portal/src/features/displays/detail/CanvasTab.tsx` |
| M | 27 | 15 | `apps/portal/src/features/displays/detail/ContentCard.tsx` |
| M | 11 | 12 | `apps/portal/src/features/displays/detail/DetailsCard.tsx` |
| M | 18 | 13 | `apps/portal/src/features/displays/detail/PairingTab.tsx` |
| M | 9 | 4 | `apps/portal/src/features/displays/detail/ScreenDetail.tsx` |
| M | 6 | 6 | `apps/portal/src/features/displays/detail/SummaryCard.tsx` |
| M | 7 | 8 | `apps/portal/src/features/displays/detail/TagsTab.tsx` |
| M | 7 | 8 | `apps/portal/src/features/displays/detail/WorkingHoursTab.tsx` |
| M | 3 | 1 | `apps/portal/src/features/displays/detail/types.ts` |
| M | 65 | 51 | `apps/portal/src/features/displays/detail/useScreenDrafts.ts` |
| M | 12 | 2 | `apps/portal/src/features/displays/list/ScreenNotices.tsx` |
| M | 54 | 20 | `apps/portal/src/features/displays/list/ScreensList.tsx` |
| M | 11 | 2 | `apps/portal/src/features/displays/wizard/ContentStep.tsx` |
| M | 22 | 17 | `apps/portal/src/features/displays/wizard/DetailsStep.tsx` |
| M | 7 | 5 | `apps/portal/src/features/displays/wizard/PairStep.tsx` |
| M | 26 | 4 | `apps/portal/src/features/displays/wizard/useWizardDrafts.ts` |
| M | 12 | 4 | `apps/portal/src/features/layouts/CreateLayoutDialog.tsx` |
| M | 37 | 18 | `apps/portal/src/features/layouts/DeleteLayoutDialog.tsx` |
| M | 19 | 10 | `apps/portal/src/features/layouts/LayoutEditor.tsx` |
| M | 2 | 0 | `apps/portal/src/features/layouts/LayoutsPage.tsx` |
| M | 3 | 1 | `apps/portal/src/features/media/MediaDetailPage.tsx` |
| M | 11 | 12 | `apps/portal/src/features/media/detail/MediaDetailForm.tsx` |
| M | 11 | 4 | `apps/portal/src/features/media/detail/MediaEditor.tsx` |
| M | 11 | 6 | `apps/portal/src/features/media/detail/useAddToPlaylist.tsx` |
| M | 16 | 10 | `apps/portal/src/features/media/detail/useMediaDelete.tsx` |
| M | 19 | 2 | `apps/portal/src/features/media/library/AddMediaDialog.tsx` |
| M | 9 | 9 | `apps/portal/src/features/media/library/AddToPlaylist.tsx` |
| M | 22 | 7 | `apps/portal/src/features/media/library/DeleteMediaDialog.tsx` |
| M | 105 | 55 | `apps/portal/src/features/media/library/FolderDialogs.tsx` |
| M | 47 | 31 | `apps/portal/src/features/media/library/useUploadQueue.ts` |
| M | 15 | 6 | `apps/portal/src/features/playlists/PlaylistsPage.tsx` |
| M | 20 | 12 | `apps/portal/src/features/playlists/editor/PlaylistEditor.tsx` |
| M | 23 | 7 | `apps/portal/src/features/playlists/editor/PushCard.tsx` |
| M | 31 | 9 | `apps/portal/src/features/playlists/list/AssignToScreens.tsx` |
| M | 17 | 3 | `apps/portal/src/features/playlists/list/DeletePlaylistsDialog.tsx` |
| M | 16 | 5 | `apps/portal/src/features/playlists/list/NewPlaylistDialog.tsx` |
| M | 16 | 4 | `apps/portal/src/features/schedules/CreateScheduleDialog.tsx` |
| M | 37 | 18 | `apps/portal/src/features/schedules/DeleteScheduleDialog.tsx` |
| M | 27 | 10 | `apps/portal/src/features/schedules/ScheduleEditor.tsx` |
| M | 2 | 0 | `apps/portal/src/features/schedules/SchedulesPage.tsx` |
| M | 102 | 87 | `apps/portal/src/features/settings/AddAlertAddressDialog.tsx` |
| M | 22 | 16 | `apps/portal/src/features/settings/AlertsPage.tsx` |
| M | 21 | 7 | `apps/portal/src/features/settings/DeleteTagDialog.tsx` |
| M | 128 | 82 | `apps/portal/src/features/settings/TagFormDialog.tsx` |
| M | 2 | 0 | `apps/portal/src/features/settings/TagsPage.tsx` |
| M | 18 | 8 | `apps/portal/src/features/shared/BulkFailures.tsx` |
| M | 1 | 1 | `apps/portal/src/features/shared/LayoutPickerDialog.tsx` |
| M | 11 | 8 | `apps/portal/src/features/shared/LibraryPickerDialog.tsx` |
| M | 20 | 3 | `apps/portal/src/features/shared/MoveToFolderDialog.tsx` |
| M | 6 | 8 | `apps/portal/src/features/shared/NewFolderForm.tsx` |
| M | 11 | 8 | `apps/portal/src/features/shared/PlaylistPickerDialog.tsx` |
| M | 1 | 1 | `apps/portal/src/features/shared/SchedulePickerDialog.tsx` |
| M | 11 | 8 | `apps/portal/src/features/shared/ScreenPickerDialog.tsx` |
| M | 10 | 8 | `apps/portal/src/features/shared/TagChecklist.tsx` |
| M | 25 | 8 | `apps/portal/src/features/shared/TagsDialog.tsx` |
| M | 1 | 1 | `apps/portal/src/features/shared/index.ts` |
| M | 2 | 0 | `apps/portal/src/features/shared/useFolders.ts` |
| D | 0 | 120 | `apps/portal/src/features/shared/useLeaveGuard.tsx` |
| M | 2 | 0 | `apps/portal/src/features/shared/useTags.ts` |
| M | 103 | 85 | `apps/portal/src/features/users/InviteDialog.tsx` |
| M | 106 | 92 | `apps/portal/src/features/users/NameDialog.tsx` |
| M | 87 | 85 | `apps/portal/src/features/users/RoleDialog.tsx` |
| M | 105 | 38 | `apps/portal/src/hooks/useDraftSave.ts` |
| M | 32 | 16 | `apps/portal/src/lib/apps.ts` |
| M | 67 | 0 | `apps/portal/src/lib/assignedContent.ts` |
| M | 8 | 3 | `apps/portal/src/lib/displayForm.ts` |
| M | 8 | 8 | `apps/portal/src/lib/draftSave.ts` |
| M | 68 | 43 | `apps/portal/src/lib/mediaDetailDraft.ts` |
| M | 2 | 2 | `apps/portal/src/lib/mediaLibraryActions.ts` |
| M | 53 | 9 | `apps/portal/src/lib/mediaLibraryUploads.ts` |
| M | 4 | 4 | `apps/portal/src/lib/playlistDraft.ts` |
| M | 2 | 2 | `apps/portal/src/lib/playlistEditor.ts` |
| M | 49 | 9 | `apps/portal/src/lib/screenDetail.ts` |
| M | 20 | 3 | `apps/portal/src/lib/screenDetailCanvas.ts` |
| M | 10 | 13 | `apps/portal/src/lib/screensDelete.ts` |
| M | 8 | 8 | `apps/portal/src/lib/settingsView.ts` |
| M | 13 | 3 | `apps/portal/src/lib/uploadQueue.ts` |
| M | 1 | 1 | `apps/portal/src/shell/DraftLeaveGuard.tsx` |
| M | 5 | 0 | `apps/portal/src/ui/index.ts` |
| M | 5 | 0 | `packages/contracts/src/errors.ts` |
| M | 14 | 0 | `packages/contracts/src/ids.ts` |
| M | 32 | 9 | `packages/contracts/src/layout.ts` |
| M | 24 | 11 | `packages/contracts/src/playlist.ts` |
| M | 12 | 3 | `packages/contracts/src/routes.ts` |
| M | 31 | 13 | `packages/contracts/src/schedule.ts` |

<details><summary>NEW-IMPL: 7 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 74 | 0 | `apps/api/src/document-version.ts` |
| A | 26 | 0 | `apps/portal/src/features/shared/pickerWords.ts` |
| A | 42 | 0 | `apps/portal/src/hooks/useReread.ts` |
| A | 112 | 0 | `apps/portal/src/lib/patchOf.ts` |
| A | 191 | 0 | `apps/portal/src/lib/writeFailure.ts` |
| A | 55 | 0 | `apps/portal/src/shell/LeaveDialog.tsx` |
| A | 206 | 0 | `apps/portal/src/ui/WriteErrorNotice.tsx` |

</details>

<details><summary>TESTS: 57 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 3 | `apps/api/test/apps.integration.test.ts` |
| M | 24 | 25 | `apps/api/test/audit-trail.integration.test.ts` |
| M | 42 | 7 | `apps/api/test/commit-outcome.integration.test.ts` |
| M | 4 | 3 | `apps/api/test/dashboard.integration.test.ts` |
| M | 27 | 8 | `apps/api/test/layouts.integration.test.ts` |
| M | 5 | 7 | `apps/api/test/library.integration.test.ts` |
| M | 38 | 30 | `apps/api/test/playlists.integration.test.ts` |
| M | 27 | 24 | `apps/api/test/publish.integration.test.ts` |
| M | 16 | 13 | `apps/api/test/push.integration.test.ts` |
| M | 222 | 2 | `apps/api/test/races.integration.test.ts` |
| M | 39 | 20 | `apps/api/test/schedules.integration.test.ts` |
| M | 28 | 3 | `apps/api/test/support.ts` |
| M | 3 | 5 | `apps/api/test/upload.integration.test.ts` |
| M | 41 | 8 | `apps/portal/src/api/client.test.ts` |
| M | 78 | 30 | `apps/portal/src/api/endpoints.test.ts` |
| M | 51 | 7 | `apps/portal/src/dialogScans.test-support.tsx` |
| M | 574 | 13 | `apps/portal/src/draftSaves.test-support.tsx` |
| M | 354 | 5 | `apps/portal/src/draftSaves.test.tsx` |
| M | 59 | 0 | `apps/portal/src/features/displays/detail/CanvasTab.test.tsx` |
| M | 2 | 5 | `apps/portal/src/features/displays/detail/ContentCard.test.tsx` |
| M | 3 | 4 | `apps/portal/src/features/displays/detail/ScreenDetail.test.tsx` |
| M | 1 | 0 | `apps/portal/src/features/displays/detail/screenDrafts.test-support.tsx` |
| M | 3 | 4 | `apps/portal/src/features/displays/list/ScreensList.test.tsx` |
| M | 1 | 1 | `apps/portal/src/features/media/detail/MediaDetailForm.test.tsx` |
| A | 76 | 0 | `apps/portal/src/features/media/library/useUploadQueue.test.tsx` |
| M | 20 | 0 | `apps/portal/src/features/settings/AlertsPage.test.tsx` |
| M | 11 | 1 | `apps/portal/src/features/shared/InUseList.test.tsx` |
| M | 2 | 2 | `apps/portal/src/features/users/UsersPage.test.tsx` |
| M | 341 | 3 | `apps/portal/src/hooks/useDraftSave.test.tsx` |
| M | 1 | 0 | `apps/portal/src/hooks/useOpening.test.tsx` |
| M | 43 | 0 | `apps/portal/src/lib/assignedContent.test.ts` |
| M | 22 | 4 | `apps/portal/src/lib/lib.test.ts` |
| M | 45 | 0 | `apps/portal/src/lib/mediaLibraryUploads.test.ts` |
| A | 17 | 0 | `apps/portal/src/lib/patchOf.test-support.ts` |
| A | 237 | 0 | `apps/portal/src/lib/patchOf.test.ts` |
| M | 2 | 2 | `apps/portal/src/lib/playlistEditor.test.ts` |
| M | 16 | 14 | `apps/portal/src/lib/screenDetail.test.ts` |
| M | 26 | 2 | `apps/portal/src/lib/screenDetailCanvas.test.ts` |
| M | 6 | 6 | `apps/portal/src/lib/screensDelete.test.ts` |
| M | 1 | 0 | `apps/portal/src/shell/DraftLeaveGuard.test.tsx` |
| M | 1 | 1 | `apps/portal/src/shellScreens.a11y.test.tsx` |
| A | 72 | 0 | `apps/portal/src/ui/ModalSurface.test.tsx` |
| M | 6 | 5 | `packages/contracts/src/contracts.test.ts` |
| M | 12 | 12 | `packages/contracts/src/portal-v2.test.ts` |
| A | 137 | 0 | `packages/contracts/src/replace.test.ts` |
| M | 3 | 40 | `scripts/eslint-rules/no-write-outside-draft-save.test.ts` |
| A | 294 | 0 | `scripts/eslint-rules/write-error-notice.test.ts` |
| M | 36 | 103 | `scripts/lib/draft-save-lint.test.ts` |
| M | 54 | 0 | `scripts/lib/strictness-lint.test.ts` |
| A | 167 | 0 | `scripts/lib/write-error-notice-lint.test.ts` |
| M | 10 | 1 | `tests/e2e/03-isolation.spec.ts` |
| M | 22 | 1 | `tests/e2e/12-layouts-portal.spec.ts` |
| M | 2 | 1 | `tests/e2e/14-roles.spec.ts` |
| M | 26 | 5 | `tests/e2e/support/operator.ts` |
| M | 11 | 1 | `tests/integration/audit-failure.test.ts` |
| M | 124 | 20 | `tests/integration/cross-org.test.ts` |
| M | 8 | 10 | `tests/integration/media-worker.test.ts` |

</details>

<details><summary>RULES: 6 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 59 | 10 | `eslint.config.js` |
| M | 2 | 0 | `scripts/eslint-rules/index.ts` |
| M | 9 | 58 | `scripts/eslint-rules/no-write-outside-draft-save.ts` |
| A | 454 | 0 | `scripts/eslint-rules/write-error-notice.ts` |
| M | 62 | 40 | `scripts/lib/draft-save-map.ts` |
| M | 3 | 3 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 4 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 17 | 16 | `apps/portal/src/features/shared/README.md` |
| M | 33 | 3 | `apps/portal/src/ui/README.md` |
| M | 2 | 2 | `docs/portal-v2/stage-b.md` |
| M | 1 | 1 | `docs/prototype-m0.md` |

</details>

<details><summary>OTHER: 1 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 20 | 5 | `apps/api/scripts/live-check.mjs` |

</details>

### PR #67: `refactor/poteto-pyramid-group-e-small`

- **Group:** E
- **Merge commit:** `62aaae4f48beb2978f8c5c25981407bee8285507`
- **Merged:** 2026-11-30 20:09:40 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #67 from tinnox-au/refactor/poteto-pyramid-group-e-small
- **Diff:** 166 files, +8,118 / −1,048

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 92 | 885 | 644 | +241 |
| NEW-IMPL | 12 | 1,037 | 0 | +1,037 |
| TESTS | 48 | 5,342 | 183 | +5,159 |
| RULES | 6 | 735 | 210 | +525 |
| DOCS | 5 | 110 | 6 | +104 |
| OTHER | 3 | 9 | 5 | +4 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **166** | **8,118** | **1,048** | **+7,070** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 5 | 0 | `apps/player-web/build/shell-plugin.d.mts` |
| M | 25 | 1 | `apps/player-web/build/shell-plugin.mjs` |
| M | 72 | 1 | `apps/player-web/src/core/retry-after.ts` |
| M | 62 | 9 | `apps/player-web/src/platform/api.ts` |
| M | 18 | 27 | `apps/player-web/sw/sw.ts` |
| M | 5 | 0 | `apps/portal/src/App.tsx` |
| M | 42 | 3 | `apps/portal/src/api/client.ts` |
| M | 18 | 2 | `apps/portal/src/api/index.ts` |
| M | 14 | 9 | `apps/portal/src/features/alerts/AlertConfirmPage.tsx` |
| M | 2 | 5 | `apps/portal/src/features/apps/AppEditor.tsx` |
| M | 2 | 3 | `apps/portal/src/features/apps/AppsPage.tsx` |
| M | 19 | 16 | `apps/portal/src/features/audit/AuditObject.tsx` |
| M | 12 | 8 | `apps/portal/src/features/audit/AuditPage.tsx` |
| M | 0 | 9 | `apps/portal/src/features/audit/audit.css` |
| M | 2 | 2 | `apps/portal/src/features/audit/useAuditNames.ts` |
| M | 7 | 3 | `apps/portal/src/features/dashboard/DashboardPage.tsx` |
| M | 4 | 2 | `apps/portal/src/features/dashboard/LibraryCard.tsx` |
| M | 6 | 10 | `apps/portal/src/features/dashboard/PushCard.tsx` |
| M | 5 | 4 | `apps/portal/src/features/dashboard/ScreensCard.tsx` |
| M | 0 | 6 | `apps/portal/src/features/dashboard/dashboard.css` |
| M | 11 | 10 | `apps/portal/src/features/displays/detail/AlertsTab.tsx` |
| M | 3 | 7 | `apps/portal/src/features/displays/detail/CanvasTab.tsx` |
| M | 7 | 6 | `apps/portal/src/features/displays/detail/ContentCard.tsx` |
| M | 15 | 11 | `apps/portal/src/features/displays/list/ScreensList.tsx` |
| M | 0 | 3 | `apps/portal/src/features/displays/list/screensList.css` |
| M | 2 | 2 | `apps/portal/src/features/displays/wizard/WizardSteps.tsx` |
| M | 0 | 3 | `apps/portal/src/features/displays/wizard/wizard.css` |
| M | 2 | 4 | `apps/portal/src/features/layouts/LayoutPreview.tsx` |
| M | 2 | 7 | `apps/portal/src/features/layouts/LayoutZoneFields.tsx` |
| M | 6 | 6 | `apps/portal/src/features/layouts/LayoutsPage.tsx` |
| M | 0 | 6 | `apps/portal/src/features/layouts/layouts.css` |
| M | 5 | 13 | `apps/portal/src/features/media/detail/MediaDetailForm.tsx` |
| M | 2 | 1 | `apps/portal/src/features/media/detail/MediaDetailsCard.tsx` |
| M | 0 | 3 | `apps/portal/src/features/media/detail/media-detail.css` |
| M | 4 | 5 | `apps/portal/src/features/media/library/AddMediaDialog.tsx` |
| M | 4 | 1 | `apps/portal/src/features/media/library/FolderChips.tsx` |
| M | 14 | 18 | `apps/portal/src/features/media/library/MediaLibrary.tsx` |
| M | 1 | 0 | `apps/portal/src/features/media/library/MediaParts.tsx` |
| M | 0 | 2 | `apps/portal/src/features/media/library/mediaLibrary.css` |
| M | 6 | 9 | `apps/portal/src/features/playlists/PlaylistsPage.tsx` |
| M | 3 | 2 | `apps/portal/src/features/playlists/editor/DetailsCard.tsx` |
| M | 3 | 9 | `apps/portal/src/features/playlists/editor/LibraryCard.tsx` |
| M | 10 | 3 | `apps/portal/src/features/playlists/editor/PlaylistEditor.tsx` |
| M | 5 | 6 | `apps/portal/src/features/playlists/editor/SequenceTile.tsx` |
| M | 0 | 2 | `apps/portal/src/features/playlists/editor/playlistEditor.css` |
| M | 10 | 13 | `apps/portal/src/features/push/PushDialog.tsx` |
| M | 4 | 4 | `apps/portal/src/features/push/push.css` |
| M | 2 | 5 | `apps/portal/src/features/schedules/ScheduleEditor.tsx` |
| M | 7 | 7 | `apps/portal/src/features/schedules/SchedulesPage.tsx` |
| M | 0 | 3 | `apps/portal/src/features/schedules/schedules.css` |
| M | 7 | 11 | `apps/portal/src/features/settings/FoldersOverview.tsx` |
| M | 2 | 5 | `apps/portal/src/features/settings/TagsPage.tsx` |
| M | 0 | 3 | `apps/portal/src/features/settings/settings.css` |
| M | 5 | 5 | `apps/portal/src/features/shared/PickRow.tsx` |
| M | 2 | 3 | `apps/portal/src/features/shared/ScreenPickerDialog.tsx` |
| M | 6 | 5 | `apps/portal/src/features/shared/TagChecklist.tsx` |
| M | 1 | 0 | `apps/portal/src/features/shared/index.ts` |
| M | 0 | 9 | `apps/portal/src/features/shared/shared.css` |
| M | 7 | 3 | `apps/portal/src/features/styleguide/FormSections.tsx` |
| M | 110 | 87 | `apps/portal/src/features/styleguide/FoundationSections.tsx` |
| M | 10 | 6 | `apps/portal/src/features/styleguide/SurfaceSections.tsx` |
| M | 1 | 9 | `apps/portal/src/features/users/InvitesCard.tsx` |
| M | 3 | 4 | `apps/portal/src/features/users/UsersPage.tsx` |
| M | 4 | 4 | `apps/portal/src/lib/activity.ts` |
| M | 16 | 7 | `apps/portal/src/lib/apps.ts` |
| M | 3 | 3 | `apps/portal/src/lib/auditView.ts` |
| M | 5 | 8 | `apps/portal/src/lib/authError.ts` |
| M | 7 | 15 | `apps/portal/src/lib/dashboard.ts` |
| M | 36 | 1 | `apps/portal/src/lib/mediaDetailFacts.ts` |
| M | 5 | 3 | `apps/portal/src/lib/playlistEditor.ts` |
| M | 6 | 4 | `apps/portal/src/lib/screenDetailCanvas.ts` |
| M | 7 | 10 | `apps/portal/src/lib/users.ts` |
| M | 5 | 8 | `apps/portal/src/session/SessionContext.tsx` |
| M | 10 | 10 | `apps/portal/src/shell/AccountMenu.tsx` |
| M | 36 | 28 | `apps/portal/src/shell/AppShell.tsx` |
| M | 3 | 0 | `apps/portal/src/shell/DraftLeaveGuard.tsx` |
| M | 5 | 7 | `apps/portal/src/shell/PageHeader.tsx` |
| M | 7 | 6 | `apps/portal/src/shell/Sidebar.tsx` |
| M | 0 | 4 | `apps/portal/src/styles/chips.css` |
| M | 8 | 21 | `apps/portal/src/styles/controls.css` |
| M | 0 | 3 | `apps/portal/src/styles/nav.css` |
| M | 0 | 9 | `apps/portal/src/styles/shell.css` |
| M | 0 | 3 | `apps/portal/src/styles/surface.css` |
| M | 13 | 12 | `apps/portal/src/styles/table.css` |
| M | 6 | 2 | `apps/portal/src/ui/Breadcrumb.tsx` |
| M | 15 | 11 | `apps/portal/src/ui/Chip.tsx` |
| M | 36 | 13 | `apps/portal/src/ui/DataTable.tsx` |
| M | 20 | 5 | `apps/portal/src/ui/StatusPill.tsx` |
| M | 4 | 5 | `apps/portal/src/ui/Tile.tsx` |
| M | 2 | 0 | `apps/portal/src/ui/index.ts` |
| M | 23 | 1 | `apps/portal/vite.config.ts` |
| M | 1 | 0 | `packages/domain/src/index.ts` |

<details><summary>NEW-IMPL: 12 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| A | 68 | 0 | `apps/player-web/sw/deadline.ts` |
| A | 45 | 0 | `apps/player-web/sw/navigation.ts` |
| A | 32 | 0 | `apps/portal/src/api/servedBuild.ts` |
| A | 36 | 0 | `apps/portal/src/features/shared/Guidance.tsx` |
| A | 72 | 0 | `apps/portal/src/hooks/useNewerBuild.ts` |
| A | 68 | 0 | `apps/portal/src/lib/buildId.ts` |
| A | 253 | 0 | `apps/portal/src/lib/guidance.ts` |
| A | 94 | 0 | `apps/portal/src/lib/urlMarker.ts` |
| A | 63 | 0 | `apps/portal/src/shell/NewBuildNotice.tsx` |
| A | 43 | 0 | `apps/portal/src/shell/UnsavedWork.ts` |
| A | 60 | 0 | `apps/portal/src/ui/Truncate.tsx` |
| A | 203 | 0 | `packages/domain/src/viewer-wording.ts` |

</details>

<details><summary>TESTS: 48 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 24 | 1 | `apps/player-web/src/build-checks.test.ts` |
| M | 129 | 3 | `apps/player-web/src/core/retry-after.test.ts` |
| A | 142 | 0 | `apps/player-web/src/platform/api.property.test.ts` |
| A | 160 | 0 | `apps/player-web/src/platform/api.test-support.ts` |
| M | 167 | 0 | `apps/player-web/src/platform/api.test.ts` |
| A | 139 | 0 | `apps/player-web/sw/deadline.test.ts` |
| A | 102 | 0 | `apps/player-web/sw/navigation.test.ts` |
| M | 26 | 4 | `apps/portal/src/a11y.test-support.ts` |
| M | 61 | 2 | `apps/portal/src/api/client.test.ts` |
| A | 35 | 0 | `apps/portal/src/api/servedBuild.test.ts` |
| M | 11 | 11 | `apps/portal/src/dialogScans.test-support.tsx` |
| M | 14 | 4 | `apps/portal/src/dialogs.a11y.test.tsx` |
| M | 45 | 1 | `apps/portal/src/features/alerts/AlertConfirmPage.test.tsx` |
| A | 83 | 0 | `apps/portal/src/features/shared/Guidance.test.tsx` |
| A | 123 | 0 | `apps/portal/src/hooks/useNewerBuild.test.tsx` |
| M | 4 | 1 | `apps/portal/src/lib/activity.test.ts` |
| M | 10 | 0 | `apps/portal/src/lib/apps.test.ts` |
| M | 2 | 2 | `apps/portal/src/lib/auditView.test.ts` |
| A | 50 | 0 | `apps/portal/src/lib/buildId.test.ts` |
| A | 102 | 0 | `apps/portal/src/lib/guidance.test.ts` |
| M | 14 | 0 | `apps/portal/src/lib/mediaDetailFacts.test.ts` |
| A | 150 | 0 | `apps/portal/src/lib/urlMarker.router.test.tsx` |
| A | 80 | 0 | `apps/portal/src/lib/urlMarker.test-support.ts` |
| A | 160 | 0 | `apps/portal/src/lib/urlMarker.test.ts` |
| M | 4 | 4 | `apps/portal/src/lib/users.test.ts` |
| A | 395 | 0 | `apps/portal/src/pageScans.test-support.tsx` |
| A | 144 | 0 | `apps/portal/src/pages.a11y.test.tsx` |
| M | 80 | 1 | `apps/portal/src/session/SessionContext.test.tsx` |
| A | 65 | 0 | `apps/portal/src/shell/AccountMenu.test.tsx` |
| A | 162 | 0 | `apps/portal/src/shell/NewBuildNotice.test.tsx` |
| M | 52 | 14 | `apps/portal/src/shellScreens.a11y.test.tsx` |
| A | 106 | 0 | `apps/portal/src/ui/Truncate.test.tsx` |
| A | 77 | 0 | `apps/portal/src/ui/scrollRegions.test.tsx` |
| A | 298 | 0 | `apps/portal/src/viewerTexts.test.tsx` |
| A | 139 | 0 | `scripts/eslint-rules/no-raw-address.test.ts` |
| M | 259 | 0 | `scripts/lib/banned-patterns-lint.test.ts` |
| M | 26 | 11 | `scripts/lib/playwright-configs.test.ts` |
| A | 114 | 0 | `scripts/lib/raw-address-lint.test.ts` |
| A | 309 | 0 | `scripts/lib/stylesheet-scan.test.ts` |
| A | 164 | 0 | `scripts/lib/transport-lint.test.ts` |
| M | 34 | 77 | `tests/e2e/09-review-round-2.spec.ts` |
| A | 293 | 0 | `tests/e2e/17-rendering-properties.spec.ts` |
| M | 68 | 31 | `tests/e2e/support/player-screens.ts` |
| A | 235 | 0 | `tests/e2e/support/rendering-probes.ts` |
| A | 368 | 0 | `tests/e2e/support/rendering.test-support.ts` |
| A | 6 | 0 | `tests/e2e/support/stackless-browser.ts` |
| A | 59 | 0 | `tests/e2e/support/stackless-player.ts` |
| M | 52 | 16 | `tests/support/component-axe.ts` |

</details>

<details><summary>RULES: 6 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 221 | 6 | `eslint.config.js` |
| M | 2 | 0 | `scripts/eslint-rules/index.ts` |
| A | 162 | 0 | `scripts/eslint-rules/no-raw-address.ts` |
| A | 327 | 0 | `scripts/lib/stylesheet-scan.ts` |
| M | 17 | 200 | `scripts/lib/viewer-wording.ts` |
| M | 6 | 4 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 5 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 13 | 0 | `apps/portal/README.md` |
| M | 18 | 0 | `apps/portal/src/features/shared/README.md` |
| M | 32 | 6 | `apps/portal/src/ui/README.md` |
| M | 5 | 0 | `docs/player-protocol-v1.md` |
| M | 42 | 0 | `tests/README.md` |

</details>

<details><summary>OTHER: 3 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `apps/player-web/sw/tsconfig.json` |
| M | 6 | 4 | `tests/playwright.layout.config.ts` |
| M | 2 | 0 | `vitest.config.ts` |

</details>

### PR #68: `refactor/poteto-pyramid-group-e-review-fixes`

- **Group:** E
- **Merge commit:** `ed7c48f6366eb1db78c8cb28c286765999b1f774`
- **Merged:** 2026-12-01 00:06:05 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #68 from tinnox-au/refactor/poteto-pyramid-group-e-review-fixes
- **Diff:** 72 files, +2,775 / −492

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 27 | 472 | 191 | +281 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 32 | 1,837 | 152 | +1,685 |
| RULES | 4 | 142 | 33 | +109 |
| DOCS | 9 | 324 | 116 | +208 |
| OTHER | 0 | 0 | 0 | 0 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **72** | **2,775** | **492** | **+2,283** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 4 | 2 | `apps/api/src/document-version.ts` |
| M | 12 | 14 | `apps/player-web/src/core/retry-after.ts` |
| M | 6 | 0 | `apps/player-web/src/core/timing.ts` |
| M | 12 | 3 | `apps/player-web/src/platform/api.ts` |
| M | 8 | 5 | `apps/player-web/sw/deadline.ts` |
| M | 10 | 7 | `apps/portal/src/api/client.ts` |
| M | 2 | 2 | `apps/portal/src/api/index.ts` |
| M | 10 | 2 | `apps/portal/src/api/servedBuild.ts` |
| M | 28 | 8 | `apps/portal/src/features/apps/AppEditor.tsx` |
| M | 24 | 13 | `apps/portal/src/features/displays/detail/useScreenDrafts.ts` |
| M | 10 | 3 | `apps/portal/src/features/displays/wizard/useWizardDrafts.ts` |
| M | 2 | 2 | `apps/portal/src/features/displays/wizard/wizard.css` |
| M | 54 | 23 | `apps/portal/src/features/media/detail/MediaEditor.tsx` |
| M | 34 | 7 | `apps/portal/src/features/playlists/editor/PlaylistEditor.tsx` |
| M | 4 | 3 | `apps/portal/src/features/shared/pickerWords.ts` |
| M | 72 | 20 | `apps/portal/src/hooks/useDraftSave.ts` |
| M | 21 | 4 | `apps/portal/src/hooks/useNewerBuild.ts` |
| M | 1 | 1 | `apps/portal/src/lib/mediaDetailDraft.ts` |
| M | 9 | 4 | `apps/portal/src/lib/patchOf.ts` |
| M | 16 | 3 | `apps/portal/src/lib/urlMarker.ts` |
| M | 28 | 14 | `apps/portal/src/lib/writeFailure.ts` |
| M | 4 | 18 | `apps/portal/src/session/SessionContext.tsx` |
| M | 53 | 24 | `apps/portal/src/shell/NewBuildNotice.tsx` |
| M | 25 | 1 | `apps/portal/src/styles/shell.css` |
| M | 9 | 0 | `apps/portal/src/ui/Truncate.tsx` |
| M | 7 | 6 | `apps/portal/src/ui/WriteErrorNotice.tsx` |
| M | 7 | 2 | `packages/contracts/src/ids.ts` |

<details><summary>TESTS: 32 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `apps/api/test/races.integration.test.ts` |
| M | 63 | 17 | `apps/player-web/src/core/retry-after.test.ts` |
| M | 79 | 13 | `apps/player-web/src/platform/api.property.test.ts` |
| M | 60 | 5 | `apps/player-web/src/platform/api.test-support.ts` |
| M | 17 | 1 | `apps/portal/src/dialogScans.test-support.tsx` |
| M | 4 | 0 | `apps/portal/src/dialogs.a11y.test.tsx` |
| M | 192 | 27 | `apps/portal/src/draftSaves.test-support.tsx` |
| M | 217 | 11 | `apps/portal/src/draftSaves.test.tsx` |
| M | 4 | 2 | `apps/portal/src/features/displays/detail/CanvasTab.test.tsx` |
| M | 8 | 2 | `apps/portal/src/features/settings/AlertsPage.test.tsx` |
| M | 103 | 0 | `apps/portal/src/hooks/useDraftSave.test.tsx` |
| M | 50 | 1 | `apps/portal/src/hooks/useNewerBuild.test.tsx` |
| A | 75 | 0 | `apps/portal/src/lib/buildIdMeta.test.ts` |
| M | 2 | 0 | `apps/portal/src/lib/guidance.test.ts` |
| M | 2 | 0 | `apps/portal/src/lib/urlMarker.router.test.tsx` |
| M | 20 | 3 | `apps/portal/src/lib/urlMarker.test.ts` |
| M | 24 | 3 | `apps/portal/src/pageScans.test-support.tsx` |
| M | 46 | 0 | `apps/portal/src/pages.a11y.test.tsx` |
| M | 94 | 5 | `apps/portal/src/session/SessionContext.test.tsx` |
| M | 2 | 0 | `apps/portal/src/shell/DraftLeaveGuard.test.tsx` |
| M | 8 | 0 | `apps/portal/src/shell/NewBuildNotice.test.tsx` |
| M | 102 | 1 | `apps/portal/src/shellScreens.a11y.test.tsx` |
| M | 54 | 0 | `apps/portal/src/ui/Truncate.test.tsx` |
| M | 7 | 1 | `apps/portal/src/viewerTexts.test.tsx` |
| M | 18 | 5 | `packages/contracts/src/replace.test.ts` |
| M | 18 | 0 | `scripts/lib/banned-patterns-lint.test.ts` |
| M | 83 | 8 | `scripts/lib/stylesheet-scan.test.ts` |
| M | 248 | 0 | `scripts/lib/transport-lint.test.ts` |
| M | 118 | 8 | `tests/e2e/17-rendering-properties.spec.ts` |
| M | 5 | 1 | `tests/e2e/support/rendering-probes.ts` |
| M | 21 | 7 | `tests/integration/cross-org.test.ts` |
| M | 92 | 30 | `tests/support/component-axe.ts` |

</details>

<details><summary>RULES: 4 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 51 | 20 | `eslint.config.js` |
| M | 12 | 1 | `scripts/lib/draft-save-map.ts` |
| M | 75 | 8 | `scripts/lib/stylesheet-scan.ts` |
| M | 4 | 4 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 9 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 12 | 7 | `apps/player-web/README.md` |
| M | 6 | 4 | `apps/portal/README.md` |
| M | 3 | 3 | `apps/portal/src/features/shared/README.md` |
| M | 4 | 4 | `apps/portal/src/ui/README.md` |
| M | 293 | 96 | `docs/coding_guide/poteto_pyramid/adoption-plan.md` |
| M | 1 | 1 | `docs/decisions-2026-11.md` |
| M | 1 | 1 | `docs/player-protocol-v1.md` |
| M | 2 | 0 | `docs/portal-v2/stage-b.md` |
| M | 2 | 0 | `docs/portal-v2/stage-c.md` |

</details>

### PR #69: `refactor/poteto-pyramid-group-f`

- **Group:** F
- **Merge commit:** `167d5eca8d3aa1099cbe482477ad71a255c37b86`
- **Merged:** 2026-12-01 15:42:40 +1100 (Australia/Melbourne)
- **Title:** Merge pull request #69 from tinnox-au/refactor/poteto-pyramid-group-f
- **Diff:** 167 files, +14,035 / −562

| Category | Files | + lines | − lines | Net |
| --- | ---: | ---: | ---: | ---: |
| REFACTOR-existing | 32 | 78 | 10 | +68 |
| NEW-IMPL | 0 | 0 | 0 | 0 |
| TESTS | 90 | 3,694 | 314 | +3,380 |
| RULES | 20 | 3,302 | 43 | +3,259 |
| DOCS | 16 | 6,240 | 174 | +6,066 |
| OTHER | 9 | 721 | 21 | +700 |
| LOCK/GENERATED | 0 | 0 | 0 | 0 |
| **Total** | **167** | **14,035** | **562** | **+13,473** |

Modified (or deleted/renamed) production files:

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 0 | `apps/api/src/alerts.ts` |
| M | 3 | 0 | `apps/api/src/auth/device.ts` |
| M | 5 | 0 | `apps/api/src/auth/permissions.ts` |
| M | 2 | 0 | `apps/api/src/document-version.ts` |
| M | 4 | 0 | `apps/api/src/errors.ts` |
| M | 2 | 0 | `apps/api/src/routes/alert-recipients.ts` |
| M | 2 | 0 | `apps/api/src/routes/auth.ts` |
| M | 2 | 0 | `apps/api/src/routes/displays.ts` |
| M | 2 | 0 | `apps/api/src/routes/media.ts` |
| M | 2 | 0 | `apps/api/src/routes/members.ts` |
| M | 4 | 0 | `apps/api/src/routes/player.ts` |
| M | 2 | 0 | `apps/player-web/src/core/retry-after.ts` |
| M | 2 | 0 | `apps/portal/src/api/client.ts` |
| M | 2 | 0 | `apps/portal/src/api/servedBuild.ts` |
| M | 2 | 0 | `apps/portal/src/features/push/PushContext.tsx` |
| M | 2 | 0 | `apps/portal/src/features/users/UsersPage.tsx` |
| M | 4 | 0 | `apps/portal/src/hooks/useDraftSave.ts` |
| M | 2 | 0 | `apps/portal/src/hooks/useReread.ts` |
| M | 1 | 0 | `apps/portal/src/lib/buildId.ts` |
| M | 1 | 0 | `apps/portal/src/lib/patchOf.ts` |
| M | 1 | 0 | `apps/portal/src/lib/writeFailure.ts` |
| M | 2 | 0 | `apps/portal/src/ui/Avatar.tsx` |
| M | 2 | 1 | `apps/portal/src/ui/Truncate.tsx` |
| M | 2 | 0 | `packages/contracts/src/errors.ts` |
| M | 8 | 6 | `packages/contracts/src/responses.ts` |
| M | 5 | 0 | `packages/db/src/change.ts` |
| M | 1 | 0 | `packages/db/src/database.ts` |
| M | 1 | 0 | `packages/db/src/outcome.ts` |
| M | 4 | 0 | `packages/db/src/sec.ts` |
| M | 1 | 0 | `packages/db/src/tx.ts` |
| M | 1 | 3 | `packages/domain/src/delivery-state.ts` |
| M | 2 | 0 | `packages/domain/src/planned.ts` |

<details><summary>TESTS: 90 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 1 | 1 | `apps/api/src/alerts.test.ts` |
| M | 1 | 1 | `apps/api/src/auth/oidc.test.ts` |
| M | 1 | 1 | `apps/api/src/auth/permissions.test.ts` |
| A | 28 | 0 | `apps/api/src/auth/session.test.ts` |
| M | 7 | 5 | `apps/api/src/config.test.ts` |
| M | 1 | 1 | `apps/api/src/mail.test.ts` |
| M | 6 | 6 | `apps/api/test/abuse.integration.test.ts` |
| M | 92 | 80 | `apps/api/test/commit-outcome.integration.test.ts` |
| M | 3 | 3 | `apps/api/test/display-delete.integration.test.ts` |
| M | 5 | 5 | `apps/api/test/members.integration.test.ts` |
| M | 3 | 3 | `apps/api/test/pairing.integration.test.ts` |
| M | 5 | 5 | `apps/api/test/player.integration.test.ts` |
| M | 2 | 2 | `apps/api/test/publish.integration.test.ts` |
| M | 10 | 4 | `apps/api/test/races.integration.test.ts` |
| M | 1 | 0 | `apps/api/test/response-contract.ts` |
| M | 2 | 1 | `apps/api/test/revocation-window.integration.test.ts` |
| M | 2 | 2 | `apps/api/test/roles.integration.test.ts` |
| M | 10 | 10 | `apps/api/test/upload.integration.test.ts` |
| M | 13 | 9 | `apps/player-web/src/build-checks.test.ts` |
| M | 3 | 3 | `apps/player-web/src/core/staging.test.ts` |
| M | 1 | 1 | `apps/player-web/src/platform/api.property.test.ts` |
| M | 2 | 2 | `apps/player-web/src/platform/idb-store.test.ts` |
| M | 1 | 1 | `apps/player-web/sw/deadline.test.ts` |
| M | 1 | 1 | `apps/portal/src/api/client.test.ts` |
| A | 18 | 0 | `apps/portal/src/build-checks.test.ts` |
| M | 1 | 0 | `apps/portal/src/dialogs.a11y.test.tsx` |
| M | 1 | 0 | `apps/portal/src/draftSaves.test-support.tsx` |
| M | 1 | 1 | `apps/portal/src/draftSaves.test.tsx` |
| M | 1 | 1 | `apps/portal/src/hooks/useDraftSave.test.tsx` |
| M | 1 | 1 | `apps/portal/src/lib/buildId.test.ts` |
| M | 1 | 0 | `apps/portal/src/lib/guidance.test.ts` |
| M | 1 | 0 | `apps/portal/src/pageScans.test-support.tsx` |
| M | 2 | 0 | `apps/portal/src/pages.a11y.test.tsx` |
| M | 1 | 0 | `apps/portal/src/viewerTexts.test.tsx` |
| M | 1 | 1 | `packages/app-render/src/build-checks.test.ts` |
| M | 1 | 1 | `packages/contracts/src/contracts.test.ts` |
| M | 1 | 1 | `packages/db/src/audit-debt-guard.test.ts` |
| M | 1 | 1 | `packages/db/src/tx.test.ts` |
| M | 1 | 1 | `packages/db/test/audit-debt-guard.integration.test.ts` |
| M | 5 | 4 | `packages/db/test/catalogue.integration.test.ts` |
| M | 2 | 2 | `packages/db/test/migrate.integration.test.ts` |
| M | 1 | 1 | `packages/db/test/migration-0012.integration.test.ts` |
| M | 6 | 6 | `packages/db/test/migration-0013.integration.test.ts` |
| M | 4 | 4 | `packages/db/test/migration-0014.integration.test.ts` |
| M | 1 | 1 | `packages/db/test/migration-0017.integration.test.ts` |
| M | 2 | 1 | `packages/db/test/pairing-model.integration.test.ts` |
| M | 10 | 10 | `packages/db/test/rls.integration.test.ts` |
| M | 5 | 5 | `packages/db/test/sec.integration.test.ts` |
| M | 2 | 2 | `packages/db/test/stage-b-layouts.integration.test.ts` |
| M | 2 | 2 | `packages/db/test/stage-b-schedules.integration.test.ts` |
| M | 2 | 1 | `packages/domain/src/schedule.property.test.ts` |
| M | 2 | 0 | `packages/domain/src/schedule.test-support.ts` |
| M | 1 | 1 | `scripts/eslint-rules/sql-fragments.test.ts` |
| M | 1 | 1 | `scripts/lib/a11y-rules.test.ts` |
| M | 2 | 2 | `scripts/lib/audit-row-scan.test.ts` |
| A | 1,535 | 0 | `scripts/lib/controls-check.test.ts` |
| M | 321 | 0 | `scripts/lib/db-access-lint.test.ts` |
| M | 2 | 2 | `scripts/lib/legacy-transaction-lint.test.ts` |
| M | 29 | 0 | `scripts/lib/migrations-check.test.ts` |
| A | 580 | 0 | `scripts/lib/mutations-check.test.ts` |
| A | 626 | 0 | `scripts/lib/shortcuts-check.test.ts` |
| M | 3 | 0 | `scripts/lib/stylesheet-scan.test.ts` |
| M | 1 | 1 | `scripts/lib/transport-lint.test.ts` |
| A | 77 | 0 | `scripts/lib/vitest-projects.test.ts` |
| M | 6 | 6 | `tests/e2e/01-journey.spec.ts` |
| M | 1 | 1 | `tests/e2e/03-isolation.spec.ts` |
| M | 1 | 1 | `tests/e2e/04-portal-details.spec.ts` |
| M | 2 | 2 | `tests/e2e/05-hardening.spec.ts` |
| M | 1 | 1 | `tests/e2e/07-apps-player.spec.ts` |
| M | 1 | 1 | `tests/e2e/08-apps-portal.spec.ts` |
| M | 5 | 5 | `tests/e2e/14-roles.spec.ts` |
| M | 3 | 3 | `tests/e2e/15-alerts.spec.ts` |
| M | 1 | 1 | `tests/e2e/16-screen-delete.spec.ts` |
| M | 2 | 0 | `tests/e2e/17-rendering-properties.spec.ts` |
| M | 2 | 0 | `tests/e2e/support/rendering.test-support.ts` |
| M | 1 | 0 | `tests/e2e/support/viewer-walk.ts` |
| M | 1 | 1 | `tests/integration/administrator-credential-refusal.test.ts` |
| M | 1 | 1 | `tests/integration/alert-episode-model.test.ts` |
| M | 5 | 2 | `tests/integration/audit-failure.test.ts` |
| M | 5 | 5 | `tests/integration/backup-restore-check.test.ts` |
| M | 3 | 3 | `tests/integration/credential-audit.test.ts` |
| M | 9 | 9 | `tests/integration/cross-org.test.ts` |
| M | 4 | 4 | `tests/integration/display-alerts.test.ts` |
| M | 4 | 4 | `tests/integration/media-worker.test.ts` |
| M | 9 | 9 | `tests/integration/pairing-and-credentials.test.ts` |
| M | 43 | 31 | `tests/integration/production-refusal.test.ts` |
| M | 101 | 5 | `tests/integration/reauth.test.ts` |
| M | 2 | 2 | `tests/integration/roles-matrix.test.ts` |
| M | 23 | 14 | `tests/integration/session-csrf.test.ts` |
| M | 2 | 2 | `tests/integration/session-revoke-all.test.ts` |

</details>

<details><summary>RULES: 20 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 18 | 2 | `.github/workflows/ci.yml` |
| M | 184 | 32 | `eslint.config.js` |
| M | 5 | 0 | `packages/db/src/audit-debt-guard.ts` |
| M | 1 | 0 | `packages/db/test/catalogue/never-mapped.ts` |
| M | 5 | 2 | `scripts/eslint-rules/no-legacy-transaction.ts` |
| M | 1 | 0 | `scripts/eslint-rules/no-raw-audit-insert.ts` |
| M | 1 | 0 | `scripts/eslint-rules/no-read-in-effect.ts` |
| M | 1 | 0 | `scripts/eslint-rules/no-write-outside-draft-save.ts` |
| M | 1 | 0 | `scripts/eslint-rules/write-error-notice.ts` |
| M | 1 | 0 | `scripts/lib/a11y-rules.ts` |
| A | 1,626 | 0 | `scripts/lib/controls-check.ts` |
| M | 2 | 0 | `scripts/lib/e2e-workflow-check.ts` |
| M | 14 | 5 | `scripts/lib/migrations-check.ts` |
| A | 756 | 0 | `scripts/lib/mutations-check.ts` |
| M | 3 | 0 | `scripts/lib/playwright-configs.ts` |
| M | 1 | 0 | `scripts/lib/pointer-writer-check.ts` |
| A | 677 | 0 | `scripts/lib/shortcuts-check.ts` |
| M | 2 | 0 | `scripts/lib/stylesheet-scan.ts` |
| M | 1 | 0 | `scripts/lib/worker-runtime-check.ts` |
| M | 2 | 2 | `tests/test-counts.json` |

</details>

<details><summary>DOCS: 16 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 24 | 17 | `.cursor/BUGBOT.md` |
| M | 24 | 17 | `AGENTS.md` |
| M | 230 | 65 | `docs/coding_guide/poteto_pyramid/adoption-plan.md` |
| M | 2 | 2 | `docs/decisions-2026-11.md` |
| M | 2 | 0 | `docs/dev-handoff.md` |
| M | 2 | 0 | `docs/player-protocol-v1.md` |
| M | 3 | 1 | `docs/portal-v2/stage-c-alerts.md` |
| M | 2 | 2 | `docs/portal-v2/stage-c.md` |
| M | 2 | 0 | `docs/prototype-validation.md` |
| M | 71 | 67 | `docs/security/control-matrix.md` |
| A | 2,343 | 0 | `docs/security/controls.json` |
| A | 2,843 | 0 | `docs/security/mutations.json` |
| M | 3 | 1 | `docs/security/threat-model.md` |
| A | 673 | 0 | `docs/shortcuts.json` |
| M | 1 | 1 | `docs/yodeck-gap-analysis-2026-11-28.md` |
| M | 15 | 1 | `tests/README.md` |

</details>

<details><summary>OTHER: 9 files</summary>

| Status | + | − | Path |
| --- | ---: | ---: | --- |
| M | 2 | 0 | `apps/media-worker/scripts/direct-check.mjs` |
| M | 3 | 0 | `package.json` |
| A | 156 | 0 | `scripts/controls.ts` |
| M | 2 | 0 | `scripts/lib/provision.ts` |
| A | 90 | 0 | `scripts/lib/vitest-projects.ts` |
| A | 383 | 0 | `scripts/mutations.ts` |
| M | 2 | 0 | `scripts/seed.ts` |
| A | 71 | 0 | `scripts/shortcuts.ts` |
| M | 12 | 21 | `vitest.config.ts` |

</details>

