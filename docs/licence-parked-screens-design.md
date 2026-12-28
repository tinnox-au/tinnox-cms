# Parked screens: design (licences, slice S10)

Date: 2026-12-17. Revised 2026-12-18 after the independent review of the five later licence designs, and again after Michael decided all 16 of its shared decisions. Branch: `claude/licence-parked-screens-503fe4`, from `origin/main` at `24e2171` (licence phase 1 merged, pull request 206). Status: **APPROVED by Michael, 2026-12-18** ("Approve all", section 9): every item of section 9 is decided, and the build follows section 7. **Built** on this branch on 2026-12-20, in slices P1 to P5; section 11 says where the build differs from the text above.

**Where this sits.** On 2026-12-18 Michael set the order of the later licence work ("Yes, that order"): parked screens first, then trials, the e-mail phase, copied players and Stripe. _Note, 2026-12-28: the payment phase no longer waits for copied players (Michael, 2026-12-20, "Yes, use the waves")._ So this design's numbers are fixed:
- migration **0028**;
- control part **B26.6**;
- acceptance test **ENT-06**;
- the next free decision number when the row is drafted (**DEC-51** today).

**What is already decided.** On 2026-12-18 Michael approved all 16 shared decisions of the review's decision sheet ("Approve all"), each as recommended. These settle parts of this design, each marked DECIDED where it appears:

| Shared decision | What it settles here |
|---|---|
| 2: only a licence that was never used may be voided; after first use, staff end it with `--now` | How staff correct a change that would park screens (section 3.10) |
| 3: staff's tool warns whenever a grant, offer or trial leaves the customer over the limit, and the portal says in advance which screens will be parked | Items 10 and 11. The tool warns; it does not refuse |
| 4: PR 199's rule 6(d) stands. Parked screens are built first and keep playing their old content. The e-mail phase then adds each parked screen's own warning e-mail, and the holding screen 30 days after it, using the holding screen it builds for locked organisations | Items 3 and 12 (section 3.11) |
| 5: in try-out, while locked, or on a parked screen, only the highest severity may be sent: at most 3 messages in 24 hours, each lasting at most 60 minutes. An active organisation is otherwise unchanged | Item 7 (section 3.12). Where the rule is checked, and who builds the try-out and locked part, are items 25 and 26 |
| 8: when fewer screens are coming, warn 14 days ahead, naming the screens that will be parked | The window of item 10: 14 days, not the 60 days first proposed (section 3.10) |
| 9: one banner table of what each role sees in every state. The e-mail-phase session drafts it, Michael approves it once, and each build fills in its own rows | The wording of sections 3.9, 3.10 and 3.12 is this build's rows (item 9) |
| 10: RES-136 is accepted everywhere the licence is read without a lock, the parked decision included | Item 19 (section 3.8) |
| 11: every licence audit name starts `org.licence_*` | The naming clause of item 17. This design adds no audit action |
| 12: one pass over the decision register, in build order | How item 22's row is applied |
| 13: releases that change what the portal reads are grouped, so customers reload as few times as possible | How this slice ships (section 5) |
| 15: every new accepted risk is reviewed on 2027-03-12 | The review date of item 18 |
| 16: the mail provider review (RES-114) finishes before the e-mail phase ships. Until then nothing is held in production | When parked screens stop keeping old content for ever (section 4) |

Shared decisions 1, 6, 7 and 14 do not touch this design.

**How to read this.** Section 0 is the whole design in plain words. Sections 1 and 2 give the problem and the facts in the code that the design rests on. Section 3 is the design. Sections 4 to 8 are for the engineers and the reviewer. Section 9 is the list of approvals. Section 10 has the wording drafted for the registers.

**Evidence.** A path such as `apps/api/src/routes/push.ts:123` is a file and line at commit `24e2171`. "Unverified pending runtime" marks something read in the code and not yet run.

## 0. Summary

1. **An organisation can have more screens connected than it has licences.** This happens when a licence ends, or is replaced by a smaller one, while screens are connected. An example is a top-up licence that ends while the base licence carries on. Phase 1 stops it pairing another screen, but it can still publish and push to every connected screen (RES-138).
2. **Parked screens close that gap.** While an active organisation has more screens in use than licences, the screens it added last are **parked**, as many as it is over. With 25 screens in use and 20 licences, the 5 added last are parked.
3. **A parked screen keeps playing what it has.** Parking never blanks a screen, and nothing about the player changes. The e-mail phase later adds a warning e-mail for each parked screen, and the holding screen 30 days after it (shared decision 4). Until that ships, a parked screen keeps its old content with no end date.
4. **Nothing new can be published or pushed to a parked screen.** Publish and push answer that screen with the rejection `screen_parked`. The attempt is audited, as every rejected publication is.
5. **Emergency messages to a parked screen are limited** (shared decision 5). Only the highest severity, at most 3 in 24 hours, each lasting at most 60 minutes. The limit is checked when a message is sent.
6. **Nobody chooses which screens are parked, and nothing is stored.** The rule is worked out each time from the screens in use, in the Screens list's order, which is the order they were added: the first 20 stay live and the rest are parked.
7. **Customers are warned before screens are parked.** From 14 days before a licence change would park screens, the Screens page says when, how many and which screens (shared decisions 3 and 8). Staff's tool warns as soon as a grant or an end would leave the customer over the limit, now or later.
8. **A screen is unparked by itself.** It happens when TINNOX adds licences, or when the organisation disconnects or deletes screens it no longer uses. Nothing is written when it happens.
9. **A parked screen still counts as in use.** The pairing claim does not change.
10. **The portal says which screens are parked and why.** Each one gets a badge, the over-limit notice gives both numbers, and parked screens are shown as not pushable.
11. **One migration, with one new database function.** `sec.displays_in_use()` returns which of the organisation's own screens use a licence. No tables change, and no table gets a new grant.

## 1. The problem

- **The pairing claim counts, and publishing does not.** The claim refuses a screen that uses no licence yet once the licences are used (`apps/api/src/routes/displays.ts:537-653`, `screenLimitOfClaim` in `apps/api/src/licence.ts:185-217`). Publish and push read only the organisation's *state*, so an active organisation publishes to every screen, whatever its count (`licenceIssuesOf`, `apps/api/src/publishing.ts:1153-1171`; its comment names RES-138).
- **The register records the gap.** RES-138 says that, until parked screens are built, an active organisation over its limit can still publish and push to every connected screen. Michael owns it, and it is due for review on 2027-03-12 (`docs/security/controls.json`, control B26.3, threat T23).
- **How an organisation gets over its limit.**
  - A staff `licence-end` while more screens are connected than the new limit.
  - A licence that reaches its last day while others carry on: a top-up, or a smaller renewal.
  - A claim made before such a change and collected after it, which B26 already accepts (`sec.pairing_complete` checks no licence).
  - Nothing warns the customer today. Staff's tool warns only when the organisation is over its limit at the moment the command runs (`scripts/lib/provision.ts:1036-1040`).
- **Why it matters.** Screens are what a customer pays for (DEC-50: "we charge per screen"). An organisation that renews for 20 screens while 25 are connected would otherwise keep using 25. Trials and Stripe make "more screens connected than paid for" a normal event, which is why this design comes first.

## 2. Facts the design rests on

1. **Only a publication changes what a screen plays.**
   - The player fetches the manifest of `display_delivery.desired_publication_id` (`apps/api/src/routes/player.ts:507-548`).
   - Only `createPublication` writes that column (`apps/api/src/publishing.ts:1112-1119`).
   - Two routes call it: publish (`apps/api/src/routes/playlists.ts:825`) and push (`apps/api/src/routes/push.ts:167`).
   - The portal pushes. Publish is kept for scripts and tests (`apps/api/src/auth/permissions.ts:249`).
2. **A publication never changes.** Editing or assigning content changes nothing on a screen until a push (decision P2-05). The screen's rotation, working hours and content rectangle are part of the publication (`DISPLAY_PLAN_COLUMNS`, `apps/api/src/publishing.ts:98-102`).
3. **What still changes on a screen without a publication.**
   - Emergency messages, which reach the player through its heartbeat (`apps/api/src/routes/player.ts:793-806`). They are text only, with a heading of up to 60 characters and a body of up to 280. Each lasts at most 24 hours (`packages/contracts/src/emergency.ts`).
     - They are sent to every screen or to named screens (`EmergencyTargetSchema`, `packages/contracts/src/emergency.ts:136`).
     - Sending takes the organisation's `emergency_trigger_count` lock, and every attempt writes an `emergency.trigger` audit row (`apps/api/src/routes/emergency.ts:295-420`).
   - A web page item, which shows the page as it is now.
   - Not the built-in apps (clock, date, countdown, ticker, QR code, text). They carry their settings in the publication and fetch nothing (`packages/contracts/src/app.ts:8`).
4. **"In use" has one definition**: a screen with a live player registration, or with a claim that no player has collected yet.
   - The count comes from `sec.screens_in_use` (`db/migrations/0026_licence_grant.sql:155-183`).
   - It is a `sec.*` function because `tinnox_app` cannot read `pairing_session`.
   - It returns a count, not which screens.
5. **A replacement player gives up the old registration when it is claimed, not when it is collected.**
   - `sec.pairing_claim` revokes the screen's live registration, with reason `replaced`, in the claim's own transaction (`db/migrations/0017_display_delete.sql:163-167`).
   - Until the new player collects its credential, the screen is in use only through its claim, and `tinnox_app` cannot see that claim.
   - A new player for a screen that already uses a licence is free, over the limit too (DEC-50, "Yes, allow it").
6. **The Screens list is in the order the screens were added.**
   - The list is sorted `ORDER BY d.created_at, d.id` (`apps/api/src/routes/displays.ts:249`).
   - `tinnox_app` may insert a display, but it holds no `UPDATE` on `display.created_at`. Its `UPDATE` covers 17 other columns (`packages/db/test/catalogue/grants.json`, read 2026-12-17).
   - So once a screen is added, its place in that order never changes.
7. **Under a fixed limit, the screens in use cannot grow past it.**
   - A claim of a screen that uses no licence passes only when one more still fits (`withCountedLimit` under the `screen_licence` lock).
   - A replacement claim, or a collection, changes *how* a screen is in use, not *whether* it is.
   - Only `sec.pairing_complete` inserts a player registration (`db/migrations/0013_roles_and_members.sql:545`), and it turns a counted claim into a registration.
   - So only a licence change, or a licence reaching its last day, can put an organisation over its limit. While the limit holds still, a screen can leave the parked set but never enter it. Section 3.8 relies on this.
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
- In try-out or locked, no screen is "parked". The whole organisation is read-only, and every publication is refused with `licence_required` (B26.3), as today.

**Nothing is stored.** The parked set is worked out each time it is needed, from the licences, the screens in use and the clock, as the licence state is (spec 4.2). A stored flag would be wrong as soon as a licence reached its last day, because time passing writes nothing. The e-mail phase stores its own record of each parked screen's warning, as 6(d) needs (section 3.11). That record does not decide which screens are parked.

**Why this order, and the options weighed.**

| Option | For | Against |
|---|---|---|
| **The screens added last are parked** (recommended) | Easy to explain: the last screens in the Screens list. The order never changes once a screen is added (fact 6). A new player for a screen does not move it. No new route, nothing stored, no new audit action | The customer cannot keep one particular late screen live without first disconnecting or deleting enough earlier ones |
| The customer chooses (Owners and Admins mark screens to park) | Keeps the screens the customer cares about live | It needs a stored choice (a migration that alters `display`), a new route with its permission row, two new audit actions, and portal controls. A choice that can change lets an organisation **rotate**: park half the screens, push to the other half, swap, and push again, so 20 licences update 40 screens. Closing that needs a rule such as "a parked choice holds for 30 days", which is more to explain and test. A default order is still needed until someone chooses |
| The screens seen least recently are parked | Offline screens would be parked first | The set changes with the network, with nobody acting. Unplugging a screen frees a live slot for another, so it can be gamed. The portal could not say which screens will take a push |
| The screens connected last (by pairing time) are parked. This is PR 199's wording ("the screens connected first stay licensed", in its decision 6) | Closer to "newest" in plain words | A replacement player gets a new registration (fact 5), so the time would need a stored "connected since" column: a migration that alters `display`. Shared decision 4 confirmed 6(d)'s hold, not this order. Section 9, item 1, asks Michael to confirm "added" in place of "connected" |

**Who may choose:** nobody. This follows from the rule. The customer still has two ways to act, and both exist already:

- **Disconnect or delete screens it no longer uses.** That needs `screen.pair` or `screen.setup`, which Editors, Admins and Owners hold. Both are `always` rows of the read-only rule (`apps/api/src/auth/permissions.ts:159`, `:166`).
- **Ask TINNOX for more licences.**

A customer choice can be added later, if customers ask for it: the chosen screens first, then the same order. It would need its own design and a rule against rotation.

### 3.2 What a parked screen does

**DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 4: parked screens are built first and keep playing their old content.**

- **It keeps playing its last publication**, with its own schedule, layout, working hours and rotation. Parking never blanks a screen. DEC-26's "a lapse locks publishing, never playback" holds until the e-mail phase's hold (section 3.11).
  - One edge case: a screen parked before it ever received a publication keeps showing what the player shows when it has none, as it did before it was parked.
- **Nothing about the player changes.** No player route reads a licence (spec 9), and the player protocol is unchanged. Heartbeats, status, play reports, media links for its current publication, offline alerts and software updates all work as before.
- **Emergency messages still reach it, within shared decision 5's limits**, which are checked when a message is sent (section 3.12).
- **A new player for it is free** (DEC-50). The screen stays parked, and the new player gets the screen's current publication.
- **It can still be edited, have content assigned, and be disconnected or deleted.** Edits and assignments change nothing on the screen until a push (fact 2), and a push is refused while the screen is parked.

### 3.3 Publish and push

- **A new rejection code, `screen_parked`**, goes in `PUBLISH_REJECTION_CODES` (`packages/contracts/src/playlist.ts:334-369`). It is no fault of the content. It is the only issue reported for that screen, at the path `playlist`, `schedule` or `layout`, as `licence_required` is.
- **The order of checks**, inside the publication's own change:
  1. the Idempotency-Key replay, so a repeat of a publication already made answers as before;
  2. the screen and its content, found under row-level security (404 first);
  3. a screen with nothing assigned is skipped, by push only, as today;
  4. `licence_required` when the organisation is not active;
  5. `screen_parked` when this screen is parked;
  6. only then, the content's own checks.
- **A parked screen is refused whatever its push state**, including a screen that is already up to date. One rule is simpler to explain and to test: a parked screen receives nothing.
- **It is audited as today's rejections are.** The row is `publication.create`, with result `failure`, `reasons: ['screen_parked']` and `via` (`auditRejectedPublication`, `apps/api/src/publishing.ts:1194-1217`). That meets D3: a publishing attempt is audited whatever its result. There is no new audit action and no new detail field; the new value appears only in `reasons`.
- **What each route answers.**
  - Push: per screen, `outcome: 'rejected'` with the issue (`apps/api/src/routes/push.ts:132-154`). The other screens in the same push go on.
  - Publish: `422 publication_rejected` with the one issue. Nothing is assigned.
- **The message is the same for every role**, because the person pushing may be an Editor: "This screen is parked: 25 screens are connected and this organisation has 20 screen licences, so the 5 added last are parked. It keeps playing what it has. New content reaches it once screens are disconnected or TINNOX adds licences." It uses the singular for 1 licence and for 1 parked screen.
- **The push plan** (`GET /api/push`, which the dashboard's pending count also reads, `apps/api/src/routes/overview.ts:68`):
  - a parked screen with content assigned shows as `blocked`, with the one issue `screen_parked`, so it is not pending;
  - a parked screen with nothing assigned stays `nothing_assigned`;
  - there is no new push state.

### 3.4 Unparking

- **It is automatic and computed.** The next read after any of these finds fewer parked screens, or none:
  - TINNOX grants a licence;
  - the organisation disconnects a player or deletes a screen;
  - a player resets itself;
  - a claim lapses uncollected.
- **Nothing is written and nothing is audited when a screen is unparked.** The change that causes it already has its own audit row (`org.licence_grant`, `player.revoke`, `display.delete`), or it is a claim lapsing, which is time passing. _Note, 2026-12-28: a licence that a paid Stripe invoice writes has the row `org.licence_paid` (payment phase, built and not released)._
- **An unparked screen still plays its old publication until someone pushes.** If its content changed meanwhile, the push plan shows it as pending (`changes` or `never_pushed`), and the dashboard counts it.
- **Parking by time works the same way in reverse.** When a licence reaches its last day, the next read parks the screens over the new limit. Nothing is written, as phase 1 writes nothing when an organisation locks (spec 4.2). Section 3.10 is how the customer hears of it first.

### 3.5 A parked screen counts as in use

Yes. It holds a player and plays content, which is what the licence is for. The count in the session (`screens.inUse`), the "25 of 20 in use" line, and the pairing claim all stay as they are.

If parked screens did not count, the organisation would be back under its limit and could pair more screens. Those new screens would be the newest, so they would be parked at once, and the count would no longer say what is connected.

### 3.6 The new function, and where the rule lives

- **`sec.displays_in_use()`** returns `SETOF uuid`: the ids of the caller's organisation's displays that use a licence now. It uses the same definition as `sec.screens_in_use`, with the same one-minute grace on an expired claim (fact 4).
  - It refuses to run without an organisation context.
  - It takes nothing from its caller. It reads `player_registration` and `pairing_session` only, as `sec.screens_in_use` does.
  - It is `STABLE` and takes no lock.
  - It is owned by `tinnox_definer`, and `tinnox_app` gets `EXECUTE`. It is not a read across organisations (`crossOrg: false` in the register).
- **Why a new function is needed.** The parked set needs to know *which* screens are in use. A claim that no player has collected yet is a `pairing_session` row, and `tinnox_app` cannot read that table.
- **Why the claims cannot be left out.** A rank built from registrations alone opens a rotation through free replacements:
  1. Start a new player for a live screen. Its registration is revoked at the claim (fact 5).
  2. A parked screen moves up into that slot for as long as the claim waits, which can be minutes.
  3. Push to it, let the new player collect, and repeat with the next live screen.
- **The rule stays in the API**, in one function, `parkedScreens(tx, limit)`, in `apps/api/src/licence.ts`. It reads the organisation's own displays under row-level security, keeps those the database function returns, sorts them in the list's order and skips the first `L`:

  ```sql
  SELECT d.id, count(*) OVER () AS in_use
  FROM display d
  WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL
    AND d.id IN (SELECT sec.displays_in_use())
  ORDER BY d.created_at, d.id
  OFFSET $1   -- the limit L, or the future limit of section 3.10
  ```

  So the order lives in API code, with its own tests and mutations. The database function answers only "which of my screens use a licence". The e-mail phase's notice job reads parked screens through `parkedScreens` too.
- **`sec.screens_in_use` is not changed.** A merged migration is never edited, and the pairing claim's proof (B26.2 and its mutations) stays as it is (2026-12-24: one mutation changed. The claim now asks whether the screen itself uses a licence, where it compared two counts, so `claim-counts-the-claimed-screen` takes out that question too; the test it proves is unchanged). Instead, a test checks that the two functions agree in every state the integration tests build:
  - `sec.screens_in_use(NULL)` equals the number of rows `sec.displays_in_use()` returns;
  - leaving out one display lowers the count only when that display is among those rows.
- **Cost.**
  - The function runs once for each publish, each screen of a push, each push plan, each status read, and each emergency message sent. The Screens list reads statuses every 10 s while its tab is visible.
  - Each call costs about as much as the count `GET /api/session` already makes.
  - `pairing_session` has no index on `org_id`, so both functions scan it. The table is purged by age (`sec.pairing_purge`, `db/migrations/0002_security_functions.sql:345`).
  - This is unverified pending runtime. If it measures slow, a partial index is a later item with its own approval.

### 3.7 What reads the parked set

| Reader | What it does with it |
|---|---|
| Publish (`apps/api/src/routes/playlists.ts:783`) and push (`apps/api/src/routes/push.ts:123`) | `readLicenceIssues` becomes `readLicenceIssuesFor(tx, ctx, displayId, path)`. It reads the licences once. It answers `licence_required` when the organisation is not active, `screen_parked` when this screen is parked, and nothing otherwise |
| The push plan (`loadPushPlan`, `apps/api/src/publishing.ts:1023`) | A parked screen with content becomes `blocked`, with the one issue. The pending count and the dashboard follow |
| The status view (`loadStatusViews`, `apps/api/src/display-state.ts:110`; `GET /api/displays/status` and `GET /api/displays/:id/status`) | Two new fields: `parked: boolean`, and `parkedFrom`, the instant this screen will be parked if nothing changes (section 3.10). The Screens list's 10-second refresh shows both, and they update when another screen is disconnected |
| Sending an emergency message (`apps/api/src/routes/emergency.ts:295`) | Whether the message reaches a parked screen, and so whether shared decision 5's limits apply (section 3.12) |
| `GET /api/session` | `licence.screens` gains `drop`, the next limit drop that would park screens (section 3.10). The number parked now is `inUse − limit` while active and over; the portal works it out |

### 3.8 Races and locks

- **No new lock.** Publish and push do not take the `screen_licence` lock. Making every publication of an organisation wait behind its claims would slow push and add nothing (fact 7).
  - A claim cannot make another screen parked.
  - A revocation, a delete or a reset can only unpark a screen. A publish that read the set before that committed refuses a screen that is just about to become live, which is the safe direction.
- **RES-136: DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 10.** RES-136 is accepted everywhere the licence is read without a lock: the gate, the pairing claim, upload, publish, push, the parked decision and the hold.
  - So a push that read "20 licences" just before a staff `licence-end` committed may commit just after it, to a screen the end parks.
  - The window is one request. The runbook step after each `licence-end` checks what changed around it (operations checklist section 7.2).
  - Section 10.3 has the register's text.

### 3.9 The portal

**Data.**
- The badges come from the status view's `parked` and `parkedFrom`.
- The notices' numbers and dates come from the session (`licence.screens`).
- After a `screen_parked` rejection, the portal refreshes the session once, as it does for `licence_required` (`apps/portal/src/api/client.ts:95-116`).

**Wording.** The sentences below, in 3.10 and in 3.12, are this build's rows of the one banner table of shared decision 9. The e-mail-phase session drafts that table and Michael approves it once. If the table is not approved when the portal slice is built, the slice uses these sentences as Michael approves them in item 9.

**The Screens page.** `OverScreenLimitNotice` (`apps/portal/src/features/displays/list/ScreenLicencesLine.tsx`) already shows when an active organisation is over its limit. Its words (`OVER_LIMIT_TEXT`, `apps/portal/src/lib/licence.ts:125`) become:

- **Everyone:** "25 screens are connected and this organisation has 20 screen licences. The 5 screens added last are parked: they keep playing what they have, and nothing new can be pushed to them. No other screen can be paired."
- **Holders of `screen.pair`** (Editors, Admins, Owners) also read: "Disconnect screens that are no longer used to unpark the others."
- **Owners and Admins** also read: "Or ask TINNOX for more licences."
- **A Viewer** reads no instruction.

The e-mail phase adds its own sentence for a parked screen's warning and hold, in its rows of the same table. These are Guided entries of `guidance.ts`, as the licence banner's words are.

**Each parked screen:**

- In the list: a "Parked" badge, with a short description: "Keeps playing what it has. Nothing new can be pushed to it while more screens are connected than licensed."
- On its own page: the same sentence as a notice.
- A screen that will be parked gets a quieter "Parked from 3 March" badge instead (section 3.10).

**The order of badges.** The e-mail phase adds "Held" and the copied-player design adds "Copies". When a screen has more than one, they show in the order Held, Parked (or "Parked from"), Copies. This slice adds only Parked and "Parked from", in the place that order gives them.

**Push.** A parked screen is listed as parked, with that sentence, and cannot be selected. "Push all" leaves it out, because it is not pending. `pushDialog` treats `screen_parked` as it treats `licence_required`: there is no "open the content to fix it" link (`apps/portal/src/lib/pushDialog.ts:557-569`).

**Emergency messages** (section 3.12). When the chosen screens include a parked one, the send form offers only the highest severity and up to 60 minutes, and says why: "Some of these screens are parked. A parked screen shows only Emergency messages of up to 60 minutes, at most 3 in 24 hours."

**The dashboard.** Parked screens are not counted among the screens whose content is blocked. A sentence of their own says "5 screens are parked".

**The Licence page.** The "in use" line adds "(5 parked)" while the organisation is over its limit.

### 3.10 A warning before screens are parked

**DECIDED by Michael, 2026-12-18 ("Approve all"):**
- **Shared decision 3:** staff's tool warns whenever a grant, offer or trial would leave the customer over the limit, and the portal says in advance which screens will be parked.
- **Shared decision 8:** when fewer screens are coming, warn 14 days ahead, naming the screens that will be parked.

This section is how.

**When the limit drops** (fact 8).
- One pure function in `packages/domain`, `nextLimitDropOf(grants, now, inUse)`, finds the first moment after `now` at which a licence starts or ends and more screens would be parked than are parked now.
- It answers `{ at, limit }`, or nothing.
- A drop to 0 is not a drop. It is the lock, which the "ending soon" banner already announces from `activeUntil`.
- A renewal already on file, starting as the old licence ends, means no drop.
- The API and the e-mail phase's notice job share this function, so they cannot disagree. Staff's tool looks further: see "A smaller licence after a gap" below.

**The session** gains `licence.screens.drop: { at, limit } | null`.
- It is the next drop within 14 days (shared decision 8).
- It is worked out over every licence row, as `activeUntil` is. The session's list of licences is capped at the 50 newest, so the portal alone could miss a row of an organisation with more than 50.

**The status view** gains `parkedFrom: string | null`.
- It is the instant this screen will be parked if nothing changes: the statement of section 3.6, with the future limit as its offset.
- It is null when the screen is parked already, or when no drop falls within the 14 days.

**The Screens page**, from 14 days before the drop, shows:

- **Everyone:** "From 3 March this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 5 screens added last will be parked from that day: Front window, Lobby, Bar, Stairs and Rear door. They will keep playing what they have, but nothing new can be pushed to them."
  - Up to five screens are named, then "and 3 more".
  - Each of them carries the "Parked from 3 March" badge.
- **Holders of `screen.pair`** also read: "Disconnect screens that are no longer used before then to keep the others live."
- **Owners and Admins** also read: "Or ask TINNOX to keep more licences."
- **A Viewer** reads no instruction.

The day is the Sydney day that holds `at`, as licence dates are shown (spec 4.4). The same notice, without the names, shows on the Licence page.

**The e-mail comes with the e-mail phase.** Shared decision 8's warning e-mail 14 days before fewer screens, naming them, goes to the licence contacts of shared decision 6. Both are the e-mail phase's. Until then, this notice reaches only people who open the portal.

**Staff's tool.** `licenceReport` (`scripts/lib/provision.ts:985-1042`) prints after every `licence-grant` and `licence-end`, and for `licence-list`.
- **Now.** The current `WARNING:` line, shown when the organisation is over its limit, adds "(the N screens added last are parked)".
- **Later.** A new line, with no window: "WARNING: from 3 March (Sydney) the limit will be 20 screens and 25 are connected: the 5 added last will be parked then, unless screens are disconnected or another licence is granted."
  - So staff see the drop when they write the change that causes it, and can correct it before the day: move the end, or grant another licence.
  - Only a licence that never counted may be voided. After first use, staff end it with `--now` (shared decision 2).
- The tool counts connected screens as live player registrations, as it does today (`scripts/lib/provision.ts:996-1003`). So it needs no new grant, and it names no screens.
- The trial and offer commands of the later designs print the same report, so they warn the same way.
- The tool warns and does not refuse.

**A smaller licence after a gap** (added 2026-12-24). When a licence ends, some days pass with none, and then a licence for fewer screens starts, screens are parked on that day.
- The shared function stops where cover runs out, so the portal and the e-mails do not say in advance that screens will be parked on that day. (They do name the day the next licence starts.) The same holds for a smaller licence on file while the organisation is locked or in try-out.
- Staff's tool does see it: `limitDropsAcrossGaps` (`packages/domain/src/licence.ts`), used by the tool alone, looks past the gap and prints the same "Later" line.
- **Accepted by Michael, 2026-12-24 ("Take all thirteen", item 12):** in this rare case (staff must type a later first day) staff tell the customer. Each parked screen still gets its own e-mail, 30 days before it is held (section 3.11).

### 3.11 The holding screen for a parked screen: PR 199's decision 6(d)

Added 2026-12-23: the hold and the warning e-mails are built by the e-mail phase (`licence-email-phase-design.md` section 6.10) and are not yet live.

**DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 4.** PR 199's rule 6(d) stands. Parked screens are built first and keep playing their old content. The e-mail phase then adds:
- the parked screen's own warning e-mail;
- the holding screen 30 days after that e-mail, using the same holding screen it builds for locked organisations.

In 6(d)'s terms (PR 199's design, section 6.5), the days are counted for each screen by itself, and only while it stays parked without a break. "No notice, no hold."

**What the e-mail phase builds, and what this design gives it.**
- **The e-mail phase builds:**
  - the holding screen;
  - the licence contacts;
  - the notice job;
  - a stored notice record for each parked screen, with its audit row under `org.licence_*`. The record is 6(d)'s "parked since", because the parked set here is computed and has no memory.
- **This design gives it:**
  - which screens are parked, through `parkedScreens` (section 3.6);
  - which will be, through `nextLimitDropOf` and `parkedFrom` (section 3.10);
  - the order they are chosen in.
- Nothing here changes when the hold is added. The hold is the first time a player route reads a licence, and that change and its approvals are the e-mail phase's.

**Until the hold ships, a parked screen keeps its old content with no end date.** The hold also waits for the mail provider review (shared decision 16): until that review finishes, nothing is held in production. Section 4 and the narrowed RES-138 say so.

### 3.12 Emergency messages and parked screens

**DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 5.** In try-out, while locked, or on a parked screen, only the highest severity may be sent, at most 3 messages in 24 hours, each lasting at most 60 minutes. An active organisation is unchanged.

**Where it is checked: when a message is sent**, in `POST /api/emergency-messages`, inside its own change. The order:
1. the Idempotency-Key replay;
2. the named screens (404 first);
3. the licence rule below;
4. the existing hourly limit, under the existing `emergency_trigger_count` lock, which already serialises an organisation's sends.

The heartbeat stays as it is: no player route reads a licence.

**When a message is restricted.**
- The organisation is in try-out or locked. Every message is restricted. This is the part item 26 asks about.
- Or the organisation is active and the message reaches a parked screen:
  - its target is every screen, and at least one screen is parked;
  - or it names a screen that is parked.
- A message to named live screens only is not restricted. An active organisation keeps its full choice there.

**What a restricted message must be.**
- **Severity:** the highest, Emergency.
- **Duration:** at most 60 minutes.
- **Count:** fewer than 3 restricted messages in the last 24 hours. A message counts if it was sent in the last 24 hours and reaches a screen that is restricted now: every message, in try-out or locked; one to every screen, or to a screen parked now, while active.
  - The count needs nothing stored. It may also count a message sent before a screen was parked, which is the strict direction.

**A refusal.**
- The answer is 409, with a new error code, `licence_restricted`. Its message says which rule failed. For example: "Some of these screens are parked. A parked screen shows only Emergency messages of up to 60 minutes, at most 3 in 24 hours. The next can be sent after 14:20."
- The attempt writes an `emergency.trigger` row with result `denied` and a new reason, `licence_restricted`, as D3 asks for every trigger attempt. There is no new audit action.
- Clearing a message always works, as today.

**The read-only rule's table.** `POST /api/emergency-messages` changes from `always` to `route`. The route now decides for itself, because its refusal commits an audit row (spec 6.1). The unit test that pins the table changes with it.

**What it does not stop.**
- A message sent before a screen was parked, or before the organisation locked, keeps showing on that screen until its own end, at most 24 hours. A message is never cut short.
- This is part of the narrowed RES-138.

## 4. What it does not protect against

1. **A parked screen keeps its old content until the e-mail phase's hold ships.** Shared decision 4 decided the hold: 30 days after each parked screen's own warning e-mail. It waits for the e-mail phase, and in production also for the mail provider review (shared decision 16). Until then there is no end date, and an organisation can keep screens it does not pay for showing content that never changes, such as a menu board or a map. This is the first part of the narrowed RES-138 (section 10.2).
2. **A web page item stays live on a parked screen.**
   - A parked screen shows its last publication as it plays, and that is not frozen pixels. A web page item shows the page as it is now. So an organisation over its limit can still change what a parked screen shows, through a page it controls.
   - This affects only organisations whose web pages TINNOX has switched on (`org-feature`, CMS-18). The built-in apps fetch nothing.
   - It is part of the narrowed RES-138.
3. **Emergency messages within shared decision 5's limits reach parked screens, by design.** A message sent before a screen was parked runs to its own end, at most 24 hours (section 3.12). This is part of the narrowed RES-138.
4. **Until the e-mail phase, the warning shows only in the portal.** A customer who does not open the Screens page or the Licence page during those 14 days is not told.
5. **A licence change racing a push.** This is RES-136, accepted everywhere by shared decision 10 (section 3.8).
6. **A replacement player that lapses while the organisation is over its limit loses the screen's licence.**
   - The old registration was revoked at the claim (fact 5). A later claim of that screen is a new screen use, and it is refused while the organisation is over the limit.
   - That is phase 1's behaviour, unchanged, and the claim's refusal already says why.
   - It is noted here because parking makes the over-limit state last longer.
7. **An offline screen, and a copied player** (spec 3.6, RES-137). These are unchanged.

## 5. Contracts and compatibility

- `PUBLISH_REJECTION_CODES` gains `screen_parked`. `PushIssueSchema`'s comment names it beside `licence_required`.
- The closed error list (`packages/contracts/src/errors.ts`) gains `licence_restricted` (409).
- The `emergency.trigger` denied detail, a closed type with the one reason `rate_limited` today (`packages/contracts/src/audit.ts:695-708`), gains `licence_restricted`.
- `DeliveryStatusViewSchema` (`packages/contracts/src/status.ts:36`) gains `parked: boolean` and `parkedFrom: UtcTimestamp | null`.
- `LicenceSummarySchema` gains `screens.drop: { at: UtcTimestamp, limit: number } | null`.
- **Strict schemas.** These schemas are strict, so a portal tab opened before the release fails to read the new session and status view.
  - Shared decision 13 is DECIDED by Michael, 2026-12-18 ("Approve all"): releases that change what the portal reads are grouped, so customers reload open tabs as few times as possible.
  - So this slice ships with the next such release the build order allows, with one reload note for that release.
- **No player-facing change.** The manifest, heartbeat and pairing are untouched.
- **Taking the rule out again.**
  - The normal deploy cannot start a commit from before this slice: the migration runner refuses a database that has a migration the commit lacks, after the API has stopped.
  - A new commit that removes the rule and keeps every migration file lifts parking and the emergency limits, and RES-138 is open again. An API that does not call the function is unaffected by the migration.

## 6. Tests and proof

Integration tests run on a private database of this branch's own (`tinnox_parked_test`), never on the shared `tinnox_test`.

**`packages/db/test/migration-0028.integration.test.ts` (the migration):**

- It returns live players and uncollected claims, including a claim within its minute after expiry.
- It does not return revoked players, completed or expired claims outside that minute, or another organisation's screens.
- It refuses to run without an organisation context.
- It agrees with `sec.screens_in_use` in every state.
- Its grant, owner, `search_path` and register entry are checked.
- The upgrade test runs from 0026 with every seed level.

**`tests/integration/licence-parked.test.ts` (the behaviour).** An organisation is put over its limit three ways: by a staff `licence-end`, by a licence's last day under `advanceClock`, and by a top-up that ends while the base licence carries on. Then:

- **Which screens are parked.** The screens added last are parked, in `created_at, id` order. A tie on `created_at` is broken by id.
- **Publish and push.**
  - Publish and push to a parked screen are refused with `screen_parked` and a `publication.create` failure row. A push in the same request to a live screen of the same organisation publishes.
  - A parked screen that is up to date is refused too.
  - A replay under the same Idempotency-Key answers as before.
  - Try-out and locked organisations still answer `licence_required`, not `screen_parked`.
- **The rotation test.** A replacement claim on a live screen leaves the parked set unchanged while the claim waits, and after it is collected.
- **Unparking.**
  - Disconnecting a live screen unparks the next one. A later re-claim of the disconnected screen is refused.
  - A staff grant unparks every screen, and the push plan then shows them as pending.
- **Consistency.** The push plan and the status view agree with what publish answers.
- **The player.** The manifest and heartbeat of a parked screen are unchanged.
- **The advance notice.**
  - A top-up ending in 10 days gives `drop`, and `parkedFrom` on the right screens.
  - A drop 15 days away gives none.
  - A renewal already on file gives none.
  - A drop to 0 gives none, because the "ending soon" banner covers it.
  - After `advanceClock` past `at`, exactly the screens that had `parkedFrom` are parked.
- **Emergency messages** (section 3.12).
  - A Warning, or a message of 61 minutes, to every screen of an organisation with a parked screen is refused with `licence_restricted` and a denied `emergency.trigger` row.
  - The same message to named live screens only is sent.
  - An Emergency message of 60 minutes to a parked screen is sent three times in 24 hours, and the fourth is refused.
  - In try-out and locked, the same limits apply to every message (if item 26 is yes).
  - Clearing works in every case.
  - A message that was sent reaches the parked screen through the heartbeat as before.

**Elsewhere:**

- `tests/integration/cross-org.test.ts` already runs every route. Another organisation's screen answers 404 before any parked or emergency decision.
- `tests/integration/provision-member.test.ts`: both staff warning lines, after a grant, after an end, and in a list.
- **Unit tests:**
  - `nextLimitDropOf`, over top-ups, renewals, voids and overlapping licences;
  - the emergency rule, as a pure function of state, target, severity, duration and count;
  - the messages, and their singular forms;
  - `readLicenceIssuesFor`;
  - the push plan's mapping;
  - the read-only rule's pinned table, with the emergency send now `route`.
- **Portal component tests:**
  - the notices, by role;
  - the badges and their order;
  - the push dialog with a parked screen;
  - the emergency form with a parked screen chosen;
  - the dashboard sentence.
- **No new browser test.** The component and integration tests cover it. Michael may ask for one (section 9, item 24).

**Mutations** (`docs/security/mutations.json`), each proved by the tagged tests:

- `publish-parked-unchecked` and `push-parked-unchecked`: the check is removed;
- `parked-set-ignores-claims`: registrations alone;
- `parked-order-not-the-list`: ordered by id or by registration time;
- `parked-offset-off-by-one`;
- `push-plan-shows-parked-pending`;
- `limit-drop-misses-a-top-up-end`;
- `emergency-parked-rule-unchecked`: the severity and duration check is removed;
- `emergency-restricted-count-unchecked`: the 3-in-24-hours count is removed.

## 7. Build order

Each slice is built, tested and reviewed before the next.

| Slice | What | Needs |
|---|---|---|
| P1 | Migration 0028: `sec.displays_in_use()`, its register entries (sec register, grants snapshot, upgrade test) and its db wrapper `displaysInUse` (`packages/db/src/sec.ts`) | Items 13 to 16 |
| P2 | `nextLimitDropOf` and `parkedScreens`. The contracts: `screen_parked`, the status view's `parked` and `parkedFrom`, the session's `drop`. `readLicenceIssuesFor`; publish, push, the push plan and the status view. Staff's two warning lines | P1; items 1, 2, 4 to 6, 8, 10 and 17 |
| P3 | The emergency rule (section 3.12): the error code and audit reason, the route's rule, and, if item 26 is yes, try-out and locked | P2; items 25 and 26 |
| P4 | The portal (sections 3.9, 3.10 and 3.12) | P2, P3; item 9 |
| P5 | Documents: B26.6 and T23; RES-138 narrowed; RES-136's text as decided; the mutation records; the spec's S10 rows pointing here; the drafted decision and acceptance wording | P2 to P4; items 18 and 20 to 22 |

## 8. What this design does not change

- **The pairing claim and `sec.screens_in_use`.** The free replacement over the limit, and both refusal messages, stay.
- **The read-only gate (B26.1) and upload (B26.3).** The one row that changes is the emergency send, from `always` to `route` (section 3.12).
- **The player.** No player route reads a licence. The holding screen, for a locked organisation and for a parked screen, is the e-mail phase's (shared decision 4).
- **Audit actions.** No new audit action. `publication.create` failure rows carry the new reason `screen_parked`, and `emergency.trigger` denied rows carry `licence_restricted`. Any later audit action is named under `org.licence_*` (shared decision 11, DECIDED by Michael, 2026-12-18, "Approve all").
- **`AGENTS.md`.** `sec.displays_in_use` fits the existing rule for `sec.*` functions (section 1): it reads a table with no tenant policy, `pairing_session`, for the caller's own organisation only. So the reviewer's existing questions cover it.
- **`docs/decisions-2026-11.md` and `STATUS.md`.** Neither is edited without Michael's word (section 9, item 22).

## 9. What needs Michael's yes

By the repository's rules, the owner approves each of these:

- a migration;
- a grant to a database role;
- a `sec.*` function;
- a new audit value;
- a change to a residual or a control;
- an allow-list entry;
- a decision-register row.

**APPROVED by Michael, 2026-12-18.** Asked "Approve the open parked-screens items as recommended, so its build can start?", he answered: "Approve all". That covers items 1, 2, 4, 5, 6, 8, 9, 10 (the API works out the warning), 13 to 18 and 20 to 26, each as the Recommended column says: 24, no browser test; 26, the try-out and locked emergency limit is built in this slice too; 22, the decision row is drafted now and applied to `docs/decisions-2026-11.md` only on his later word. Items 3, 7, 11, 12 and 19 were already decided by the shared decisions the same day ("Approve all"). So every "Recommended" below is what is built. Anything the approval does not cover (a new allow-list entry, an `AGENTS.md` change, another residual or grant) stops the build and goes to Michael as a question.

Items 1 to 12 and 25 to 26 are product choices. Items 13 to 24 are the repository approvals that follow from them.

**A. What parked screens do.**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 1 | Which screens are parked | The screens in use added last, as many as the organisation is over, in the Screens list's order (section 3.1). Worked out each time, never stored. "Added" replaces PR 199's "connected" | The customer chooses: a stored choice, a migration on `display`, a route, two audit actions and a rule against rotation. Least recently seen: changes with the network and can be gamed. Connected first: a migration on `display` |
| 2 | Who may choose | Nobody. The customer acts by disconnecting or deleting screens (Editors and up), or by asking TINNOX for licences (Owners and Admins) | Owners and Admins choose, with the costs of item 1's other way |
| 3 | What a parked screen does | **DECIDED, shared decision 4:** keeps playing its old content. No player change. A new player for it is free (section 3.2) | — |
| 4 | Publish and push to a parked screen | Refused with `screen_parked`, whatever its push state, after the 404s and `licence_required` and before the content. Audited as a `publication.create` failure. A replay answers as before (section 3.3) | An up-to-date parked screen answers `unchanged`, with no audit row |
| 5 | How a screen is unparked | By itself, when licences grow or screens in use drop. Nothing is written or audited at that moment (section 3.4) | A staff command to unpark, which needs a stored state |
| 6 | Does a parked screen count as in use | Yes (section 3.5) | No: the organisation could then pair screens past its licences |
| 7 | Emergency messages on a parked screen | **DECIDED, shared decision 5:** highest severity only, at most 3 in 24 hours, each at most 60 minutes. Where it is checked is item 25 | — |
| 8 | Editing a parked screen and assigning content to it | Allowed. Nothing changes on the screen until a push, and a push is refused while the screen is parked | Refuse them, which adds a per-screen rule to the read-only gate |
| 9 | The portal | Notices with both numbers and instructions by role; a badge; parked screens unselectable in push; the emergency form's limit; the dashboard sentence; "(N parked)" on the Licence page; badges in the order Held, Parked, Copies (sections 3.9 and 3.12). The sentences become this build's rows of the one banner table (**DECIDED, shared decision 9**) | Only the notice |
| 10 | Warning in the portal before screens are parked | **DECIDED, shared decisions 3 and 8:** 14 days ahead, naming the screens. Still open is how it is worked out. Recommended: the API, over every licence row (`licence.screens.drop`, the status view's `parkedFrom`, section 3.10) | The portal works it out from the session's licence list. No session change, but wrong for an organisation with more than 50 licences, and it names no screens without the status field |
| 11 | Warning in staff's tool | **DECIDED, shared decision 3:** it warns, it does not refuse. Two lines, after every grant and end and in `licence-list` (section 3.10) | — |
| 12 | The holding screen for a parked screen | **DECIDED, shared decision 4:** 6(d) stands, built by the e-mail phase. Until then, no end date (section 3.11) | — |
| 25 | Where shared decision 5 is checked | When a message is sent (section 3.12): a new 409 `licence_restricted` and a new `emergency.trigger` denied reason `licence_restricted`. The send route's rule changes from `always` to `route`. The heartbeat is unchanged | At delivery: the heartbeat filters what a parked screen shows. That puts a licence read in a player route, on every heartbeat that carries a message |
| 26 | Build shared decision 5's try-out and locked part in this slice too | Yes. It is the same check in the same route, and this slice is built first. The e-mail-phase design then drops its own copy | Leave try-out and locked to the e-mail phase. This slice builds only the parked part, and the route changes twice |

**B. The database (needed before slice P1).**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 13 | Migration `0028_displays_in_use.sql`: one new function. No table, column, index or data change | Yes | No migration: rank by registrations alone. That leaves the rotation through free replacements open (section 3.6) |
| 14 | New function `sec.displays_in_use()`: `SETOF uuid`, `STABLE`, the caller's organisation only, `crossOrg: false` | Yes | Call `sec.screens_in_use(d)` once per display and compare counts: one call per screen per publish, for the same information |
| 15 | `EXECUTE` on it for `tinnox_app`, and no other grant | Yes | None |
| 16 | Its register entries: the `sec.*` register, the grants snapshot, `db/upgrade-tests.json` with a test, and a test that it agrees with `sec.screens_in_use` | Yes | Replace `sec.screens_in_use`'s body to count the new function's rows. One definition, but it changes the pairing claim's proven function |

**C. Audit, residuals, control and words (needed before slices P2 and P5).**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 17 | The rejection code `screen_parked`: a new value in the `reasons` of `publication.create` failure rows. No new action or field. Any later action is named under `org.licence_*` (**that clause DECIDED, shared decision 11**) | Yes | A new audit action for a refused publication to a parked screen |
| 18 | RES-138 narrowed, not retired, to what stays open: no end date until the hold ships, a live web page, and emergency messages within the limits (section 4, items 1 to 3; text in 10.2). Owner Michael. Review on 2027-03-12 (**the date DECIDED, shared decision 15**) | Yes | Retire RES-138 and register the three as new residuals |
| 19 | RES-136 for upload, publish, push and the parked decision | **DECIDED, shared decision 10:** accepted everywhere the licence is read without a lock (text in 10.3) | — |
| 20 | Control B26 gains B26.6: "a parked screen receives no new publication, shows only limited emergency messages, and is announced before it is parked". With tagged tests and the nine mutations of section 6. T23's text says so | Yes | None |
| 21 | `docs/licence-phase-1-build-spec.md`: the S10 rows of sections 2, 3.6, 9, 10 and 11 point here. `docs/acceptance-tests.md` gains ENT-06 (DEC-51 since 2026-12-20; text in 10.4) | Yes | None |
| 22 | A decision row: DEC-51, or the next free number when it is drafted (text in 10.1). Applied to `docs/decisions-2026-11.md` only on Michael's word, in the one pass in build order (**how it is applied: DECIDED, shared decision 12**). Applied 2026-12-20 as DEC-51 (10.1) | Draft now; apply on his word | A sentence in DEC-50 instead of a new row |
| 23 | Allow-list entries and `AGENTS.md` | None expected (section 8). If lint asks for one while building, I stop and ask | None |
| 24 | A browser (e2e) test for parked screens | No: the component and integration tests cover it | One browser test of the notice and a refused push |

## 10. Drafted wording

### 10.1 Decision row DEC-51, or the next free number (on Michael's word only)

**Applied on 2026-12-20 as DEC-51** in `docs/decisions-2026-11.md`, on Michael's word: asked "Approve Fable's three DEC-51 recommendations, so parked screens can push?", he answered "Approve all". The register carries the reviewed wording (a Fable 5.2 review of this draft, with its verifier's fixes), not the draft below, which stays as a record. The same pass amended DEC-50 and DEC-26 and brought the product spec, the backlog, the phase 1 build spec, ENT-06, the threat model, the control matrix and the release notes into line with it.

> **Parked screens (licences, slice S10).** While an active organisation has more screens in use than its licences give, the screens it added last, as many as it is over, are parked (`licence-parked-screens-design.md`). They keep playing their old content, and nothing new is published or pushed to them (`screen_parked`, audited as a refused publication). Emergency messages reach them only at the highest severity, at most 3 Emergency messages in 24 hours, each lasting at most 60 minutes, as in try-out and while locked (`licence_restricted`). Nobody chooses and nothing is stored: more licences, or disconnecting screens, unpark them. A parked screen still counts as in use. The portal names the screens to be parked 14 days ahead, and staff's tool warns when a change is written. The e-mail phase adds each parked screen's own warning e-mail and the holding screen 30 days after it (PR 199, decision 6(d)); until then a parked screen keeps its old content with no end date (RES-138). Michael, 2026-12-18, shared decisions 3, 4, 5, 8 and 10: "Approve all"; and on this design: ("…", Michael's answer). DEC-50's "until parked screens are built, an organisation over its limit still publishes to every connected screen" then no longer holds.

### 10.2 RES-138, narrowed

> A parked screen keeps showing its last publication as it plays (docs/licence-parked-screens-design.md section 4). Publish and push refuse it with `screen_parked` (B26.6). Three things stay open. (1) Until the e-mail phase ships the hold that Michael decided on 2026-12-18 (shared decision 4, PR 199's decision 6(d): a holding screen 30 days after a warning e-mail about that screen), and in production until the mail provider review finishes (shared decision 16), a parked screen keeps its content with no end date, so one paid licence can keep many parked screens showing content that does not change. (2) A web page item shows the page as it is now, so an organisation over its limit can still change what a parked screen shows through a page it controls, where TINNOX has switched web pages on for it. (3) Emergency messages reach parked screens within shared decision 5's limits (the highest severity, at most 3 in 24 hours, each at most 60 minutes); one sent before a screen was parked runs to its own end, at most 24 hours. Owner Michael; review on 2027-03-12.

### 10.3 RES-136, as decided

> …in the gate, the claim, the upload, publish and push, **the parked decision of publish and push, and the hold**, so a write that read "active", or a screen as live, just before a staff licence-end may commit just after it. The window is one request, and the runbook checks what changed around each licence end. Accepted everywhere the licence is read without a lock by Michael on 2026-12-18 (shared decision 10): "Approve all".

### 10.4 Acceptance test ENT-06 (applied, DEC-51)

> **ENT-06 Over the screen limit, the screens added last are parked, after a warning.**
>
> Given an active organisation with 25 screens in use, a base licence for 20, and a top-up for 5 that ends in 10 days:
>
> 1. The Screens page says that from the top-up's last day the 5 screens added last will be parked, and names them.
> 2. When the top-up has ended and an Editor pushes to all screens, the 20 screens added first get the publication. The 5 added last are rejected with `screen_parked`, keep playing what they had, and get one `publication.create` failure row each.
> 3. An Admin's Warning message to every screen is refused with `licence_restricted`. An Emergency message of 60 minutes is sent, and the parked screens show it.
> 4. When an Editor disconnects one live screen, the next parked screen can be pushed to.
> 5. When TINNOX grants 5 more licences, every screen can be pushed to.

## 11. As built (2026-12-20)

The build follows sections 3 to 7, approved as they are. Where it differs, it is in these ways; none needs a new migration, grant, residual, allow-list entry or `AGENTS.md` change.

- **Migration 0028, not 0027.** Wayfinding's step 2.1 (pull request 214) merged `0027_wayfinding_maps.sql` to main first, so this design's migration is `0028_displays_in_use.sql`, with `packages/db/test/migration-0028.integration.test.ts` and the no-op seeder `packages/db/test/levels/seed-0028.ts`. The later licence phases move up one (trials 0029, the e-mail phase 0030, copied players 0031, Stripe 0032). _Note, 2026-12-28: the later ones moved again. The e-mail phase took 0035, and the payment migration takes the next free number when it merges._

- **Two statements, not one (section 3.6).** Lint forbids SQL in the API that calls a `sec.*` function directly (`NO_RAW_SEC` in `eslint.config.js`): it must go through its wrapper in `packages/db/src/sec.ts`. So `readParking` (`apps/api/src/licence.ts`) asks `displaysInUse` which screens are in use, then orders them with a plain statement. Under READ COMMITTED the second statement can only drop a display deleted in between, which only moves screens up. The reader the e-mail phase should use is `readParking`, which returns the parked set, the next drop and each screen's `parkedFrom` (`Parking`); `parkingOf` is the same rule as a pure function. There is no `parkedScreens(tx, limit)`.
- **Every drop within the 14 days is announced (section 3.10).** `limitDropsOf` (`packages/domain/src/licence.ts`) finds every coming drop that parks more screens than any moment before it, and `nextLimitDropOf` is its first. `parkedFrom` names each screen from the first drop that parks it, so a screen a second drop parks is named 14 days before that drop, as shared decision 8 asks, not only before the first. The session's `drop` is still the first drop. Staff's tool prints one `WARNING: from <day> …` line for every coming drop, at any distance.
- **The ordering query runs only when needed.** `readParking` orders the screens in use only when one is parked or a drop is announced.
- **Only Emergency messages count against the 3 a day (section 3.12).** Every message the limit lets through is of the highest severity, so the count takes Emergency messages only: routine notices and warnings sent before screens were parked, or before an organisation locked, use up nothing. It still counts an Emergency message sent before its screen was parked, and a cleared one. The count's refusal says how many were sent and how long until one more may be sent, and sends a `Retry-After`. When more than 3 were sent before the restriction began (say 5, while nothing was parked), one more may be sent only when the count falls below 3, so the wait runs to the third oldest of the five leaving the 24 hours, not the oldest, and the refusal says "5 Emergency messages were sent …, more than the 3 a parked screen may show".
- **Wording.** The refusal of a message to a parked screen says "This message reaches a parked screen …" and offers to send it "only to screens that are not parked". The Licence page announces a coming drop with a count in place of names ("the 5 screens added last will be parked; the Screens page names them"), and the Screens page does the same when the statuses that name the screens could not be loaded. The Screens page names the five screens parked soonest, each group with its day, then "and 3 more"; one screen reads "the screen added last will be parked". While screens are parked already, the over-limit notice above calls those "the screens added last", so the coming notice says "2 more screens will be parked" or "one more screen". The two pages can give different counts when a second drop falls within the 14 days: the session announces only the first drop, so the Licence page counts the screens that drop parks, while the Screens page names every screen a drop within the 14 days parks, each with its own day. Both open with the first drop's day and limit, and each count is right for what it names. Staff's line for a parked screen now reads "…, more than the limit of 20: the 5 added last are parked."
- **The emergency panel stops at Review rather than narrowing its choices (section 5).** Section 5 says the send form "offers only the highest severity and up to 60 minutes" when a chosen screen is parked. The panel keeps every severity and length on offer instead: while the limit applies it shows a "Limited by the licence" banner over the form, with the same sentence as the API's, and Review stops a message outside the limit with the reason under the banner and moves the focus there. The limit depends on which screens are chosen, which can change after the severity was picked, so hiding choices would take away a chosen severity without saying why, and would be undone by unticking a screen. In the screen chooser, a parked screen's row says "Parked: Emergency messages of up to 60 minutes only", in place of "No player paired" for a screen being paired, which counts as in use before its player is listed. The API checks the same rule either way.
- **Parked, not Blocked, wherever the push plan shows.** A screen whose plan row is blocked only by `screen_parked` reads "Parked", in the warning tone, never "Blocked": its own "Parked" group in the push dialog, which tells nobody to fix content, since that would not unpark the screen; its own sentence on the dashboard, in the playlist editor's summary and on the screen page's push state; and no Blocked marker beside the Parked badge in the Screens list. The portal does not say that the content is fine either: `screen_parked` stands in the place of whatever the content check found (section 3.3), so it cannot know. A row that carries any other issue as well stays Blocked (`isParkedPlanRow`, `apps/portal/src/lib/screenStatusPush.ts`). The add-screen wizard gives a parked screen no "Open playlist", as the push dialog does.
- **The "Parked from" badge gives a short day.** "Parked from 3 Mar", not "Parked from 3 March 2027", so that it fits the Screens list's Status column; the notice above the list and the screen's own page give the full date. The screen page leaves the badge's screen-reader sentence out, since the same sentence is shown beside it, and its push state has a sentence of its own about the push ("Nothing new can be pushed to this screen while it is parked.").
- **Tests and mutations (section 6).** The tests that prove B26.6 carry `[B26.6]` in their titles (`tests/integration/licence-parked.test.ts`, `packages/db/test/sec.integration.test.ts`, `apps/api/src/publish-licence.test.ts`). Fourteen mutations prove them, not nine (`docs/security/mutations.json`): the six of section 6, plus `parked-tie-not-by-id`, `displays-in-use-skips-claims`, `emergency-read-only-unrestricted`, `emergency-window-shortened` and `emergency-count-takes-every-severity`, and `limit-drop-misses-a-top-up-end` and the two emergency ones as named. A test sends eight restricted messages at once and only one more of the three passes, which holds the count under the trigger lock.
- **Registers.** Control B26 gains part B26.6 (`docs/security/controls.json`, `docs/security/control-matrix.md`); threat T23 says so; RES-138 is narrowed to the three things of section 10.2 and RES-136 records Michael's acceptance everywhere (shared decision 10); acceptance test ENT-06 is in `docs/acceptance-tests.md`; the release notes are section 8.3 of `docs/security/operations-and-release-checklist.md`. `docs/decisions-2026-11.md` is not edited: the row of section 10.1 waits for Michael's word.
