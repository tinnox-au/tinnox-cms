# Parked screens: design (licences, slice S10)

Date: 2026-12-17, revised 2026-12-18 after the independent review of the five later licence designs. Branch: `claude/licence-parked-screens-503fe4`, from `origin/main` at `24e2171` (licence phase 1 merged, pull request 206). Status: **PROPOSED**. Nothing is built. Section 9 lists everything that needs Michael's yes, each with a recommendation.

**Where this sits.** On 2026-12-18 Michael set the order of the later licence work: "Yes, that order". Parked screens come first, then trials, the e-mail phase, copied players and Stripe. So this design's numbers are fixed:
- migration **0027**;
- control part **B26.6**;
- acceptance test **ENT-06**;
- for the decision row, the next free number when it is drafted (**DEC-51** today).

**What the review changed** (the review's decision sheet, its shared decisions 3, 4, 10 and 11):
- a warning before screens are parked, in the portal and in the staff tool (section 3.10);
- PR 199's decision 6(d), the holding screen for a screen parked 30 days, as an open question (section 3.11). Until it is settled, parked screens keep their old content with no end date;
- RES-136 as its own explicit question, apart from RES-138 (section 9, items 18 and 19);
- audit names and the order of screen badges (sections 3.9 and 8).

**Already decided.** On 2026-12-18 Michael approved seven of the review's shared decisions as recommended: "Approve all". Five of them settle parts of this design. Each part is marked "DECIDED" where it appears:

| Shared decision | What it settles here |
|---|---|
| 3: staff's tool warns whenever a change leaves the customer over the limit, and the portal says in advance which screens will be parked | Items 10 and 11 in principle (section 3.10). Staff's tool warns and does not refuse. The 60-day window and the wording remain this design's proposal |
| 11: every licence audit name starts `org.licence_*` | The naming clause of item 17. This design adds no audit action |
| 12: one pass over the decision register, in build order | How item 22's row is applied. The row's text still needs Michael's yes |
| 13: releases that change what the portal reads are grouped, so customers reload as few times as possible | How this slice's contract changes ship (section 5) |
| 15: every new accepted risk is reviewed on 2027-03-12 | The review date in item 18 |

Shared decision 2 (only a licence that was never used may be voided; after first use staff end it with `--now`) changes one sentence of section 3.10. Shared decisions 4 and 10 are still open, and so are items 12 and 19 here.

**How to read this.** Section 0 is the whole design in plain words. Sections 1 and 2 give the problem and the facts in the code that the design rests on. Section 3 is the design. Sections 4 to 8 are for the engineers and the reviewer. Section 9 is the list of approvals. Section 10 has the wording drafted for the registers.

**Evidence.** A path such as `apps/api/src/routes/push.ts:123` is a file and line at commit `24e2171`. "Unverified pending runtime" marks something read in the code and not yet run.

## 0. Summary

1. **An organisation can have more screens connected than it has licences.** This happens when a licence ends or is replaced by a smaller one while screens are connected, for example a top-up licence that ends while the base licence carries on. Phase 1 stops it from pairing another screen, but it can still publish and push to every connected screen (RES-138).
2. **Parked screens close that gap.** While an active organisation has more screens in use than licences, the screens it added last are **parked**, as many as it is over. With 25 screens in use and 20 licences, the 5 added last are parked.
3. **A parked screen keeps playing what it has.** Parking never blanks a screen, and nothing about the player changes. Emergency messages still reach it. How long it keeps its old content is open: PR 199's decision 6(d), which Michael accepted for now on 16 December, would show a holding screen after 30 days (section 3.11). Until that is decided and built, it keeps its old content with no end date.
4. **Nothing new can be published or pushed to a parked screen.** Publish and push answer that screen with the rejection `screen_parked`. Each attempt is audited, as every rejected publication is.
5. **Nobody chooses which screens are parked, and nothing is stored.** The rule is worked out each time: take the screens in use in the Screens list's order (the order they were added); the first 20 stay live and the rest are parked.
6. **Customers are warned before screens are parked.** From 60 days before a licence change would park screens, the Screens page says when, how many, and which screens. Staff's tool warns as soon as a grant or an end would leave the customer over the limit, now or later.
7. **A screen is unparked by itself** when TINNOX adds licences, or when the organisation disconnects or deletes screens it no longer uses. Nothing is written when it happens.
8. **A parked screen still counts as in use.** The pairing claim does not change.
9. **The portal says which screens are parked and why**: a badge on each one, the over-limit notice with both numbers, and parked screens shown as not pushable.
10. **One migration, with one new database function.** `sec.displays_in_use()` returns which of the organisation's own screens use a licence. No tables change, and no table gets a new grant.

## 1. The problem

- **The pairing claim counts, and publishing does not.** The claim refuses a screen that uses no licence yet once the licences are used (`apps/api/src/routes/displays.ts:537-653`, `screenLimitOfClaim` in `apps/api/src/licence.ts:185-217`). Publish and push read only the organisation's *state*. An active organisation publishes to every screen whatever its count (`licenceIssuesOf`, `apps/api/src/publishing.ts:1153-1171`; its comment names RES-138).
- **The register records the gap.** RES-138 says that until parked screens are built, an active organisation over its limit can still publish and push to every connected screen. Michael owns it, and it is due for review on 2027-03-12 (`docs/security/controls.json`, control B26.3, threat T23).
- **How an organisation gets over its limit.**
  - A staff `licence-end` while more screens are connected than the new limit.
  - A licence that reaches its last day while others carry on: a top-up licence, or a smaller renewal.
  - A claim made before such a change and collected after it, which B26 already accepts (`sec.pairing_complete` checks no licence).
  - Nothing warns the customer today. Staff's tool prints a warning only when the organisation is over its limit at the moment the command runs (`scripts/lib/provision.ts:1036-1040`).
- **Why it matters.** Screens are what a customer pays for (DEC-50: "we charge per screen"). An organisation that renews for 20 screens while 25 are connected would otherwise keep using 25. The trial and Stripe designs make "more screens connected than paid for" a normal event, which is why this design comes first.

## 2. Facts the design rests on

1. **Only a publication changes what a screen plays.**
   - The player fetches the manifest of `display_delivery.desired_publication_id` (`apps/api/src/routes/player.ts:507-548`).
   - Only `createPublication` writes that column (`apps/api/src/publishing.ts:1112-1119`).
   - Two routes call it: publish (`apps/api/src/routes/playlists.ts:825`) and push (`apps/api/src/routes/push.ts:167`).
   - The portal pushes. Publish is kept for scripts and tests (`apps/api/src/auth/permissions.ts:249`).
2. **A publication never changes.** Editing or assigning content changes nothing on a screen until a push (decision P2-05). The screen's rotation, working hours and content rectangle are part of the publication (`DISPLAY_PLAN_COLUMNS`, `apps/api/src/publishing.ts:98-102`).
3. **What still changes on a screen without a publication.**
   - Emergency messages, which arrive through the heartbeat (`apps/api/src/routes/player.ts:793-806`). They are text only: a heading up to 60 characters and a body up to 280. Each lasts at most 24 hours (`packages/contracts/src/emergency.ts`).
   - A web page item, which shows the page as it is now.
   - Not the built-in apps (clock, date, countdown, ticker, QR code, text): they carry their settings in the publication and fetch nothing (`packages/contracts/src/app.ts:8`).
4. **"In use" has one definition**: a screen with a live player registration, or with a claim that no player has collected yet.
   - It is worked out by `sec.screens_in_use` (`db/migrations/0026_licence_grant.sql:155-183`).
   - That is a `sec.*` function because `tinnox_app` cannot read `pairing_session`.
   - It returns a count, not which screens.
5. **A replacement player gives up the old registration when it is claimed, not when it is collected.**
   - `sec.pairing_claim` revokes the screen's live registration, with reason `replaced`, in the claim's own transaction (`db/migrations/0017_display_delete.sql:163-167`).
   - Until the new player collects its credential, the screen is in use only through its claim, and `tinnox_app` cannot see that claim.
   - A new player for a screen that already uses a licence is free, over the limit too (DEC-50, "Yes, allow it").
6. **The Screens list is in the order the screens were added.**
   - The order is `ORDER BY d.created_at, d.id` (`apps/api/src/routes/displays.ts:249`).
   - `tinnox_app` may insert a display but holds no `UPDATE` on `display.created_at`. Its `UPDATE` covers 17 other columns (`packages/db/test/catalogue/grants.json`, read 2026-12-17).
   - So once a screen is added, its place in that order never changes.
7. **Under a fixed limit, the screens in use cannot grow past it.**
   - A claim of a screen that uses no licence passes only when one more still fits (`withCountedLimit` under the `screen_licence` lock).
   - A replacement claim and a collection change *how* a screen is in use, not *whether* it is.
   - Only `sec.pairing_complete` inserts a player registration (`db/migrations/0013_roles_and_members.sql:545`), and it turns a counted claim into a registration.
   - So only a licence change or a licence's last day can put an organisation over its limit. While the limit holds still, a screen can leave the parked set but never enter it. Section 3.8 relies on this.
8. **The limit at a future instant can be worked out from the licence rows alone.**
   - Rows add up. A row counts in `[starts_at, ends_at)`. Only staff change a row, and only its end (spec 4.1).
   - So the limit on any later day is the sum of the rows that count then, if staff write nothing more.
   - `licenceStateOf` already works out `activeUntil` this way, for the "ending soon" banner (`packages/domain/src/licence.ts`).

## 3. The design

### 3.1 Which screens are parked

**The rule.**

- It applies while the organisation is active (`licenceStateOf`, by the API's clock) and has more screens in use (`I`) than its licences give (`L`).
- The parked screens are the screens in use after the first `L`, in the Screens list's order: by when the screen was added, then by its id.
- So the `I − L` screens added last are parked.
- In try-out or locked, nothing is "parked". The whole organisation is read-only, and every publication is refused with `licence_required` (B26.3), as today.

**Nothing is stored.** The parked set is worked out each time it is needed, from the licences, the screens in use and the clock, as the licence state is (spec 4.2). A stored flag would be wrong as soon as a licence reached its last day, because time passing writes nothing.

**Why this order, and the options weighed.**

| Option | For | Against |
|---|---|---|
| **The screens added last are parked** (recommended) | Easy to explain: they are the last screens in the Screens list. A screen's place in the order never changes once it is added (fact 6), and a new player for it does not move it. No new route, nothing stored, no new audit action | The customer cannot keep one particular late screen live without first disconnecting or deleting enough earlier ones |
| The customer chooses (Owners and Admins mark screens to park) | Keeps the screens the customer cares about live | It needs a stored choice (a migration that alters `display`), a new route with its permission row, two new audit actions and portal controls. A choice that can change lets an organisation **rotate**: park half the screens, push to the other half, swap, and push again, so 20 licences update 40 screens. Closing that needs a rule such as "a parked choice holds for 30 days", which is more to explain and test. A default order is still needed until someone chooses |
| The screens seen least recently are parked | Offline screens would be parked first | The set changes with the network, with nobody acting. Unplugging a screen frees a live slot for another one, so the rule can be gamed. The portal could not say which screens will take a push |
| The screens connected last (by pairing time) are parked. This is PR 199's wording ("the screens connected first stay licensed", its decision 6(b) and 6(d), accepted for now) | Closer to "newest" in plain words | A replacement player gets a new registration (fact 5), so the time would need a stored "connected since" column, which means a migration that alters `display`. Section 9, item 1, asks Michael to confirm that "added" may replace "connected" |

**Who may choose:** nobody. That follows from the rule. The customer still has two ways to act, and both already exist:

- **Disconnect or delete screens it no longer uses.** This needs `screen.pair` or `screen.setup`, which Editors, Admins and Owners hold. Both are `always` rows of the read-only rule (`apps/api/src/auth/permissions.ts:159`, `:166`).
- **Ask TINNOX for more licences.**

A customer choice can be added later, if customers ask for it: chosen screens first, then the same order. It would need its own design and a rule against rotation.

### 3.2 What a parked screen does

- **It keeps playing its last publication**, with its own schedule, layout, working hours and rotation. Parking never blanks a screen, so DEC-26's "a lapse locks publishing, never playback" holds.
  - One edge case: a screen that was parked before it ever received a publication keeps showing what the player shows when it has none, as it did before it was parked.
  - How long it keeps its old content is section 3.11.
- **Nothing about the player changes.** No player route reads a licence (spec 9), and the player protocol is unchanged. These all work as before:
  - heartbeats and status;
  - play reports;
  - media links for its current publication;
  - offline alerts;
  - software updates.
- **Emergency messages still reach it.** Safety comes first, and DEC-50 lets even a read-only organisation send and clear them.
- **A new player for it is free** (DEC-50). The screen stays parked, and the new player gets the screen's current publication.
- **It can still be edited, have content assigned, and be disconnected or deleted.** Edits and assignments change nothing on the screen until a push (fact 2), and a push is refused while the screen is parked.

### 3.3 Publish and push

- **A new rejection code, `screen_parked`**, goes in `PUBLISH_REJECTION_CODES` (`packages/contracts/src/playlist.ts:334-369`). It is no fault of the content. It is the only issue reported for that screen, at the path `playlist`, `schedule` or `layout`, as `licence_required` is.
- **The order of checks**, all inside the publication's own change:
  1. The Idempotency-Key replay, so a repeat of a publication already made answers as before.
  2. The screen and its content, found under row-level security. A missing one answers 404 first.
  3. A screen with nothing assigned is skipped. This applies to push only, as today.
  4. `licence_required` when the organisation is not active.
  5. `screen_parked` when this screen is parked.
  6. Only then the content's own checks.
- **A parked screen is refused whatever its push state**, even when it is already up to date. One rule is simpler to explain and to test: a parked screen receives nothing.
- **It is audited as today's rejections are.**
  - The row is `publication.create` with result `failure`, `reasons: ['screen_parked']` and `via` (`auditRejectedPublication`, `apps/api/src/publishing.ts:1194-1217`).
  - That meets D3: a publishing attempt is audited whatever its result.
  - There is no new audit action and no new detail field. The new value appears only in `reasons`.
- **What each route answers.**
  - Push: per screen, `outcome: 'rejected'` with the issue (`apps/api/src/routes/push.ts:132-154`). The other screens in the same push go on.
  - Publish: `422 publication_rejected` with the one issue. Nothing is assigned.
- **The message is the same for every role**, because the person pushing may be an Editor: "This screen is parked: 25 screens are connected and this organisation has 20 screen licences, so the 5 added last are parked. It keeps playing what it has. New content reaches it once screens are disconnected or TINNOX adds licences." It uses the singular for 1 licence and for 1 parked screen.
- **The push plan.** This is `GET /api/push`, which the dashboard's pending count also reads (`apps/api/src/routes/overview.ts:68`).
  - A parked screen with content assigned shows as `blocked`, with the one issue `screen_parked`, so it is not pending.
  - A parked screen with nothing assigned stays `nothing_assigned`.
  - There is no new push state.

### 3.4 Unparking

- **It is automatic and computed.** The next read after any of these finds fewer parked screens, or none:
  - TINNOX grants a licence;
  - the organisation disconnects a player or deletes a screen;
  - a player resets itself;
  - a claim lapses uncollected.
- **Nothing is written and nothing is audited when a screen is unparked.** The change that causes it already has its own audit row (`org.licence_grant`, `player.revoke`, `display.delete`), or it is a claim lapsing, which is just time passing.
- **An unparked screen still plays its old publication until someone pushes.** If its content changed meanwhile, the push plan shows it as pending (`changes` or `never_pushed`), and the dashboard counts it.
- **Parking by time works the same way in reverse.** When a licence reaches its last day, the next read parks the screens over the new limit. Nothing is written, just as phase 1 writes nothing when an organisation locks (spec 4.2). Section 3.10 is how the customer hears about it first.

### 3.5 A parked screen counts as in use

Yes. It holds a player and plays content, which is what the licence is for. The count in the session (`screens.inUse`), the "25 of 20 in use" line, and the pairing claim all stay as they are.

If parked screens did not count, the organisation would drop back under its limit and could pair more screens. Those new screens would be the newest, so they would be parked at once, and the count would no longer say what is connected.

### 3.6 The new function, and where the rule lives

- **`sec.displays_in_use()`** returns `SETOF uuid`: the ids of the caller's organisation's displays that use a licence now. It uses the same definition as `sec.screens_in_use`, including the same one-minute grace on an expired claim (fact 4).
  - It refuses to run without an organisation context.
  - It takes nothing from its caller. It reads `player_registration` and `pairing_session` only, as `sec.screens_in_use` does.
  - It is `STABLE` and takes no lock.
  - It is owned by `tinnox_definer`, and `tinnox_app` gets `EXECUTE`. It is not a read across organisations (`crossOrg: false` in the register).
- **Why a new function is needed.** The parked set needs to know *which* screens are in use. A claim that no player has collected yet is a `pairing_session` row, and `tinnox_app` cannot read that table.
- **Why the claims cannot be left out.** A rank built from registrations alone opens a rotation through free replacements:
  1. Start a new player for a live screen. Its registration is revoked at the claim (fact 5).
  2. A parked screen moves up into that slot for as long as the claim waits, which can be minutes.
  3. Push to it, let the new player collect, and repeat with the next live screen.
- **The rule stays in the API**, as one statement in `apps/api/src/licence.ts`. It reads the organisation's own displays under row-level security, keeps those the function returns, sorts them in the list's order, and skips the first `L`:

  ```sql
  SELECT d.id, count(*) OVER () AS in_use
  FROM display d
  WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL
    AND d.id IN (SELECT sec.displays_in_use())
  ORDER BY d.created_at, d.id
  OFFSET $1   -- the limit L, or the future limit of section 3.10
  ```

  So the order lives in API code that is reviewed with its own tests and mutations, and the function answers only "which of my screens use a licence".
- **`sec.screens_in_use` is not changed.** A merged migration is never edited, and the pairing claim's proof (B26.2 and its mutations) stays as it is. Instead, a test checks that the two functions agree in every state the integration tests build:
  - `sec.screens_in_use(NULL)` equals the number of rows `sec.displays_in_use()` returns;
  - leaving out one display lowers the count only when that display is among those rows.
- **Cost.**
  - The function runs once for each publish, each screen of a push, each push plan, and each status read. The Screens list reads statuses every 10 s while its tab is visible.
  - Each call costs about the same as the count `GET /api/session` already makes.
  - `pairing_session` has no index on `org_id`, so both functions scan it. The table is purged by age (`sec.pairing_purge`, `db/migrations/0002_security_functions.sql:345`).
  - This is unverified pending runtime. If it measures slow, a partial index is a later item with its own approval.

### 3.7 What reads the parked set

| Reader | What it does with it |
|---|---|
| Publish (`apps/api/src/routes/playlists.ts:783`) and push (`apps/api/src/routes/push.ts:123`) | `readLicenceIssues` becomes `readLicenceIssuesFor(tx, ctx, displayId, path)`. It reads the licences once. It answers `licence_required` when the organisation is not active, `screen_parked` when this screen is parked, and nothing otherwise |
| The push plan (`loadPushPlan`, `apps/api/src/publishing.ts:1023`) | A parked screen with content becomes `blocked` with the one issue. The pending count and the dashboard follow |
| The status view (`loadStatusViews`, `apps/api/src/display-state.ts:110`; `GET /api/displays/status` and `GET /api/displays/:id/status`) | Two new fields. `parked: boolean` is true now. `parkedFrom` is the instant this screen will be parked if nothing changes (section 3.10). The Screens list's 10-second refresh shows both, and updates when another screen is disconnected |
| `GET /api/session` | `licence.screens` gains `drop`, the next limit drop that would park screens (section 3.10). The number parked now is `inUse − limit` while active and over, and the portal works it out |

### 3.8 Races and locks

- **No new lock.** Publish and push do not take the `screen_licence` lock. Making every publication of an organisation wait behind its claims would slow push and add nothing (fact 7):
  - A claim cannot make another screen parked.
  - A revocation, a delete or a reset can only unpark a screen. A publish that read the set before that committed refuses a screen that is just about to become live, which is the safe direction.
- **What the parked decision can miss is RES-136's case.** It reads the licences without a lock, as the gate, the claim, upload, publish and push do. So a push that read "20 licences" just before a staff `licence-end` committed may commit just after it, to a screen that the end parks.
  - Michael accepted RES-136 for the gate and the claim. For upload, publish and push it is recorded, not accepted (S11, question 1).
  - The parked decision is a fifth read of the same kind.
  - Section 9, item 19, asks one explicit yes or no for upload, publish, push and the parked decision (the review's shared decision 10). It is a separate item from narrowing RES-138.
  - The runbook step after a `licence-end` already looks for such writes (operations checklist section 7.2).

### 3.9 The portal

**Data.**
- The badges come from the status view's `parked` and `parkedFrom`.
- The notices' numbers and dates come from the session (`licence.screens`).
- After a `screen_parked` rejection, the portal refreshes the session once, as it does for `licence_required` (`apps/portal/src/api/client.ts:95-116`).

**The Screens page.** `OverScreenLimitNotice` (`apps/portal/src/features/displays/list/ScreenLicencesLine.tsx`) already shows when an active organisation is over its limit. Its words (`OVER_LIMIT_TEXT`, `apps/portal/src/lib/licence.ts:125`) become:

- **Everyone:** "25 screens are connected and this organisation has 20 screen licences. The 5 screens added last are parked: they keep playing what they have, and nothing new can be pushed to them. No other screen can be paired."
- **Holders of `screen.pair`** (Editors, Admins, Owners) also read: "Disconnect screens that are no longer used to unpark the others."
- **Owners and Admins** also read: "Or ask TINNOX for more licences."
- **A Viewer** reads no instruction.

These are Guided entries of `guidance.ts`, as the licence banner's words are. The advance notice of section 3.10 follows the same split.

**Each parked screen:**

- In the list, it gets a "Parked" badge with a short description: "Keeps playing what it has. Nothing new can be pushed to it while more screens are connected than licensed."
- On its own page, the same sentence appears as a notice.
- A screen that will be parked gets a quieter "Parked from 3 March" badge instead (section 3.10).

**The order of badges.** Other designs add more statuses for a screen: "Held" from the e-mail phase, and "Copies" from the copied-player design. When a screen has more than one, they are shown in this order: Held, then Parked (or "Parked from"), then Copies. This slice adds only Parked and "Parked from", in the place that order gives them.

**Push.** A parked screen is listed as parked, with that sentence, and cannot be selected. "Push all" leaves it out, because it is not pending. `pushDialog` treats `screen_parked` as it treats `licence_required`, with no "open the content to fix it" link (`apps/portal/src/lib/pushDialog.ts:557-569`).

**The dashboard.** Parked screens are not counted among the screens whose content is blocked. A sentence of their own says "5 screens are parked".

**The Licence page.** The "in use" line adds "(5 parked)" while the organisation is over its limit.

### 3.10 A warning before screens are parked

Today a limit can drop with no warning. For example, a top-up licence ends while the base licence carries on (section 1). Shared decision 3, DECIDED by Michael, 2026-12-18 ("Approve all"): staff's tool warns whenever a grant, offer or trial would leave the customer over the limit, and the portal says in advance which screens will be parked. This section is how. The 60-day window and the wording are still this design's proposal (section 9, item 10).

**When the limit drops** (fact 8).
- One pure function in `packages/domain`, `nextLimitDropOf(grants, now, inUse)`, finds the first moment after `now` at which a licence starts or ends and more screens would be parked than are parked now.
- It answers `{ at, limit }`, or nothing.
- A drop to 0 is not a drop. It is the lock, which the "ending soon" banner already announces from `activeUntil`.
- A renewal already on file that starts as the old licence ends means no drop.
- The API and staff's tool share the function, so they cannot disagree.

**The session** gains `licence.screens.drop: { at, limit } | null`.
- It is the next drop within 60 days, the same window as the "ending soon" banner (`ENDING_SOON_MS`, `apps/portal/src/lib/licence.ts:15`).
- It is worked out over every licence row, as `activeUntil` is.
- The session's list of licences is capped at the 50 newest, so the portal alone could miss a row on an organisation with more than 50.

**The status view** gains `parkedFrom: string | null`.
- It is the instant at which this screen will be parked, if nothing changes: the same statement as section 3.6, with the future limit as its offset.
- It is null when the screen is parked already, or when no drop falls within the window.

**The Screens page**, from 60 days before the drop, shows:

- **Everyone:** "From 3 March this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 5 screens added last will be parked from that day: Front window, Lobby, Bar, Stairs and Rear door. They will keep playing what they have, but nothing new can be pushed to them."
  - Up to five screens are named, then "and 3 more".
  - Each of those screens carries the "Parked from 3 March" badge.
- **Holders of `screen.pair`** also read: "Disconnect screens that are no longer used before then to keep the others live."
- **Owners and Admins** also read: "Or ask TINNOX to keep more licences."
- **A Viewer** reads no instruction.

The day is the Sydney day that holds `at`, as the licence dates are shown (spec 4.4). The same notice, without the list of names, shows on the Licence page.

**No e-mail in this slice.** A warning e-mail before a drop belongs to the e-mail phase and its one warning policy (the review's shared decisions 6 and 8). This notice reaches only people who open the portal.

**Staff's tool.** `licenceReport` (`scripts/lib/provision.ts:985-1042`) prints after every `licence-grant` and `licence-end` and for `licence-list`. Two changes:
- **Now.** The current `WARNING:` line, shown when the organisation is over its limit, adds "(the N screens added last are parked)".
- **Later.** A new line, with no window: "WARNING: from 3 March (Sydney) the limit will be 20 screens and 25 are connected: the 5 added last will be parked then, unless screens are disconnected or another licence is granted." So staff see the drop when they write the change that causes it, and can correct it before the day: move the end, or grant another licence. Only a licence that never counted may be voided; after first use staff end it with `--now` (shared decision 2, decided 2026-12-18).
- The tool counts connected screens as live player registrations, as it does today (`scripts/lib/provision.ts:996-1003`), so it needs no new grant and names no screens.
- The later designs' trial and offer commands print the same report, so they warn the same way, as shared decision 3 asks for every grant, offer and trial.
- The tool warns and does not refuse. Shared decision 3 says "warns", so refusing such a change unless staff add `--over-limit-ok` is no longer offered.

### 3.11 The holding screen for a parked screen: PR 199's decision 6(d), open

**What was accepted for now.** On 16 December 2026, Michael accepted the open recommendations of PR 199's design "for now", and not final: "I accept other decisions for now". Its decision 6, option (d), says a parked screen shows the holding screen 30 days after a warning e-mail about that screen, provided it stays parked without a break all that time (`docs/self-serve-signup-and-billing-design.md` on that branch, section 6.5 and decision 6). The days are counted for each screen by itself. That needs one stored notice record per parked screen, with its audit row.

**Neither design builds it.** This design does not, and the e-mail phase design does not either (the review's shared decision 4). It needs three things the e-mail phase brings:
- the holding screen;
- licence contacts to warn;
- the job that sends notices.

It also needs a stored "parked since" for each screen, because the parked set here is computed and has no memory.

**What this design keeps ready for it.**
- The parked set is the one 6(d) would hold.
- A notice job can read it through the same statement, once the e-mail phase brings its list across organisations.
- Nothing here would need to change.

**Until it is decided and built, a parked screen keeps its old content with no end date.** Section 4 and the narrowed RES-138 say so. That is the gap 6(d) was meant to close: one paid licence could keep many parked screens showing static content, such as a menu board or a map, for ever.

**The question for Michael** (section 9, item 12): does 6(d) still stand?

## 4. What it does not protect against

1. **A parked screen keeps its old content with no end date.** Nothing ends it until shared decision 4 is settled and, if 6(d) stands, the e-mail phase builds the hold (section 3.11). Until then, an organisation can keep screens it pays nothing for showing content that does not change. This is the first part of the narrowed RES-138 (section 10.2).
2. **A web page item stays live on a parked screen.**
   - A parked screen shows its last publication as it plays. That is not frozen pixels: a web page item shows the page as it is now. So an organisation over its limit can still change what a parked screen shows, through a page it controls.
   - Only organisations whose web pages TINNOX has switched on are affected (`org-feature`, CMS-18). The built-in apps fetch nothing.
   - This is part of the narrowed RES-138.
3. **Emergency messages reach parked screens, by design.**
   - They are text only, up to 280 characters, each lasting up to 24 hours, and only Admins and Owners send them.
   - DEC-50 lets every organisation send them. The review's shared decision 5 proposes a shorter cap while a licence is not active, which belongs with the e-mail phase.
   - This is part of the narrowed RES-138.
4. **The advance notice is shown only in the portal.** A customer who does not open the Screens page or the Licence page in those 60 days is not told. An e-mail waits for the e-mail phase.
5. **A licence change racing a push.** This is RES-136 (section 3.8, and section 9, item 19).
6. **A replacement player that lapses while the organisation is over its limit loses the screen's licence.**
   - The old registration was revoked at the claim (fact 5). A later claim of that screen is a new screen use, and it is refused while the organisation is over the limit.
   - That is phase 1's behaviour, unchanged, and the claim's refusal already says why.
   - It is noted here because parking makes the over-limit state last longer.
7. **An offline screen and a copied player** (spec 3.6, RES-137). They are unchanged.

## 5. Contracts and compatibility

- `PUBLISH_REJECTION_CODES` gains `screen_parked`. `PushIssueSchema`'s comment names it beside `licence_required`.
- `DeliveryStatusViewSchema` (`packages/contracts/src/status.ts:36`) gains `parked: boolean` and `parkedFrom: UtcTimestamp | null`.
- `LicenceSummarySchema` gains `screens.drop: { at: UtcTimestamp, limit: number } | null`.
- **Strict schemas.** These schemas are strict, so a portal tab opened before the release fails to read the new session and status view. Shared decision 13, DECIDED by Michael, 2026-12-18 ("Approve all"): releases that change what the portal reads are grouped, so customers reload open tabs as few times as possible. So this slice ships with the next such release the build order allows, under one reload note for that release.
- **No player-facing change.** The manifest, heartbeat and pairing are untouched.
- **Rolling back.** Rolling back the API to before this slice lifts parking, and RES-138 is open again. Rolling back the migration is not needed, because an API that does not call the function is unaffected by it.

## 6. Tests and proof

Integration tests run on a private database of this branch's own (`tinnox_parked_test`), never the shared `tinnox_test`.

**`packages/db/test/migration-0027.integration.test.ts` (the migration):**

- The function returns live players and uncollected claims, including a claim within its minute after expiry.
- It does not return revoked players, completed or expired claims outside that minute, or another organisation's screens.
- It refuses to run without an organisation context.
- It agrees with `sec.screens_in_use` in every state.
- Its grant, owner, `search_path` and register entry are checked.
- The upgrade test runs from 0026 with every seed level.

**`tests/integration/licence-parked.test.ts` (the behaviour).** The test makes an organisation go over its limit in three ways: by a staff `licence-end`, by a licence's last day under `advanceClock`, and by a top-up licence that ends while the base licence carries on. Then:

- The screens added last are parked, in `created_at, id` order. A tie on `created_at` is broken by id.
- Publish and push to a parked screen are refused with `screen_parked` and a `publication.create` failure row. A push in the same request to a live screen of the same organisation publishes.
- A parked screen that is up to date is refused too.
- A replay under the same Idempotency-Key answers as before.
- Try-out and locked organisations still answer `licence_required`, not `screen_parked`.
- **The rotation test.** A replacement claim on a live screen leaves the parked set unchanged while the claim waits, and after it is collected.
- Disconnecting a live screen unparks the next one, and a later re-claim of the disconnected screen is refused.
- A staff grant unparks every screen, and the push plan then shows them as pending.
- The push plan and the status view agree with what publish answers.
- The manifest, heartbeat and emergency messages of a parked screen are unchanged.
- **The advance notice.**
  - A top-up licence ending in 30 days gives `drop` and `parkedFrom` on the right screens.
  - A drop 61 days away gives none.
  - A renewal already on file gives none.
  - A drop to 0 gives none, because the "ending soon" banner covers it.
  - After `advanceClock` past `at`, exactly the screens that had `parkedFrom` are parked.

**Elsewhere:**

- `tests/integration/cross-org.test.ts` already runs every route. Another organisation's screen answers 404 before any parked decision.
- `tests/integration/provision-member.test.ts`: both staff warning lines, after a grant, an end and a list.
- **Unit tests:**
  - `nextLimitDropOf`, over top-ups, renewals, voids and overlapping licences;
  - the messages and their singular forms;
  - `readLicenceIssuesFor`;
  - the push plan's mapping.
- **Portal component tests:** the two notices by role, the badges and their order, the push dialog with a parked screen, and the dashboard sentence.
- **No new browser test.** The component tests and the integration tests cover it. Michael may ask for one (section 9, item 24).

**Mutations** (`docs/security/mutations.json`), each proved by the tagged tests:

- `publish-parked-unchecked` and `push-parked-unchecked`: the check is removed;
- `parked-set-ignores-claims`: the set is built from registrations alone;
- `parked-order-not-the-list`: the screens are ordered by id or by registration time;
- `parked-offset-off-by-one`;
- `push-plan-shows-parked-pending`;
- `limit-drop-misses-a-top-up-end`.

## 7. Build order

Each slice is built, tested and reviewed before the next one starts.

| Slice | What | Needs |
|---|---|---|
| P1 | Migration 0027, `sec.displays_in_use()` and its register entries (the sec register, the grants snapshot, the upgrade test), and its db wrapper `displaysInUse` in `packages/db/src/sec.ts` | Items 13 to 16 |
| P2 | `nextLimitDropOf`. The contracts: `screen_parked`, the status view's `parked` and `parkedFrom`, and the session's `drop`. The parked-set statement and `readLicenceIssuesFor` in `apps/api/src/licence.ts` and `apps/api/src/publishing.ts`. Publish, push, the push plan and the status view. Staff's two warning lines | P1; items 1 to 8, 10, 11 and 17 |
| P3 | The portal (sections 3.9 and 3.10) | P2; item 9 |
| P4 | Documents: B26.6 and T23; RES-138 narrowed and RES-136 as Michael answers; the mutation records; the spec's S10 rows pointing here; the drafted decision and acceptance wording | P2, P3; items 12 and 18 to 22 |

## 8. What this design does not change

- **The pairing claim and `sec.screens_in_use`.** The free replacement over the limit and both refusal messages stay.
- **The read-only gate (B26.1) and upload (B26.3).**
- **No player route reads a licence.** The holding screen, for a locked organisation and, if 6(d) stands, for a parked screen, belongs to the e-mail phase.
- **No new audit action.** `publication.create` failure rows carry the new reason. If any later piece of parked screens needs an audit action of its own, it is named under `org.licence_*` (shared decision 11, DECIDED by Michael, 2026-12-18 ("Approve all")).
- **`AGENTS.md`.** `sec.displays_in_use` fits the existing rule for `sec.*` functions (section 1): it reads a table with no tenant policy, `pairing_session`, for the caller's own organisation only. So the reviewer's existing questions cover it.
- **`docs/decisions-2026-11.md` and `STATUS.md`.** Neither is edited without Michael's word (section 9, item 22).

## 9. What needs Michael's yes

By the repository's rules, the owner approves:
- a migration;
- a grant to a database role;
- a `sec.*` function;
- a new audit value;
- a change to a residual or a control;
- an allow-list entry;
- a decision-register row.

Items 1 to 12 are the product choices. Items 13 to 24 are the repository approvals that follow from them. Each has a recommendation.

**A. What parked screens do.**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 1 | Which screens are parked | The screens in use added last, as many as the organisation is over, in the Screens list's order (section 3.1). Worked out each time, never stored. This replaces "connected first" in PR 199's 6(b)/(d), which would need a stored "connected since" column | The customer chooses: a stored choice, a migration on `display`, a route, two audit actions and a rule against rotation. Least recently seen: changes with the network and can be gamed. Connected first: a migration on `display` |
| 2 | Who may choose | Nobody. The customer acts by disconnecting or deleting screens (Editors and up), or by asking TINNOX for licences (Owners and Admins) | Owners and Admins choose, with the costs of item 1's other way |
| 3 | What a parked screen does | Keeps playing its last publication and is never blank. No player change. A new player for it is free (section 3.2) | None that keeps DEC-26's "never playback" |
| 4 | Publish and push to a parked screen | Refused with `screen_parked`, whatever its push state: after the 404s and `licence_required`, before the content checks. Audited as a `publication.create` failure. A replay answers as before (section 3.3) | An up-to-date parked screen answers `unchanged`, with no audit row |
| 5 | How a screen is unparked | By itself, when licences grow or screens in use drop. Nothing written or audited at that moment (section 3.4) | A staff command to unpark, which needs a stored state |
| 6 | Does a parked screen count as in use | Yes (section 3.5) | No, which would let the organisation pair screens past its licences |
| 7 | Emergency messages | Reach parked screens (section 3.2). A cap on how long they last is shared decision 5, with the e-mail phase | Hold them back, which puts safety behind licensing |
| 8 | Editing a parked screen and assigning content to it | Allowed. Nothing changes on the screen until a push, and a push is refused while the screen is parked | Refuse them, which adds a per-screen rule to the read-only gate |
| 9 | The portal | The notice with both numbers and instructions by role; a badge; parked screens unselectable in push; the dashboard sentence; "(N parked)" on the Licence page; badges in the order Held, Parked, Copies (section 3.9) | Only the notice |
| 10 | Warning in the portal before screens are parked. **In principle DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 3**; the window and the way it is worked out remain open | From 60 days before a drop, the Screens page and the Licence page say when, how many and which screens. The API works out the drop over every licence row (`licence.screens.drop`, the status view's `parkedFrom`). No e-mail until the e-mail phase (section 3.10) | The portal works it out from the session's licence list. That needs no change to the session, but is wrong for an organisation with more than 50 licences, and names no screens without the status field |
| 11 | Warning in staff's tool. **DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 3: it warns** | After every grant and end, and in `licence-list`, two lines: over the limit now (with how many are parked), and the next drop that would park screens, with its day (section 3.10) | None now: refusing without `--over-limit-ok` is set aside by "warns" |
| 12 | The holding screen for a parked screen: does PR 199's decision 6(d), accepted for now on 16 December, still stand? (shared decision 4; section 3.11) | Yes, as the plan, built by the e-mail phase once the holding screen, licence contacts and the notice job exist, with its own approvals. Until then a parked screen keeps its old content with no end date, recorded in RES-138 | Withdraw 6(d). A parked screen keeps its old content with no end date for good, recorded in RES-138 as accepted |

**B. The database (needed before slice P1).**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 13 | Migration `0027_displays_in_use.sql`: one new function. No table, column, index or data change | Yes | No migration: rank by registrations alone, which leaves the rotation through free replacements open (section 3.6) |
| 14 | New function `sec.displays_in_use()`: `SETOF uuid`, `STABLE`, the caller's organisation only, `crossOrg: false` | Yes | Call `sec.screens_in_use(d)` once per display and compare counts: one call per screen per publish, for the same information |
| 15 | `EXECUTE` on it for `tinnox_app`, and no other grant | Yes | None |
| 16 | Its register entries: the `sec.*` register, the grants snapshot, and `db/upgrade-tests.json` with a test. Plus a test that it agrees with `sec.screens_in_use` | Yes | Replace `sec.screens_in_use`'s body so it counts the new function's rows. That gives one definition, but it changes the pairing claim's proven function |

**C. Audit, residuals, control and words (needed before slices P2 and P4).**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 17 | The rejection code `screen_parked`: a new value in the `reasons` of `publication.create` failure rows. No new action or field. Any later audit action is named under `org.licence_*` (**that clause DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 11**) | Yes | A new audit action for a refused publication to a parked screen |
| 18 | RES-138 narrowed, not retired, to what stays open: no end date until item 12 is built, a live web page, and emergency messages (section 4, items 1 to 3; text in 10.2). Owner Michael. Review on 2027-03-12 (**the date DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 15**) | Yes | Retire RES-138 and register the three as new residuals |
| 19 | RES-136, apart from RES-138 (shared decision 10). Michael accepted it for the gate and the claim. For upload, publish and push it is recorded, not accepted, and the parked decision would be a fifth read of the same kind (section 3.8). One explicit answer for all four (text in 10.3) | Accept for upload, publish, push and the parked decision, with the runbook's check after a `licence-end`. `tinnox_app` cannot lock a licence row, and the window is the length of one write | Close it: every licence decision takes an organisation's advisory lock in shared mode, and staff's grant and end take it alone, so a change waits for writes in flight. That is a lock on every write, and the tool waits on busy organisations |
| 20 | Control B26 gains B26.6, "a parked screen receives no new publication, and is announced before it is parked", with tagged tests and the seven mutations of section 6. T23's text says so | Yes | None |
| 21 | `docs/licence-phase-1-build-spec.md`: the S10 rows of sections 2, 3.6, 9, 10 and 11 point here. `docs/acceptance-tests.md` gains ENT-06 (PROPOSED; text in 10.4) | Yes | None |
| 22 | A decision row, DEC-51 or the next free number when it is drafted (text in 10.1). Applied to `docs/decisions-2026-11.md` only on Michael's word, in the one pass in build order (**how it is applied DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 12**); its text is still open | Draft now; apply on his word | A sentence in DEC-50 instead of a new row |
| 23 | Allow-list entries and `AGENTS.md` | None expected (section 8). If lint asks for one while building, I stop and ask | None |
| 24 | A browser (e2e) test for parked screens | No: component and integration tests cover it | One browser test of the notice and a refused push |

## 10. Drafted wording

### 10.1 Decision row DEC-51, or the next free number (on Michael's word only)

> **Parked screens (licences, slice S10).** While an active organisation has more screens in use than its licences give, the screens it added last, as many as it is over, are parked (`licence-parked-screens-design.md`). They keep playing what they have, emergency messages still reach them, and nothing new is published or pushed to them (`screen_parked`, audited as a refused publication). Nobody chooses and nothing is stored: more licences, or disconnecting screens, unpark them. A parked screen still counts as in use. From 60 days before a licence change would park screens, the portal says when and which, and staff's tool warns when the change is written. [Item 12, as Michael answers: "Until the e-mail phase builds the holding screen, a parked screen keeps its old content with no end date (RES-138); then it is held 30 days after a warning about it (PR 199, decision 6(d))", or "A parked screen keeps its old content with no end date (RES-138)".] ("…", Michael's answer.) DEC-50's "until parked screens are built, an organisation over its limit still publishes to every connected screen" then no longer holds.

### 10.2 RES-138, narrowed

> A parked screen keeps showing its last publication as it plays (docs/licence-parked-screens-design.md section 4). Publish and push refuse it with `screen_parked` (B26.6). Three things stay open. (1) It keeps that content with no end date: PR 199's decision 6(d), a holding screen 30 days after a warning about that screen, [is the plan for the e-mail phase / was withdrawn by Michael on …], so until [it is built / for good] one paid licence can keep many parked screens showing content that does not change. (2) A web page item shows the page as it is now, so an organisation over its limit can still change what a parked screen shows through a page it controls, where TINNOX has switched web pages on for it. (3) Emergency messages (text only, at most 24 hours, which every organisation may send, DEC-50) reach parked screens, by design.

### 10.3 RES-136, one clause added, for Michael's explicit answer

> …in the gate, the claim, the upload, publish and push, **and in the parked decision of publish and push**, so a write that read "active", or a screen as live, just before a staff licence-end may commit just after it… [If Michael accepts: "Accepted for upload, publish, push and the parked decision by Michael on …: '…'."]

### 10.4 Acceptance test ENT-06 (PROPOSED)

> **ENT-06 Over the screen limit, the screens added last are parked, after a warning.** Given an active organisation with 25 screens in use, a base licence for 20 and a top-up for 5 that ends in 30 days: the Screens page says that from the top-up's last day the 5 screens added last will be parked, and names them. When the top-up has ended and an Editor pushes to all screens, the 20 screens added first get the publication. The 5 added last are rejected with `screen_parked`, keep playing what they had, and get one `publication.create` failure row each. When an Editor disconnects one live screen, the next parked screen can be pushed to. When TINNOX grants 5 more licences, every screen can be pushed to.
