---
contract: status/v2
repo: tinnox-au/tinnox-cms
initiative: TINNOX CMS
key: CMS
next_id: 63
phase: Not written yet: one sentence on what this project is and where it stands
gate: -
seeded: 17 Nov 2026 by status init
reviewed: never
---

<!-- Change this file only through the status CLI (one card per call). Every row is a card with a permanent id;
     the section it sits in is its column. No hashes, no counts. Dates are AEDT. -->

## You decide

| Id | Decision | With | Since |
|---|---|---|---|
| CMS-56 | Device supervisor on Debian's Node 20 (as built) or Node 22 from the Node project (as the plan says): choose | - | 3 Dec |
| CMS-57 | Device Wi-Fi: WPA3 login fails at random on the Pi's chip. Choose Ethernet default, a per-device setting or a recovery; check the tender packs | - | 3 Dec |

## Waiting on others

None.

## Backlog

| Id | Card | Agreed | PR | Since |
|---|---|---|---|---|
| CMS-3 | Apps that use outside data (weather and similar); needs the P2-06 threat review first | proposed | - | 17 Nov |
| CMS-6 | Screen-reader listening pass (VoiceOver or NVDA) on the portal before customers rely on it; start with the schedule editor | proposed | - | 17 Nov |
| CMS-14 | Emergency messages and takeover (stage C): override what chosen screens show, then return them to their content | proposed | - | 19 Nov |
| CMS-16 | Playback report (stage C): what each screen played and when, from player reports | proposed | - | 19 Nov |
| CMS-17 | Audio and PDF media (stage C): the Planned Audio and Documents entries in Media | proposed | - | 19 Nov |
| CMS-18 | Web pages on screens (stage C): sandboxed, off by default per organisation; needs the P2-06 threat review first, like CMS-3 | proposed | - | 19 Nov |
| CMS-20 | Self-service sign-up with payment (like Yodeck): new customers sign up and pay, invites complete without TINNOX | proposed | - | 19 Nov |
| CMS-25 | Fix the open layouts review findings LYX-01 to LYX-05 (round 4); each closes with its poteto plan step | proposed | - | 22 Nov |
| CMS-27 | Ask TINNOX whether DEC-13 (data stays in Australia) allows alert e-mails to mailboxes outside Australia (poteto D23) | proposed | - | 22 Nov |
| CMS-29 | Revoke three unused tinnox_definer grants in a new migration: member_invite.invited_by SELECT, UPDATE on login_state and pairing_claim_failure (poteto step 6) | proposed | - | 23 Nov |
| CMS-35 | Provider review for alert e-mail: name the reviewed SMTP host; production sends no alert e-mail until then (poteto D23) | proposed | - | 24 Nov |
| CMS-36 | Decide two unaudited writes: an alert episode closed without an e-mail, and the expiry mark on a pairing session; audit or exempt them in D3 (poteto step 16) | proposed | - | 24 Nov |
| CMS-38 | Player push channel for instant commands (reload, restart, screenshot): the player only polls today; add when a customer needs faster than the 15 s poll | proposed | - | 24 Nov |
| CMS-39 | Compiled API image before stage 1 (first customer): add a build step and a CI job that tests the compiled build; stage 0 runs the API through tsx | proposed | - | 25 Nov |
| CMS-40 | Sign-in that fails on a server error shows a raw JSON 500; redirect to the sign-in page with an error instead | proposed | - | 25 Nov |
| CMS-44 | Pi stays in standby after a power cut (CMS-4 R6 cut 3): find the cause, retest on CM5 with auto power-on | proposed | - | 29 Nov |

## To do

| Id | Card | Agreed | PR | Since |
|---|---|---|---|---|
| CMS-45 | Poteto step 37: add End-to-end to the ruleset on main once 20 nightly runs pass at first attempt, each job under 30 min (D14) | Michael 29 Nov | - | 29 Nov |
| CMS-48 | Before the first player-image tag: apply the tag ruleset and the release environment's reviewer and tag policy (infra/player-image/README.md 12.2) | Michael 3 Dec | - | 3 Dec |

## In progress

| Id | Card | Agreed | PR | Since |
|---|---|---|---|---|
| CMS-37 | Deploy the CMS to production: agree the deployment plan first (data stays in Australia, stability, scalability, security), then the first production release | Michael 25 Nov | - | 25 Nov |
| CMS-42 | Native Linux player (Epic F): media on disk outside browser storage, boot start, crash recovery, read-only root, remote update, offline wipe on revoke | Michael 3 Dec | - | 3 Dec |
| CMS-59 | Linux player, remaining: first-boot setup (step 14), player updates code (15), the CM5 (17), hardware tests T1 to T5 | Michael 3 Dec | - | 4 Dec |

## In review

None.

## Done, last 14 days

| Id | Date | Outcome | PR |
|---|---|---|---|
| CMS-62 | 4 Dec | Large video plays on a clean flash: 58.6 and 52.6 MB videos downloaded and played on the Pi, profile on /data | #88 |
| CMS-61 | 4 Dec | Test build keeps Raspberry Pi's Wi-Fi driver bits after a 200-restart bench run; refused joins are not caused by the option | #87 |
| CMS-58 | 4 Dec | Set PLAYER_DEVICE_ORIGIN=http://127.0.0.1:7421 on the test API and deploy current main, so a Linux device can pair (plan step 11) | - |
| CMS-54 | 4 Dec | Linux image steps 3, 4, 11: kiosk, hardening, supervisor on the image; built and reviewed locally, first boot on the Pi pending | #86 |
| CMS-60 | 3 Dec | CI once per pull request and never cancelled on main; secret scan on every push; board-only pushes skip full CI; supervisor signal tests fixed (#80, #82) | #81 |
| CMS-53 | 3 Dec | Device image never updates the Pi bootloader by itself; flashing steps corrected for the built-in card slot | #76 |
| CMS-52 | 3 Dec | Device images built in CI, with a draft release on a player-image tag (plan step 13) | #75 |
| CMS-51 | 3 Dec | Linux player: clock survives a restart with no network; watchdog ladder in the supervisor (plan steps 16, 12) | #74 |
| CMS-50 | 3 Dec | Linux image recipe with a separate /data partition; booted and checked on the Pi 5 on 2 Dec (plan step 2) | #73 |
| CMS-49 | 3 Dec | Linux player: supervisor, state file, media files, device player build and the API's device origin (plan steps 1, 5 to 10) | #72 |
| CMS-47 | 1 Dec | Accessibility scans for portal states nobody scans: notices in dialogs, Viewer and Editor pages, phone-width selection bar (FE-10, plan 6.6) | #70 |
| CMS-46 | 1 Dec | A test that keeps zoneBox in the rendering property spec equal to the player's layoutBoxes (PD-4 of the group E review, adoption plan section 6.6) | #70 |
| CMS-34 | 1 Dec | Poteto pyramid refactor, group F: prose (steps 45 to 48 of the adoption plan); Michael starts it | #69 |
| CMS-33 | 1 Dec | Poteto pyramid refactor, group E: frontend (steps 38 to 44a of the adoption plan); Michael starts it | #68 |
| CMS-43 | 29 Nov | Yodeck gap analysis: read-only walkthrough of the Unlimited trial vs TINNOX CMS, gaps by area and proposed work packages | #55 |
| CMS-32 | 29 Nov | Poteto pyramid refactor, group D: verification (steps 29 to 37 of the adoption plan); Michael starts it | #62 |
| CMS-41 | 28 Nov | Delete a screen from the Screens list (today a created screen can only be renamed or have its player revoked; Yodeck allows delete) | #54 |
| CMS-4 | 28 Nov | Real-hardware check on Raspberry Pi 5 (8GB) under Linux: the browser player in Chromium kiosk mode on a monitor | - |
| CMS-31 | 25 Nov | Poteto pyramid refactor, group C: errors and outcomes (steps 23 to 28 of the adoption plan); Michael starts it | #40 |
| CMS-26 | 25 Nov | Ruleset on main: no force push or deletion, merge or squash only, pull requests and the three CI jobs required (poteto D12, D14); Michael creates it | - |
| CMS-30 | 24 Nov | Poteto pyramid refactor, group B: the database API (steps 13 to 22 of the adoption plan), built locally first | #39 |
| CMS-28 | 23 Nov | Poteto pyramid refactor, rest of group A: steps 3, 4, 6, 6a, 11, 12 and 12a to 12c of the adoption plan | #37 |
| CMS-24 | 22 Nov | Poteto pyramid refactor, group A: guardrails that land with their fixes (document, test, migration, import and lint checks) | #36 |
| CMS-23 | 22 Nov | Poteto pyramid adoption plan: rule and finding inventory, enforcement design per layer, ordered PR-sized steps (plan only, no code) | #36 |
| CMS-22 | 22 Nov | Keyboard focus after cancelling an invite lands on the first row; reuse useRowFocusReturn as the Alerts page does (EAX-14) | #34 |
| CMS-21 | 22 Nov | Text app line fit fails on Linux fonts in e2e 07-apps-player (EAU-03): run it on ubuntu-24.04 and fix the fitter or the check | #34 |
| CMS-15 | 22 Nov | E-mail alerts when a screen stops reporting (stage C) | #34 |
| CMS-19 | 20 Nov | Re-run manual tests T11.1, T11.3, T12.1 and T12.3 after PR 29 (schedule and layout create and play) | - |
| CMS-13 | 20 Nov | Roles and user management (stage C): owner, admin, editor, viewer; invite and remove people; a permission matrix to decide first | #31 |

## Parked

None.

## Settled

| Id | Fact | Decided |
|---|---|---|
| CMS-55 | Decide U1 to U12 of docs/linux-player-update-design.md (signing keys, hosting) before…: All recommendations of docs/linux-player-update-design.md section 1.… | Michael, 4 Dec |

## Cards

### CMS-4

**Scope**
- Only hardware test for now: Pi 5 8GB, official PSU, Active Cooler, 64GB microSD, Pi OS 64-bit, PC monitor.
- Stands in for the CM5 player (DEC-20): same chip; no eMMC, temperature rating or LED controller.
- The phone QR scan from the old title is out of scope.

**Not in the code yet (by hand for the test)**
- No Linux player package: no boot autostart, crash restart or screen-blank control. Set up Chromium kiosk by hand.
- Player and API are loopback-only, http only on localhost: open http://localhost:5174 on the Pi via an SSH tunnel (4000, 5174).
- Video is H.264 only, software-decoded on the Pi 5.

**Checks**
- Pair; image, PDF and H.264 video play full screen in order.
- Smoothness at 768x448, 1376x774, 1920x1080, 1080p30 and 1080p60: dropped frames, CPU, temperature; 1 h then 24 h.
- Portrait 1080x1920 and a strip canvas with a content rectangle.
- Publish while playing: switches at an item boundary.
- Network unplugged: plays from cache; portal shows stale, then recovers.
- Power cut: resumes from cache without re-pairing; time to playback; clock with no RTC battery.
- Storage persist answer; an update too big is refused, old content kept.
- Record pass, fail or not run, with photos and OS, Chromium and build versions.

**Evidence**
Round 1 run 26-28 Nov on the stage 0 test site: setup, R1-R5, R7-R9 pass; R6 power cuts fail (2 of 5 needed a site visit). Report: https://claude.ai/artifact/JadWJ7VHzjPtu2vfVBDEUB

### CMS-6
from: CMS-1

**Notes**
- 29 Nov: From the poteto group D review (29 Nov): small text over the frosted page header (subtitle, Saved status, back link) can fall below 4.5:1 when dark content scrolls under it; a design choice. axe also cannot decide contrast on some scans; see plan section 6.5.

### CMS-13

**Notes**
- 19 Nov: Decision draft written at docs/portal-v2/stage-c-roles-decision.md: four nested roles, full permission matrix, invites by a portal request that TINNOX completes, 13 decisions D1-D13 (recommendation a for each). The build waits on Michael's answers.
- 19 Nov: Michael chose three roles (Admin, Editor, Viewer), no separate Owner. Draft rewritten; the remaining decisions are D1-D9.
- 19 Nov: Michael brought back Owner (four roles, Admins cannot remove each other) and gave Editors the widest access: push, delete, screen set-up, pairing, filtered audit page. Old D1-D6 settled; remaining decisions renumbered D1-D7.
- 19 Nov: Michael answered D1-D7 all a (19 Nov), recorded as DEC-35 in docs/decisions-2026-11.md. Next: build spec, then PRs C1 (roles enforced) and C2 (people).
- 20 Nov: Built C1 and C2 on one branch, feat/stage-c-roles (spec docs/portal-v2/stage-c.md, As built and review record docs/reviews/2026-11-20-stage-c-review). Every suite, verify:oidc and the e2e suite pass. Not pushed; waiting for Michael's go-ahead to push and open the PR.
- 20 Nov: Round 6 review (docs/reviews/2026-11-20-stage-c-roles-round-6): verified each finding; fixed RCX-01 (pairing claim after reactivation), RCX-02 (incident script cut-off timing) and RCX-03 (role matrix accepted 5xx) on the PR; RCU-03 needs no change. All suites and e2e pass. Not merged.

**Evidence**
Merged to main; CI green; all suites, verify:oidc and the full e2e suite (143) pass; round 6 findings fixed

### CMS-15

**Evidence**
Merged 22 Nov after the round 8 fixes; CI green incl. the Linux end-to-end job

### CMS-18
from: CMS-3

### CMS-19
from: CMS-11

**Evidence**
Re-run on 20 Nov against main with stage C: T11.1, T11.3, T12.1 and T12.3 all pass (seeded playlists stood in for Main loop and Lunch specials)

### CMS-20
from: CMS-13

**Notes**
- 19 Nov: Needs the production sign-in service (A3), an e-mail service and a payment provider. Reverses DEC-27 (no self-serve sign-up in release 1) for a later release. See DEC-35.
- 19 Nov: Placeholder only (Michael, 19 Nov: no clear info yet). Unknown: pricing and plans, payment provider, trial or not, what a new sign-up gets.

### CMS-21
from: CMS-15

**Evidence**
Text app check fixed in PR 34; passed in the Linux end-to-end job

### CMS-22
from: CMS-15

**Evidence**
Invite cancel focus fixed in PR 34 with a component test

### CMS-23

**Evidence**
Plan, its 26 decisions (DEC-38) and the as-built record merged with the first steps

### CMS-24
from: CMS-23

**Notes**
- 22 Nov: 22 Nov: steps 1, 2, 5, 5a, 7, 8, 9 and 10 are built on branch refactor/poteto-pyramid-guardrails and reviewed; every suite and the browser suite pass locally. Not pushed, no PR, no CI run. Left: steps 3, 4, 6, 6a, 11, 12, 12a to 12c.

**Evidence**
Merged; the quality, integration and secrets jobs passed on the pull request and the browser suite passed locally on 22 Nov

### CMS-25
from: CMS-23

**Notes**
- 22 Nov: Closes with the adoption plan's steps: LYX-05 in step 3, LYX-04 in step 11, LYX-03 in step 29, LYX-01 and LYX-02 in step 38 (decision D18 of the plan). LYX-01 is a Medium player defect; it can be fixed alone with its unit test if it should not wait for step 38.
- 23 Nov: LYX-04 and LYX-05 are fixed in pull request 37 (poteto steps 11 and 3). Still open: LYX-03 (step 29), LYX-01 and LYX-02 (step 38).

### CMS-26
from: CMS-24

**Notes**
- 25 Nov: Michael, 25 Nov: ruleset 'main' created and active on the default branch: no deletion, no force push, pull request required (0 approvals, merge or squash only), the three ci.yml checks required, not strict; Repository admin bypass always. e2e not required yet (D14).

**Evidence**
ruleset 'main' active on the default branch, read back through the GitHub API on 25 Nov; a status commit to main passed through the admin bypass

### CMS-27
from: CMS-23

### CMS-28
from: CMS-24

**Evidence**
Merged; CI green on the pull request; every suite and the browser suite passed locally on 23 Nov

### CMS-29
from: CMS-28

### CMS-30
from: CMS-28

**Notes**
- 24 Nov: Paused 24 Nov 2026 at Michael's request, after step 20. Steps 13 to 20 are built and verified locally on the branch refactor/poteto-pyramid-group-b: not pushed, no pull request. Left: steps 21 and 22, the whole-branch review, the as-built section of the plan, then one pull request.
- 24 Nov: Steps 13 to 20 merged in pull request 38 on 24 Nov 2026, CI green. Still to build: steps 21 and 22, then the whole-branch review of group B and the as-built section of the plan.

**Evidence**
Steps 13 to 20 merged in pull request 38 and steps 21 and 22 with the whole-branch review fixes in pull request 39, both with CI green; plan section 6.3 records what was built

### CMS-31
from: CMS-30

**Notes**
- 24 Nov: Steps: 23 cross-organisation conformance test and the reworded 403 rule; 23a response contracts; 24 unknown commit outcome; 25 classifyDbError and the constraint registry; 26 SQLSTATE lint; 27 settle and a retry helper; 28 403 constructors.
- 24 Nov: Builds on group B (CMS-30). Review findings left for these steps are in sections 6.1 and 6.2 of docs/coding_guide/poteto_pyramid/adoption-plan.md.

**Evidence**
Steps 23 to 28 with the whole-group review fixes merged in pull request 40, CI green on first run; plan section 6.4 records what was built and the behaviour that changed

### CMS-32
from: CMS-30

**Notes**
- 24 Nov: Steps: 29 fast-check and the LYX-03 planner fix; 30 property tests; 31 twins test with a new migration; 32 model-based tests; 33 fault harness; 34 migrate-forward chain; 35 axe rules; 36 e2e workflow; 37 e2e as a required check.
- 24 Nov: Waits on Michael: step 37 needs the ruleset on main (CMS-26) and nightly runs; step 30 needs a decision on how to treat an unknown time zone.

**Evidence**
Steps 29 to 36 merged in ten pull requests; full local run and End-to-end in CI green on the final tree; step 37 is card CMS-45

### CMS-33
from: CMS-30

**Notes**
- 24 Nov: Steps: 38 session wake and layoutBoxes (LYX-01, LYX-02); 39 reads through useLoad; 40 raw-dialog ban; 41 to 41c draft saving, write errors, patchOf, version check on PUTs; 42 and 42a truncation, URL markers, announcements; 43 fetch ban; 44 and 44a.
- 24 Nov: The live-region lint of step 42a waits for the screen-reader listening pass (CMS-6).

**Evidence**
Steps 38 to 44a merged in pull requests 63 to 67 (42a first half only; the second half waits for CMS-6); whole-group review fixed and the adoption plan's section 6.6 merged in pull request 68, with all checks green including End-to-end

### CMS-34
from: CMS-30

**Notes**
- 24 Nov: Steps: 45 controls register and check:controls; 46 control ids in test titles; 47 AGENTS.md in its final form; 48 shortcut ledger. Step 47 also removes the AGENTS.md sentences earlier steps left in place.

**Evidence**
Pull request 69 merged on 1 December 2026 with every CI check green, End-to-end included; adoption plan section 6.7 records steps 45 to 48, the review and its fixes

### CMS-35
from: CMS-27

**Notes**
- 24 Nov: The list is REVIEWED_SMTP_HOSTS in apps/api/src/config.ts, empty today. Until a host is added, production refuses any SMTP_HOST and the alert job exits 1 there. Related question for TINNOX: CMS-27.

### CMS-36
from: CMS-30

**Notes**
- 24 Nov: Until decided, four tests in tests/integration/display-alerts.test.ts and pairing-and-credentials.test.ts pass these writes through whileUnauditedAllowed, marked undecided. Auditing the alert close needs a new audit action and portal wording.
- 24 Nov: Also for Michael: step 16 added an audit row for a refused pairing completion (pairing.complete, denied), which closes the residual in threat-model T3. Say if you would rather not have it.
- 24 Nov: Step 20 kept today's behaviour: both writes now give a named reason and write no audit row. Three more of the same kind to decide: the development seed's rows, a publish refused with 409 idempotency_conflict, and a wrong pairing token under the limit.

### CMS-37

**Notes**
- 24 Nov: Michael, 24 Nov: media is served direct from Sydney storage, no CDN, if possible. Michael is the incident owner for now. Native players: Linux only for now, Windows 11 set aside.
- 25 Nov: Michael, 25 Nov: the product domain is tinnox-one.com.au, bought; hostnames are app. and player. under it (app.test. and player.test. for stage 0). Stage 0 keeps the API on tsx (compiled image is CMS-39).
- 25 Nov: Michael, 25 Nov: stage 0 goes in the existing AWS account Tinnox Production, not a new account.
- 25 Nov: Michael activated AWS advanced features (cannot be undone). TINNOX now administers the organisation and its policies. The region policy still allows Sydney only.
- 25 Nov: stacks created in Sydney (server, RDS PostgreSQL 17, Cognito, image delivery); billing has started. First release to test succeeded; TINNOX Internal created; sign-in and sign-out work. CloudTrail and a US$250 budget warning set.
- 26 Nov: the edge did not forward /player to the API, so a player got no pairing code. Fixed and released (pull request 53); each release now checks both API prefixes from outside. Next: pair the Pi.

### CMS-38
from: CMS-37

### CMS-39
from: CMS-37

**Notes**
- 25 Nov: 25 Nov: the stage 0 image (pull request 42) runs the source on Node 24's type stripping: production dependencies only, no tsx. Left for this card: CI tests the API through tsx on Node 22, so before stage 1 CI tests the image as built or a compiled build replaces it.

### CMS-40
from: CMS-32

### CMS-41

**Evidence**
Merged via #54 with CI and the manual e2e run green on the merged commit; Deploy to test submitted on 28 Nov, waiting for reviewer approval

### CMS-42
from: CMS-4

**Notes**
- 26 Nov: Plan: docs/implementation-backlog.md Epic F (F1-F7). Evidence, CMS-4 round 1, 26 Nov: on the Pi 5 the browser player's storage is not persistent (Chromium refused), so cached media can be evicted.
- 26 Nov: Offline removal: a revoked or stolen offline device keeps its last content until it reconnects; consider encryption at rest and an optional max-days-offline rule.
- 26 Nov: A player plan revision (DEC-36, PROPOSED 21 Nov) sits uncommitted in the main checkout on branch docs/player-runtime-plan.
- 27 Nov: 27 Nov, CMS-4 R6: a power cut wiped the browser player's IndexedDB (pairing) and media cache; Chromium recreated an empty store, so the screen needed re-pairing. 2 of 5 cuts needed a site visit.
- 3 Dec: Plan: docs/linux-player-build-plan.md. Done: CMS-49 to CMS-53. In progress: CMS-54. To do: CMS-58, CMS-59, CMS-48. Decisions: CMS-55, CMS-56, CMS-57. Hardware: CMS-44.
- 4 Dec: Handover for the rest of the initial phase: docs/linux-player-initial-phase-handover.md

### CMS-43

**Evidence**
docs/yodeck-gap-analysis-2026-11-28.md merged to main; required checks passed

### CMS-44
from: CMS-4

**Notes**
- 29 Nov: 27 Nov, R6 cut 3: after replugging, steady red LED, no HDMI signal for 90 s+, until the power button was pressed; then normal boot. Bootloader config default; 5V rail 5.14 V; journal not kept across boots.
- 29 Nov: Next: repeat 20+ cuts logging PSU model and replug timing; on CM5 hardware check the auto power-on option. Report: https://claude.ai/artifact/JadWJ7VHzjPtu2vfVBDEUB
- 3 Dec: Related: the device image never updates the bootloader (CMS-53), so the 11 May 2026 bootloader stays the baseline for hardware test T2.

### CMS-45
due: 19 Dec 2026
from: CMS-32

### CMS-46
from: CMS-33

**Evidence**
Pull request 70 merged with every CI check green, End-to-end included; the rendering spec's generator calls the player's layoutBoxes and the copy is deleted

### CMS-47
from: CMS-33

**Evidence**
Pull request 70 merged with every CI check green, End-to-end included; the new scans run in the component suite and what stays unscanned is in RES-93

### CMS-48
from: CMS-42

### CMS-54
from: CMS-42

**Notes**
- 3 Dec: Three stacked local branches until the first boot on the Pi: feat/linux-player-kiosk, feat/linux-player-hardening, feat/linux-player-supervisor-image. Pairing on the last waits on CMS-58.
- 3 Dec: Checks for the device: infra/player-image/README.md, the check lists of the kiosk, hardening and supervisor sections.
- 3 Dec: All three steps are committed on their local branches, and a test image of each is built for the first boot: step 3, step 4, step 11.

**Evidence**
Steps 3, 4 and 11 merged (PRs 84, 85, 86); booted and checked on the Pi 5 on 3 Dec; pairing waits on CMS-58

### CMS-56
from: CMS-42

**Notes**
- 3 Dec: As built: Debian 13's Node 20, which is past end of life upstream, so fixes depend on Debian's backports. Reasons and alternatives: infra/player-image/README.md section 17.

### CMS-57
from: CMS-42

**Notes**
- 3 Dec: As built: the test build turns the chip's WPA3 login off (WPA2 only); the field build keeps the driver default. Evidence and trade-off: infra/player-image/README.md section 15.

### CMS-58
from: CMS-42

**Evidence**
Parameter set and main released to test on 4 Dec; the API answers the device origin and the Pi shows a pairing code

### CMS-59
from: CMS-42

**Notes**
- 4 Dec: Step 14 (first-boot setup) in review, PR 89: name, time zone, Wi-Fi and environment from tinnox-setup.txt on the card. ci.sh check passed; not yet run on the Pi (README 18.7). Waits on CMS-57, CMS-55 and the per-environment image choice.
- 4 Dec: Step 14 merged (PR 89). Next: the step 14 checks on the Pi (infra/player-image/README.md 18.7). Step 15 unblocked by CMS-55; step 17 and T1 to T5 open.
- 4 Dec: Step 15 started: PR 90 records the update design's decisions (DEC-39, documents only). Pieces 1 and 2 (release format, selection) built on branch claude/cms-59-step15-launcher-core, not pushed; the launcher (piece 3) and the reviews of 1 to 3 are next.
- 4 Dec: Step 15: PRs 91 (frozen core), 92 (release tool, staging) and 93 (download, schedule) open, stacked, each reviewed and fixed. Piece 8 (trial, wiring) in build; then 9 to 11, image (12) and hardware (13).

### CMS-62
from: CMS-42

**Notes**
- 4 Dec: Found on the Pi on 4 Dec: paired and downloaded 4 files, then stayed on Waiting for content; the page logged media read: the supervisor cannot be reached.
- 4 Dec: Cause shown by experiment: the supervisor serves the 58 MB video fine; with the profile on /data it plays in 12 s. Removing the cache cap alone did not help.
- 4 Dec: Plan 1: in kiosk-browser, keep the profile and cache on /data/kiosk for the loopback address too, emptied at each start; drop the RAM profile and XDG_CONFIG_HOME move.
- 4 Dec: Plan 2: guard, inspection, ci.sh and README 17.5, 17.10 to match; record the SD write cost that the RAM profile was meant to avoid as an open point.
- 4 Dec: Plan 3: a check that plays a large video through the image's Chromium, so this cannot return unseen; then a clean flash and README 17.9 check 3 on the Pi.
- 4 Dec: The Pi plays now only through a change in its RAM overlay; it is lost at the next restart. Screen in the test portal: Pi 5 Linux player.
- 4 Dec: Branch fix/cms-62-kiosk-profile-on-data (2e5364b): profile and cache on /data, guard, inspection, ci.sh and README to match.
- 4 Dec: Container, image's Chromium: a 64 MiB blob read fails with any tmpfs profile (800 MiB, 4 GiB, /data on tmpfs), reads whole on disk. New check-large-media.sh, run by ci.sh: fails on the 4 Dec image, passes with the fix.
- 4 Dec: Cost, open in README 17.10: each large asset the player reads is written again to blob_storage on /data (53 MB for a 60 MB video).
