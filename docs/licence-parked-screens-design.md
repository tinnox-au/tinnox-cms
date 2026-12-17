# Parked screens: design (licences, slice S10)

Date: 2026-12-17. Branch: `claude/licence-parked-screens-503fe4`, from `origin/main` at `24e2171` (licence phase 1 merged, pull request 206). Status: **PROPOSED**. Nothing is built. Section 9 lists everything that needs Michael's yes, each with a recommendation.

**How to read this.** Section 0 is the whole design in plain words. Sections 1 and 2 give the problem and the facts in the code that the design rests on. Section 3 is the design. Sections 4 to 8 are for the engineers and the reviewer. Section 9 is the list of approvals. Section 10 has the wording drafted for the registers.

**Evidence.** A path such as `apps/api/src/routes/push.ts:123` is a file and line at commit `24e2171`. "Unverified pending runtime" marks something read in the code and not yet run.

## 0. Summary

1. **An organisation can have more screens connected than it has licences.** This happens when a licence ends or is replaced by a smaller one while screens are connected. Phase 1 stops it from pairing another screen. It can still publish and push to every connected screen (RES-138).
2. **Parked screens close that gap.** While an active organisation has more screens in use than licences, the screens it added last are **parked**, as many as it is over. Example: 25 screens in use and 20 licences means the 5 screens added last are parked.
3. **A parked screen keeps playing what it has.** Parking never blanks a screen. Nothing about the player changes. Emergency messages still reach it.
4. **Nothing new can be published or pushed to a parked screen.** Publish and push answer that screen with the rejection `screen_parked`. The attempt is audited the same way as every other rejected publication.
5. **Nobody chooses which screens are parked, and nothing is stored.** The rule is worked out each time: the screens in use, in the Screens list's order (the order they were added), with the first 20 live and the rest parked.
6. **A screen is unparked by itself.** That happens when TINNOX adds licences, or when the organisation disconnects or deletes screens it no longer uses. Nothing is written when it happens.
7. **A parked screen still counts as in use.** The pairing claim does not change.
8. **The portal says which screens are parked and why.** That is a badge on each parked screen, the over-limit notice with both numbers, and parked screens shown as not pushable.
9. **One new database function and one migration.** `sec.displays_in_use()` returns which of the organisation's own screens use a licence. No table changes and no new table grant.

## 1. The problem

- **The pairing claim counts, and publishing does not.** The claim refuses a screen that uses no licence yet once the licences are used (`apps/api/src/routes/displays.ts:537-653`, `screenLimitOfClaim` in `apps/api/src/licence.ts:185-217`). Publish and push read only the organisation's *state*. An active organisation publishes to every screen whatever its count (`licenceIssuesOf`, `apps/api/src/publishing.ts:1153-1171`; its comment names RES-138).
- **The register records the gap.** RES-138 says that until parked screens are built, an active organisation over its limit can still publish and push to every connected screen. Michael owns it, and it is due for review on 2027-03-12 (`docs/security/controls.json`, control B26.3, threat T23).
- **How an organisation gets over its limit.** A staff `licence-end`, a licence that reaches its last day, or a licence replaced by a smaller one, while more screens are connected than the new limit. Also a claim made before such a change and collected after it, which B26 already accepts (`sec.pairing_complete` checks no licence).
- **Why it matters.** Screens are what a customer pays for (DEC-50: "we charge per screen"). An organisation that renews for 20 screens while 25 are connected would otherwise keep using 25.

## 2. Facts the design rests on

1. **Only a publication changes what a screen plays.** The player fetches the manifest of `display_delivery.desired_publication_id` (`apps/api/src/routes/player.ts:507-548`). Only `createPublication` writes that column (`apps/api/src/publishing.ts:1112-1119`). Only two routes call it: publish (`apps/api/src/routes/playlists.ts:825`) and push (`apps/api/src/routes/push.ts:167`). The portal pushes. Publish is kept for scripts and tests (`apps/api/src/auth/permissions.ts:249`).
2. **A publication never changes.** Editing or assigning content changes nothing on a screen until a push (decision P2-05). The screen's rotation, working hours and content rectangle are part of the publication (`DISPLAY_PLAN_COLUMNS`, `apps/api/src/publishing.ts:98-102`).
3. **What still changes on a screen without a publication.**
   - Emergency messages, through the heartbeat (`apps/api/src/routes/player.ts:793-806`). They are text only, up to 60 and 280 characters, and last at most 24 hours (`packages/contracts/src/emergency.ts`).
   - A web page item, which shows the page as it is now.
   - The built-in apps (clock, date, countdown, ticker, QR code, text) carry their settings in the publication and fetch nothing (`packages/contracts/src/app.ts:8`).
4. **"In use" has one definition.** A screen with a live player registration, or with a claim that no player has collected yet (`sec.screens_in_use`, `db/migrations/0026_licence_grant.sql:155-183`). It is a `sec.*` function because `tinnox_app` cannot read `pairing_session`. It returns a count, not which screens.
5. **A replacement player gives up the old registration when it is claimed, not when it is collected.** `sec.pairing_claim` revokes the screen's live registration with reason `replaced` in the claim's own transaction (`db/migrations/0017_display_delete.sql:163-167`). Until the new player collects its credential, the screen is in use only through its claim, and `tinnox_app` cannot see that claim. A new player for a screen that already uses a licence is free, over the limit too (DEC-50, "Yes, allow it").
6. **The Screens list is in the order the screens were added.** That is `ORDER BY d.created_at, d.id` (`apps/api/src/routes/displays.ts:249`). `tinnox_app` may insert a display but holds no `UPDATE` on `display.created_at`; its `UPDATE` covers 17 other columns (`packages/db/test/catalogue/grants.json`, read 2026-12-17). So once a screen is added, its place in that order never changes.
7. **Under a fixed limit, the screens in use cannot grow past it.**
   - A claim of a screen that uses no licence passes only when one more still fits (`withCountedLimit` under the `screen_licence` lock).
   - A replacement claim and a collection change *how* a screen is in use, not *whether* it is.
   - Only `sec.pairing_complete` inserts a player registration (`db/migrations/0013_roles_and_members.sql:545`), and it turns a counted claim into a registration.
   - So only a licence change or a licence's last day can put an organisation over its limit. While the limit holds still, a screen can leave the parked set but never enter it. Section 3.8 relies on this.

## 3. The design

### 3.1 Which screens are parked

**The rule.**

- It applies while the organisation is active (`licenceStateOf`, by the API's clock) and has more screens in use (`I`) than its licences give (`L`).
- The parked screens are the screens in use after the first `L`, in the Screens list's order: when the screen was added, then its id.
- So the `I − L` screens added last are parked.
- In try-out or locked, nothing is "parked": the whole organisation is read-only and every publication is refused with `licence_required` (B26.3), as today.

**Nothing is stored.** The parked set is worked out from the licences, the screens in use and the clock each time it is needed, the same way the licence state is (spec 4.2). A stored flag would be wrong as soon as a licence reached its last day, because time passing writes nothing.

**Why this order, and the options weighed.**

| Option | For | Against |
|---|---|---|
| **The screens added last are parked** (recommended) | Easy to explain: the last screens in the Screens list. Its order never changes once a screen is added (fact 6). A new player for a screen does not move it. No new route, nothing stored, no new audit action | The customer cannot keep one particular late screen live without first disconnecting or deleting enough earlier ones |
| The customer chooses (Owners and Admins mark screens to park) | Keeps the screens the customer cares about live | It needs a stored choice (a migration that alters `display`), a new route with its permission row, two new audit actions, and portal controls. A choice that can change lets an organisation **rotate**: park half the screens, push to the other half, swap, and push again, so 20 licences update 40 screens. Closing that needs a rule such as "a parked choice holds for 30 days", which is more to explain and test. A default order is still needed until someone chooses |
| The screens seen least recently are parked | Offline screens would be parked first | The set changes with the network, with nobody acting. Unplugging a screen frees a live slot for another one, so it can be gamed. The portal could not say which screens will take a push |
| The screens connected last (by pairing time) are parked | Closer to "newest" in plain words | A replacement player gets a new registration (fact 5), so the time would need a stored "connected since" column (a migration that alters `display`) |

**Who may choose:** nobody, which follows from the rule. The customer still has two ways to act, and both already exist:

- **Disconnect or delete screens it no longer uses.** This is `screen.pair` or `screen.setup`, which Editors, Admins and Owners hold. Both are `always` rows of the read-only rule (`apps/api/src/auth/permissions.ts:159`, `:166`).
- **Ask TINNOX for more licences.**

A customer choice can be added later on top of this rule, if customers ask for it: chosen screens first, then the same order. It would come with its own design and a rule against rotation.

### 3.2 What a parked screen does

- **It keeps playing its last publication**, with its own schedule, layout, working hours and rotation. Parking never blanks a screen. DEC-26's "a lapse locks publishing, never playback" holds.
  - One edge case: a screen that was parked before it ever received a publication keeps showing what the player shows when it has none, as it did before it was parked.
- **Nothing about the player changes.** No player route reads a licence (spec 9), and the player protocol is unchanged. Heartbeats, status, play reports, media links for its current publication, offline alerts and software updates all work as before.
- **Emergency messages still reach it.** Safety comes first, and DEC-50 lets even a read-only organisation send and clear them.
- **A new player for it is free** (DEC-50). The screen stays parked, and the new player gets the screen's current publication.
- **It can still be edited, have content assigned, and be disconnected or deleted.** Edits and assignments change nothing on the screen until a push (fact 2), and a push is refused while it is parked.

### 3.3 Publish and push

- **A new rejection code, `screen_parked`**, in `PUBLISH_REJECTION_CODES` (`packages/contracts/src/playlist.ts:334-369`). It is no fault of the content. It is the one issue for that screen, at the path `playlist`, `schedule` or `layout`, as `licence_required` is.
- **The order of checks, inside the publication's own change:**
  1. the Idempotency-Key replay, so a repeat of a publication already made answers as before;
  2. the screen and its content, found under row-level security (404 first);
  3. a screen with nothing assigned is skipped, by push only, as today;
  4. `licence_required` when the organisation is not active;
  5. `screen_parked` when this screen is parked;
  6. only then the content's own checks.
- **A parked screen is refused whatever its push state.** That includes a screen that is already up to date. One rule is simpler to explain and to test: a parked screen receives nothing.
- **It is audited as today's rejections are.** A `publication.create` row with result `failure`, `reasons: ['screen_parked']` and `via` (`auditRejectedPublication`, `apps/api/src/publishing.ts:1194-1217`). That satisfies D3: a publishing attempt is audited whatever its result. There is no new audit action and no new detail field. The new value appears in `reasons`.
- **What each route answers.**
  - Push: per screen, `outcome: 'rejected'` with the issue (`apps/api/src/routes/push.ts:132-154`). The other screens of the same push go on.
  - Publish: `422 publication_rejected` with the one issue, and nothing is assigned.
- **The message is the same for every role**, because the person pushing may be an Editor. For example: "This screen is parked: 25 screens are connected and this organisation has 20 screen licences, so the 5 added last are parked. It keeps playing what it has. New content reaches it once screens are disconnected or TINNOX adds licences." The singular forms are used for 1 licence and 1 parked screen.
- **The push plan** (`GET /api/push`, which the dashboard's pending count also reads, `apps/api/src/routes/overview.ts:68`):
  - A parked screen with content assigned shows as `blocked`, with the one issue `screen_parked`, so it is not pending.
  - A parked screen with nothing assigned stays `nothing_assigned`.
  - There is no new push state.

### 3.4 Unparking

- **Automatic and computed.** The next read after any of these finds fewer parked screens, or none:
  - TINNOX grants a licence;
  - the organisation disconnects a player, deletes a screen, or a player resets itself;
  - a claim lapses uncollected.
- **Nothing is written and nothing is audited when a screen is unparked.** The change that causes it already has its own audit row (`org.licence_grant`, `player.revoke`, `display.delete`), or it is a claim lapsing, which is time.
- **An unparked screen still plays its old publication until someone pushes.** If its content changed meanwhile, the push plan shows it as pending (`changes` or `never_pushed`), and the dashboard counts it.
- **Parking by time works the same way in reverse.** When a licence reaches its last day, the next read parks the screens over the new limit. Nothing is written, as phase 1 writes nothing when an organisation locks (spec 4.2).

### 3.5 A parked screen counts as in use

Yes. It holds a player and plays content, which is what the licence is for. The count in the session (`screens.inUse`), the "25 of 20 in use" line, and the pairing claim all stay as they are. If parked screens did not count, the organisation would be back under its limit and could pair more screens. Those new screens would be the newest, so they would be parked at once, and the count would no longer say what is connected.

### 3.6 The new function, and where the rule lives

- **`sec.displays_in_use()`** returns `SETOF uuid`: the ids of the caller's organisation's displays that use a licence now, by the same definition and the same one-minute grace on an expired claim as `sec.screens_in_use` (fact 4).
  - It refuses to run without an organisation context.
  - It takes nothing from its caller and reads `player_registration` and `pairing_session` only, as `sec.screens_in_use` does.
  - It is `STABLE` and takes no lock.
  - Owned by `tinnox_definer`; `EXECUTE` for `tinnox_app`. Not a read across organisations (`crossOrg: false` in the register).
- **Why a new function is needed.** The parked set needs to know *which* screens are in use, and a claim no player has collected yet is a `pairing_session` row that `tinnox_app` cannot read.
- **Why the claims cannot be left out.** A rank built from registrations alone opens a rotation through free replacements. Start a new player for a live screen: its registration is revoked at the claim (fact 5), so a parked screen moves up into its slot for as long as the claim waits, up to minutes. Push to it, let the new player collect, and repeat with the next live screen.
- **The rule stays in the API**, in one statement in `apps/api/src/licence.ts`. It reads the organisation's own displays under row-level security, keeps those the function returns, sorts them in the list's order and skips the first `L`:

  ```sql
  SELECT d.id, count(*) OVER () AS in_use
  FROM display d
  WHERE d.org_id = app_org_id() AND d.deleted_at IS NULL
    AND d.id IN (SELECT sec.displays_in_use())
  ORDER BY d.created_at, d.id
  OFFSET $1   -- the limit L
  ```

  So the order is TypeScript-reviewed SQL with its own tests and mutations, and the function only answers "which of my screens use a licence".
- **`sec.screens_in_use` is not changed.** A merged migration is never edited, and the pairing claim's proof (B26.2 and its mutations) stays as it is. Instead, a test pins that the two functions agree in every state the integration tests build: `sec.screens_in_use(NULL)` equals the number of rows `sec.displays_in_use()` returns, and leaving out one display lowers the count only when that display is among them.
- **Cost.** One function call per publish, per screen of a push, per push plan, and per status read (the Screens list reads statuses every 10 s while the tab is visible). Each costs about the same as the count `GET /api/session` already makes. `pairing_session` has no index on `org_id`, so both functions scan it. The table is purged by age (`sec.pairing_purge`, `db/migrations/0002_security_functions.sql:345`). This is unverified pending runtime. If it measures slow, a partial index is a later item with its own approval.

### 3.7 What reads the parked set

| Reader | What it does with it |
|---|---|
| Publish (`apps/api/src/routes/playlists.ts:783`) and push (`apps/api/src/routes/push.ts:123`) | `readLicenceIssues` becomes `readLicenceIssuesFor(tx, ctx, displayId, path)`. It reads the licences once, answers `licence_required` when not active and `screen_parked` when this screen is parked, and otherwise answers nothing |
| The push plan (`loadPushPlan`, `apps/api/src/publishing.ts:1023`) | A parked screen with content becomes `blocked` with the one issue. The pending count and the dashboard follow |
| The status view (`loadStatusViews`, `apps/api/src/display-state.ts:110`; `GET /api/displays/status` and `GET /api/displays/:id/status`) | A new field, `parked: boolean`, so the Screens list's 10-second refresh shows the badge, and it updates when another screen is disconnected |
| `GET /api/session` | Unchanged. The number parked is `inUse − limit` while active and over. The portal works it out |

### 3.8 Races and locks

- **No new lock.** Publish and push do not take the `screen_licence` lock. Serialising every publication of an organisation behind its claims would slow push and add nothing (fact 7).
  - A claim cannot make another screen parked.
  - A revocation, a delete or a reset can only unpark one. A publish that read the set before that committed refuses a screen that is just about to become live, which is the safe direction.
- **What the parked decision can miss is RES-136's case.** It reads the licences without a lock, like the gate, the claim, upload, publish and push. A push that read "20 licences" just before a staff `licence-end` committed may commit just after it, to a screen the end parks. Section 9, item 15, extends RES-136's text to name the parked decision. It is not a new residual. The runbook step after a `licence-end` already looks for such writes (operations checklist section 7.2).

### 3.9 The portal

**Data.** The badge comes from the status view's `parked`. The notice's numbers come from the session (`licence.screens`). After a `screen_parked` rejection, the portal refreshes the session once, as it does for `licence_required` (`apps/portal/src/api/client.ts:95-116`).

**The Screens page.** `OverScreenLimitNotice` (`apps/portal/src/features/displays/list/ScreenLicencesLine.tsx`) already shows when an active organisation is over its limit. Its words (`OVER_LIMIT_TEXT`, `apps/portal/src/lib/licence.ts:125`) become:

- **Everyone:** "25 screens are connected and this organisation has 20 screen licences. The 5 screens added last are parked: they keep playing what they have, and nothing new can be pushed to them. No other screen can be paired."
- **Holders of `screen.pair`** (Editors, Admins, Owners) also read: "Disconnect screens that are no longer used to unpark the others."
- **Owners and Admins** also read: "Or ask TINNOX for more licences."
- **A Viewer** reads no instruction.

These are Guided entries of `guidance.ts`, as the licence banner's words are.

**Each parked screen:**

- In the list: a "Parked" badge, with a short description: "Keeps playing what it has. Nothing new can be pushed to it while more screens are connected than licensed."
- On its own page: the same sentence as a notice.

**Push.** A parked screen is listed as parked, with that sentence, and cannot be selected. "Push all" leaves it out, because it is not pending. `pushDialog` treats `screen_parked` as it treats `licence_required`: no "open the content to fix it" link (`apps/portal/src/lib/pushDialog.ts:557-569`).

**The dashboard.** Parked screens are not counted among the screens whose content is blocked. A sentence of their own says "5 screens are parked".

**The Licence page.** The "in use" line adds "(5 parked)" while over the limit.

### 3.10 The staff tool

The `WARNING:` line that `licence-grant`, `licence-end` and `licence-list` print when an active organisation is over its limit adds "(the N screens added last are parked)". The tool works N out from the counts it already reads, so it needs no new grant. It does not name the screens.

## 4. What it does not protect against

1. **A web page item stays live on a parked screen.**
   - A parked screen shows its last publication as it plays, which is not frozen pixels. A web page item shows the page as it is now, so an organisation over its limit can still change what a parked screen shows through a page it controls.
   - Only organisations whose web pages TINNOX has switched on are affected (`org-feature`, CMS-18). The built-in apps fetch nothing.
   - This is the narrowed RES-138 (section 10.2).
2. **Emergency messages reach parked screens, by design.** They are text only, up to 280 characters and 24 hours, and Admins and Owners send them. That is not a way to run content, and DEC-50 lets every organisation send them. The limit the other design proposes (highest severity only, a few a day) comes with the holding screen. This is part of the narrowed RES-138.
3. **A licence change racing a push.** This is RES-136, extended (section 3.8).
4. **A replacement player that lapses while the organisation is over its limit loses the screen's licence.** The old registration was revoked at the claim (fact 5). A later claim of that screen is a new screen use, and it is refused while over the limit. That is phase 1's behaviour, unchanged, and the claim's refusal already says why. It is noted here because parking makes the over-limit state last longer.
5. **An offline screen and a copied player** (spec 3.6, RES-137). They are unchanged.

## 5. Contracts and compatibility

- `PUBLISH_REJECTION_CODES` gains `screen_parked`. `PushIssueSchema`'s comment names it beside `licence_required`.
- `DeliveryStatusViewSchema` (`packages/contracts/src/status.ts:36`) gains `parked: boolean`.
- **Strict schemas.** These schemas are strict, so a portal tab opened before the release fails to read the new status view. The release notes repeat phase 1's line: reload open portal tabs after the release.
- **No player-facing change.** The manifest, heartbeat and pairing are untouched.
- **Rolling back the API** to before this slice lifts parking: RES-138 is open again. Rolling back the migration is not needed, because an API that does not call the function is unaffected by it.

## 6. Tests and proof

Integration tests run on a private database of this branch's own (`tinnox_parked_test`), never the shared `tinnox_test`.

**`packages/db/test/migration-0027.integration.test.ts` (the migration):**

- The function returns live players and uncollected claims, including a claim within its minute after expiry.
- It does not return revoked players, completed or expired claims outside that minute, or another organisation's screens.
- It refuses to run without an organisation context.
- It agrees with `sec.screens_in_use` in every state.
- Its grant, owner, `search_path` and register entry are checked.
- The upgrade test runs from 0026 with every seed level.

**`tests/integration/licence-parked.test.ts` (the behaviour), with an organisation made over its limit by a staff `licence-end`, by a licence's last day under `advanceClock`, and by a smaller replacement licence:**

- The screens added last are parked, in `created_at, id` order. A tie on `created_at` is broken by id.
- Publish and push to a parked screen are refused with `screen_parked` and a `publication.create` failure row. Push to a live screen of the same organisation in the same request publishes.
- A parked screen that is up to date is refused too.
- A replay under the same Idempotency-Key answers as before.
- Try-out and locked organisations still answer `licence_required`, not `screen_parked`.
- **The rotation test:** a replacement claim on a live screen leaves the parked set unchanged while the claim waits, and after it is collected.
- Disconnecting a live screen unparks the next one, and a later re-claim of the disconnected screen is refused.
- A staff grant unparks every screen, and the push plan then shows them pending.
- The push plan and the status view agree with the publish answer.
- The manifest, heartbeat and emergency messages of a parked screen are unchanged.

**Elsewhere:**

- `tests/integration/cross-org.test.ts` already runs every route. Another organisation's screen answers 404 before any parked decision.
- **Unit tests:** the message and its singular forms; `licenceIssuesFor`; the push plan's mapping.
- **Portal component tests:** the notice by role, the badge, the push dialog with a parked screen, and the dashboard sentence.
- **No new browser test.** The component tests and the integration tests cover it. Michael may ask for one (section 9, item 20).

**Mutations** (`docs/security/mutations.json`), each proved by the tagged tests:

- `publish-parked-unchecked` and `push-parked-unchecked`: the check removed;
- `parked-set-ignores-claims`: registrations alone;
- `parked-order-not-the-list`: ordered by id or by registration time;
- `parked-offset-off-by-one`;
- `push-plan-shows-parked-pending`.

## 7. Build order

Each slice is built, tested and reviewed before the next.

| Slice | What | Needs |
|---|---|---|
| P1 | Migration 0027, `sec.displays_in_use()`, its register entries (sec register, grants snapshot, upgrade test), its db wrapper `displaysInUse` in `packages/db/src/sec.ts` | Items 10 to 13 |
| P2 | Contracts: `screen_parked`, the status view's `parked`; the parked-set statement and `readLicenceIssuesFor` in `apps/api/src/licence.ts` and `apps/api/src/publishing.ts`; publish, push, push plan, status view; the staff tool's WARNING line | P1; items 1 to 8 and 14 |
| P3 | The portal (section 3.9) | P2; item 9 |
| P4 | Documents: B26.6 and T23, RES-138 narrowed and RES-136 extended, the mutation records, the spec's S10 row pointing here, the drafted decision and acceptance wording | P2, P3; items 15 to 18 |

The migration's number is assigned at merge. The Stripe and e-mail phase sessions may add migrations of their own, and whichever merges second renumbers its file (`npm run check:migrations` refuses a duplicate).

## 8. What this design does not change

- **The pairing claim and `sec.screens_in_use`.** The free replacement over the limit and both refusal messages stay.
- **The read-only gate (B26.1), upload (B26.3) and the session summary's shape.**
- **No player route reads a licence.** The holding screen after a lapse is still the e-mail phase's.
- **No new audit action.** `publication.create` failure rows carry the new reason.
- **`AGENTS.md`.** `sec.displays_in_use` fits the existing rule for `sec.*` functions (section 1: it reads a table with no tenant policy, `pairing_session`, for the caller's own organisation only), so the reviewer's existing questions cover it.
- **`docs/decisions-2026-11.md` and `STATUS.md`.** Neither is edited without Michael's word (section 9, item 18).

## 9. What needs Michael's yes

The repository's rule: a migration, a grant to a database role, a `sec.*` function, a new audit value, a residual or control change, an allow-list entry and a decision-register row are the owner's to approve. Items 1 to 9 are the product choices the brief asked for. Items 10 to 20 are the repository approvals that follow from them. Each has a recommendation.

**A. What parked screens do.**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 1 | Which screens are parked | The screens in use added last, as many as the organisation is over, in the Screens list's order (section 3.1). Worked out each time, never stored | The customer chooses: a stored choice, a migration on `display`, a route, two audit actions and a rule against rotation. Or least recently seen, which changes with the network and can be gamed |
| 2 | Who may choose | Nobody. The customer acts by disconnecting or deleting screens (Editors and up), or by asking TINNOX for licences (Owners and Admins) | Owners and Admins choose, with the costs of item 1's other way |
| 3 | What a parked screen does | Keeps playing its last publication. Never blank. No player change. A new player for it is free (section 3.2) | None that keeps DEC-26's "never playback" |
| 4 | Publish and push to a parked screen | Refused with `screen_parked`, whatever its push state, after the 404s and `licence_required` and before the content; audited as a `publication.create` failure; a replay answers as before (section 3.3) | An up-to-date parked screen answers `unchanged` with no audit row |
| 5 | How a screen is unparked | By itself, when licences grow or screens in use drop. Nothing written or audited at that moment (section 3.4) | A staff command to unpark, which needs a stored state |
| 6 | Does a parked screen count as in use | Yes (section 3.5) | No, which would let the organisation pair screens past its licences |
| 7 | Emergency messages | Reach parked screens (section 3.2) | Hold them back, which puts safety behind licensing |
| 8 | Editing a parked screen and assigning content to it | Allowed. Nothing changes on the screen until a push, which is refused while parked | Refuse them, which adds a per-screen rule to the read-only gate |
| 9 | The portal | The notice with both numbers and role-dependent instructions, a badge, parked screens unselectable in push, the dashboard sentence, "(N parked)" on the Licence page (section 3.9) | Only the notice |

**B. The database (needed before slice P1).**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 10 | Migration `0027_displays_in_use.sql` (number at merge): one new function, no table, column or index change, no data change | Yes | No migration: rank by registrations alone, which leaves the rotation through free replacements open (section 3.6) |
| 11 | New function `sec.displays_in_use()`, `SETOF uuid`, `STABLE`, the caller's organisation only, `crossOrg: false` | Yes | Call `sec.screens_in_use(d)` once per display and compare counts: one call per screen per publish, and the same information |
| 12 | `EXECUTE` on it for `tinnox_app`. No other grant | Yes | None |
| 13 | Its register entries: the `sec.*` register, the grants snapshot, `db/upgrade-tests.json` with a test, and a test that it agrees with `sec.screens_in_use` | Yes | Replace `sec.screens_in_use`'s body to count the new function's rows. That is one definition, but it changes the pairing claim's proven function |

**C. Audit, residuals, control and words (needed before slices P2 and P4).**

| # | Item | Recommended |
|---|---|---|
| 14 | The rejection code `screen_parked`: a new value in the `reasons` of `publication.create` failure rows. No new action or field | Yes |
| 15 | RES-138 narrowed, not retired, to what stays open (section 4, items 1 and 2; text in 10.2). RES-136's text names the parked decision (10.3). Owner Michael, review on 2027-03-12 with the rest | Yes |
| 16 | Control B26 gains B26.6 "a parked screen receives no new publication", with tagged tests and the six mutations of section 6. T23's text says so | Yes |
| 17 | `docs/licence-phase-1-build-spec.md`: the S10 rows of sections 2, 3.6, 9, 10 and 11 point here. `docs/acceptance-tests.md` gains ENT-06 (PROPOSED; text in 10.4) | Yes |
| 18 | The decision register: one sentence in DEC-50 replaces "Parked screens are deferred…" (text in 10.1). Applied to `docs/decisions-2026-11.md` only when Michael says so | Draft now; apply on his word |
| 19 | Allow-list entries and `AGENTS.md` | None expected (section 8). If lint asks for one while building, I stop and ask |
| 20 | A browser (e2e) test for parked screens | No: component and integration tests cover it |

## 10. Drafted wording

### 10.1 The sentence for DEC-50 (on Michael's word only)

Replacing "until parked screens are built, an organisation over its limit still publishes to every connected screen (RES-138). Parked screens are deferred to a later phase with their own design and approvals ("Ok defer it")" with:

> **Parked screens** (`licence-parked-screens-design.md`): while an active organisation has more screens in use than its licences give, the screens it added last, as many as it is over, are parked. They keep playing what they have, emergency messages still reach them, and nothing new is published or pushed to them (`screen_parked`, audited as a refused publication). Nobody chooses and nothing is stored: more licences, or disconnecting screens, unpark them. A parked screen still counts as in use. ("…", Michael's answer.)

### 10.2 RES-138, narrowed

> A parked screen keeps showing its last publication as it plays (docs/licence-parked-screens-design.md section 4). A web page item shows the page as it is now, so an organisation over its screen limit can still change what a parked screen shows through a page it controls, where TINNOX has switched web pages on for it. Emergency messages (text only, at most 24 hours, which every organisation may send, DEC-50) also reach parked screens, by design. Publish and push refuse a parked screen with `screen_parked` (B26.6).

### 10.3 RES-136, one added clause

> …in the gate, the claim, the upload, publish and push, **and in the parked decision of publish and push**, so a write that read "active", or a screen as live, just before a staff licence-end may commit just after it…

### 10.4 Acceptance test ENT-06 (PROPOSED)

> **ENT-06 Over the screen limit, the screens added last are parked.** Given an active organisation with 25 screens in use and licences for 20, when an Editor pushes to all screens, then the 20 screens added first get the publication and the 5 added last are rejected with `screen_parked` and keep playing what they had, with one `publication.create` failure row each. When an Editor disconnects one live screen, the next parked screen can be pushed to. When TINNOX grants 5 more licences, every screen can be pushed to.
