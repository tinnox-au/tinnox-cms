# Staff-approved licences, phase 1: build spec

Date: 2026-12-16. Branch: `claude/licence-key-pathway-ee917f`. Board: CMS-20, and the work of card CMS-105 as this pathway shapes it. Status: **the choices of section 10 are APPROVED by Michael, 2026-12-16 ("Yes to all")**; the rest of this note is the design that follows from them. Michael asked for the build to start on this branch ("Let's start the first phase in this branch").

**How to read this.** Section 0 is the whole thing in plain words. Sections 1 to 3 say what was decided and why. Sections 4 to 9 are for the engineers and the reviewer. Section 10 lists what Michael must approve. Section 11 is the build order.

**How to read the evidence.** A path such as `apps/api/src/routes/displays.ts:506` is a file and line at commit `71e4c2d`. A web address is a vendor's or a standards body's own page, read on 16 December 2026. "Unverified pending runtime" marks something read in the code and not yet run.

**How to read "Michael".** His words are in quotation marks and were said in this branch's session on 16 December 2026. They are answers in a discussion. They are not yet rows of `docs/decisions-2026-11.md`: section 10, item 14, is the row to write.

## 0. Summary

1. **A licence is a record that TINNOX staff write.** It belongs to one customer organisation. It says: plan, number of screens, start date, end date. Nobody types a key. _Note, 2026-12-28: since the payment phase, built and not released, a paid Stripe invoice can also write one, on the terms of an offer that TINNOX staff wrote (DEC-50, `licence-stripe-design.md`)._
2. **Every licence has a licence number**, for example `TNX-7K3M-9QWZ`. It is a reference for support and invoices. It is not a secret: knowing it gives nothing.
3. **Pairing a screen uses one licence.** The app shows "37 of 120 in use" and refuses the 121st.
4. **An organisation is in one of three states**, worked out from its licences and the clock, never stored:
   - **Try-out:** it has never had a licence. It is read-only and never ends.
   - **Active:** at least one licence counts today.
   - **Locked:** it had a licence and none counts today. It is read-only.
5. **Read-only means "look and remove".** Nothing can be added, changed, uploaded, paired or published. Looking still works, and so does removing: disconnect a screen, remove a person, delete content, clear an emergency message.
6. **Screens keep playing in every state.** Phase 1 never changes what a screen shows. The holding screen comes with the e-mail phase, because no screen may change before a warning e-mail has been sent.
7. **Staff manage licences with three commands** in the existing provisioning tool: grant, end, list. Creating an organisation writes its first licence, or none for a try-out.
8. **No payment provider, no e-mail service and no outside service** in this phase.

## 1. The pathway, and Michael's answers

The customer asks. TINNOX staff approve and create the organisation and its first Owner. The Owner signs in and sees a read-only try-out. When the licence is granted (by staff in this phase, by a confirmed payment in a later one) the organisation becomes active. More screens are by request. There is no public sign-up.

| Topic | Michael's words, 16 December 2026 |
|---|---|
| Key per screen | "we charge per screen, but not sure if per screen key will be too many keys... not practical for big customers having >100 screens" |
| Who types a key | "make it easier for customers" |
| Staff create the organisation and first Owner with one command | "this is good" |
| Try-out | "we need to incorporate another scenario, where the customer want the access but no media upload pairing and core CMS function, e.g., for them to try out the dashboard/workflow w/o subscription" |
| Try-out needs approval | "Yes, approved first" |
| Try-out detail | "We make it read only for now. Later on we can have a 7d 30d trial function"; "Try out will not end" (trials are built since: `licence-trials-design.md`, DEC-52) |
| Price | "will not be the same" (agreed customer by customer; a later phase) |
| Payment | "we allow both bank transfer and stripe, we open system on money arrival normally, but can make exception from staff control" |
| More screens | "they can request it, this needs to be approved and reviewed for now, we dont need to automate this at this moment (can expand to automated later on)" |
| The goal for licensing | "Make it easy to manage, activate, and very secure" |

The lapse rule he decided in the other session the same day (option b: a neutral holding screen a fixed time after the lock, after e-mailed warnings) is not built in this phase. See section 9.

## 2. What phase 1 is, and is not

**In:** the licence table; the pure state function; the staff commands; the screen limit at the pairing claim; the read-only rule for try-out and locked organisations; refusals with audit rows for pairing, upload and publishing; a licence summary in the session; a banner, the "in use" count and a read-only Licence page in the portal; licences for the development seed and the test fixtures.

**Out, with the phase that brings each:**

| Left out | Comes with | Why not now |
|---|---|---|
| The holding screen and the notice record | The e-mail phase | "No notice, no hold": it cannot fire, and cannot be tested, before a warning e-mail can be sent |
| Payment, Stripe, agreed prices | The Stripe phase | Michael: licences first |
| A typed activation code | Only if section 3 finds a case for it | See section 3 |
| Sample content in a try-out | Its own decision | No sample media exists in the repository (`scripts/seed.ts:117-138`); writing content from a staff tool needs audit rows or a new exemption |
| Limits that differ by plan | When a second plan has features | In phase 1 the plan is a label |
| A list of all organisations whose licences end soon | The e-mail phase, which needs the same cross-organisation read | It needs a new read for `tinnox_definer` |
| Parked screens | Built after this phase as slice S10, with its own design (`docs/licence-parked-screens-design.md`, approved by Michael on 2026-12-18) | Needed only when a limit drops below the screens already connected |

## 3. Licence keys: what the industry does, and the security model

Michael asked for research on "the software industry standard for this kinda license key", with the goal "easy to manage, activate, and very secure". Four research angles read vendors' and standards bodies' own pages on 16 December 2026. A second reader opened every cited page again: of 58 claims, 51 were confirmed and 7 confirmed in a narrower form. A hostile reviewer then attacked the result. This section is what survived.

### 3.1 The answer

**A hosted product does not use a key that a person types. The licence is a record on the vendor's side.** A key, a file or a token is for software that runs where the vendor cannot see it. TINNOX CMS runs on TINNOX's servers and every player talks to its API, so the server can decide every time.

### 3.2 What the industry does

| Kind of product | Where the licence lives | What a person handles | Read on |
|---|---|---|---|
| Software installed on the customer's machines | In a key, a signed file or a token on that machine | Types a key or loads a file | https://keygen.sh/docs/api/cryptography/ ; https://learn.microsoft.com/en-us/windows/deployment/volume-activation/plan-for-volume-activation-client |
| A licence tied to one device | On or against that device | A key per device; a reset or a support ticket to move it | https://documentation.navori.com/installation-manuals/how-to-reset-a-player-license-so-that-you-can-activate-it-on-a-new-device/ ; https://docs.samsungvx.com/docs/x/YoYf |
| Hosted (SaaS) products | A record on the vendor's side, attached to the customer's organisation, usually a pool | Nothing for the licence. A device joins with a short code or a sign-in | https://docs.gitlab.com/subscriptions/manage_subscription/ ; https://www.elastic.co/docs/deploy-manage/license ; https://www.screenly.io/docs/billing/licenses/how-licenses-work/ |
| Hosted products, the one exception | Still a record on the vendor's side | A code typed once, to bring in a purchase made somewhere else: a prepaid card, a reseller, a hardware box | https://learn.microsoft.com/en-us/microsoft-365/commerce/licenses/buy-licenses ; https://support.signagelive.com/en/articles/137880-how-to-add-your-licences ; https://docs.brightsign.biz/legacy-docs/subscriptions-passes.md |

- **The direction is away from typed keys.** Cisco replaced per-device activation keys with an organisation-wide pool and names lost and untracked keys as a reason (https://www.cisco.com/c/en/us/products/collateral/cloud-systems-management/smart-software-manager-satellite/white-paper-c11-743812.html). Adobe deprecated serial numbers for new installs and prefers licences managed in an admin console (https://www.adobe.com/devnet-docs/acrobatetk/tools/AdminGuide/licensing.html).
- **Keys stay where machines are disconnected.** That is the opposite of this product.
- **A key that carries data cannot change.** An end date inside a key does not follow a renewal (https://keygen.sh/docs/api/licenses/). This product renews by the month or the year.
- **Checks on the customer's side can be defeated.** One licensing vendor says outright that any application can be cracked (https://keygen.sh/docs/api/security/). The player here is a web page.
- **Limit of this evidence.** No hosted product's page says "there is no key" in those words. It is read from how those pages attach a subscription to an organisation.

### 3.3 What this product already has

- **The pairing code activates a screen.** It is the only thing anyone types.
- **Each screen already has its own key:** the device credential made at pairing, 32 random bytes, stored as a hash, never seen by a person, and revocable screen by screen.
- **What was missing is the licence itself:** the record that says how many screens a customer may connect, and until when. That is section 4.

So the words to use in the product are "licence" and "licence number". The word "key" would lead a customer to expect something to type, or to treat the number as a password.

### 3.4 When a typed code would be right, later

Only when a licence is sold by someone who cannot name the customer's organisation at the time of sale: a reseller, or hardware boxed with included months. While TINNOX staff create every organisation, staff write the licence directly and a code adds three steps (issue, send, type) and one secret.

If one is ever built, it is its own design. As engineering judgment, drawn by analogy from NIST SP 800-63B-4 (https://pages.nist.gov/800-63-4/sp800-63b.html) and OWASP's guidance (https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html), it would need at least: 112 random bits from the system's random source; only a hash stored; shown once; single use, marked used in the same transaction as the licence it writes; an expiry; bound to one organisation whenever that is known; a small limit on wrong tries, counted in the database; one answer for every kind of failure; an audit row for issue, revoke and every attempt; never in a link. Those pages are about sign-in secrets that live for minutes. None of them covers a staff-issued code that lives for days, so the numbers would be TINNOX's own choices. The pairing code's parameters (about 39 bits, 10 minutes, stored readable) must not be copied for it.

Not built, and not right for a hosted product: a signed licence file (it adds a signing key whose leak lets anyone mint licences, and no vendor page read says how to recover from that), and one key per screen (100 keys to issue, deliver, match and re-issue).

### 3.5 What makes the licence secure in phase 1

Each line is something a test or a reviewer can check.

1. **No licence secret exists.** Nothing is created, stored, shown or accepted that would let its holder gain a licence. There is nothing to guess, leak, share or forge.
2. **The licence number authorises nothing.** No route and no command accepts it as proof of anything. It may appear on invoices, in the portal, in audit rows and in tickets.
3. **Only the staff tool can write a licence.** The running API holds `SELECT` on the table and no other right, so a fault in the API cannot hand one out. No API route creates, changes or ends a licence. _Note, 2026-12-28: this changed with the payment phase, built and not released. One route may now have a licence written, through one database function (`sec.licence_grant_paid`), after it has read the invoice back from Stripe as paid. So a fault in the API can switch on an offer that staff wrote and have not withdrawn (DEC-50, RES-162). The API still cannot change or end a licence, and on the table itself it may only read._
4. **A licence belongs to one organisation.** Forced row-level security and the tenant policy. The organisation id comes from the organisation's own row, never from what staff typed.
5. **Every change is audited in the same transaction:** who ran it, against which request, with the values before and after. Rows are never deleted: a licence is ended or voided.
6. **Staff name the organisation twice,** by id and by name, and the command refuses if they disagree. A mistyped id cannot license the wrong customer.
7. **A repeated command changes nothing.** The request reference is unique per organisation.
8. **The server decides, with the server's clock.** The state is worked out inside the transaction it gates. No client clock and no player takes part.
9. **The screen limit is counted under a lock** and includes screens claimed but not yet collected, so it cannot be passed by claiming quickly or by holding players off the network.
10. **A licence refusal tells nothing about another organisation.** It is decided before any id is read, and is never a 403.
11. **Bounds.** A row gives 1 to 10,000 screens for at most 10 years, and ends on or after it starts. The database refuses anything else.
12. **Add and renew cannot be confused.** Each is its own row with its own count and dates. Nothing overwrites an earlier count.

### 3.6 What it does not protect against

These are the honest limits. Each needs Michael's acceptance, or later work (section 10, group D).

- **A copied player.** A player's credential is not tied to one device. A copy of a paired player shows the same content on a second screen and uses no second licence. The threat model already records this as not detected and not tested (`docs/security/threat-model.md:87`, `:129`, threat T7). Until now it cost nothing; once screens are what the customer pays for, it is a way to pay for fewer.
- **A screen that is offline.** A disconnected or over-limit screen that cannot reach the server keeps playing what it has. No design can change that.
- **Over the limit.** Until parked screens are built (slice S10), an organisation with more screens connected than licensed can still publish to all of them. It cannot connect more. Slice S10 (`docs/licence-parked-screens-design.md`) parks the screens added last: they keep playing and take no new publication.
- **The staff credential.** Whoever holds the database owner's sign-in can write a licence without the tool, and the staff handle in the audit row is typed, not proven. This is the same trust that every staff tool in the repository already has. It is held by few people on a controlled computer, and it wants a regular check of licences against orders by a named person.
- **A hijacked API process.** The licence checks live in API code, like every business rule. A hijacked API could skip them, and could read every organisation's licence rows. So a request reference must never contain a customer's name.

### 3.7 Not researched, or not confirmed

- How vendors' own staff grant, change and revoke licences: vendors document the customer's side.
- Tying a device credential to one device, or detecting its copy (rotating credentials, hardware-held keys, alerts on conflicting reports).
- Joining 100 or more screens without typing 100 codes (an enrolment token, or serial numbers registered at dispatch). The spec mentions a pre-provisioned claim token; it is not built.
- Soft limits with a later true-up, which several pool vendors use, against the hard stop proposed here.
- Any contract or tender wording that asks for a "licence key" or a licence certificate as a deliverable.
- Revenera, Wibu, Autodesk and Rise Vision pages could not be read.

## 4. The model

### 4.1 The table `licence_grant`

One row is one licence. A tenant table: `org_id`, forced row-level security, the one `tenant_isolation` policy. The closest precedent for a tenant table that only staff write is `display_update` (`db/migrations/0018_player_updates.sql:120-127`). _Note, 2026-12-28: the payment phase, built and not released, adds a second writer, the function of the note in section 3.5, item 3._

| Column | Meaning |
|---|---|
| `id`, `org_id` | `org_id` references `organization` |
| `licence_number` | The public reference (4.3). Unique across all organisations |
| `plan` | A closed list: `essential`, `professional`, `custom`. A label in phase 1 |
| `screens` | How many screen licences this row gives. 1 to 10,000 |
| `starts_at`, `ends_at` | The row counts in the half-open period `[starts_at, ends_at)`. `ends_at >= starts_at`, and at most 3,660 days apart (10 years). A row with `ends_at = starts_at` is **void**: it never counted |
| `reason` | A closed list: `contract`, `pilot`, `demo`, `hardware_included`, `staff_exception` _Note, 2026-12-20: and `trial` since the trials build (migration 0029, DEC-52), written only by `--trial`._ _Note, 2026-12-28: and `payment` since the payment phase, built and not released, written only for a paid Stripe invoice; the staff tool refuses it as a `--reason`._ |
| `request_ref` | The staff reference for the request (a quote, order or ticket number). Unique per organisation, which makes a repeated grant refuse. _Note, 2026-12-28: on a licence that a payment wrote it is the number of the Stripe invoice, or its id when it has no number that a reference can hold._ |
| `created_by` | The staff member who ran the command, as the provisioning tool already records `executedBy`. _Note, 2026-12-28: `stripe` on a licence that a payment wrote._ |
| `created_at` | |

- **Several rows add up.** "100 screens until June" plus "20 more from March" is two rows. The limit is the sum of `screens` over the rows that count now.
- **A row is never changed except its end.** More screens is a new row. Fewer screens is an ended row and a new one. So the history reads as it happened.
- **Not in this phase:** `source`, `status`, `updated_at`. A later phase adds them with a default for the rows that exist.
- **Who may do what.** `tinnox_migrator` (the staff tool) inserts and sets `ends_at`. `tinnox_app` may `SELECT` and nothing else. So a fault in the API cannot hand out a licence. No guard trigger is needed: privileges alone keep the writers apart. _Note, 2026-12-28: since the payment phase, built and not released, `tinnox_app` may also call `sec.licence_grant_paid`, which inserts a paid licence; see the note in section 3.5, item 3._

### 4.2 The state is worked out, not stored

One pure function in `packages/domain`, `licenceStateOf(grants, now)`. The clock is a parameter. Nothing in the function reads the time by itself.

| State | When | 
|---|---|
| `tryout` | No row has started counting: every row is void or starts in the future, or there is no row |
| `active` | At least one row counts now |
| `locked` | At least one row has counted, and none counts now |

It also returns: the screen limit (0 unless active); `activeUntil`, the instant the organisation would lock if nothing changes (the end of unbroken cover from now); and `lockedSince`, the latest end already passed.

- A void licence is how staff undo a mistake. Ending a wrong first licence would leave the organisation locked for ever; voiding it returns the organisation to try-out. _Note, 2026-12-20: since the trials build, shared decision 2 (Michael, 2026-12-18) refuses `--void` once a licence has started; a licence that has started is ended with `--now`._
- No timer moves a state. Time passing writes nothing, so there is nothing to audit when active becomes locked. Every change to a licence row is audited.

### 4.3 The licence number

- Format: `TNX-XXXX-XXXX`, eight characters of Crockford Base32 (no I, L, O or U) in two groups. About 40 bits, which is for uniqueness, not secrecy.
- Made by the staff tool from the system's random source, with a retry on the unique constraint. _Note, 2026-12-28: for a licence that a payment writes, the API draws it in the same way._
- It reveals nothing: a running number would show customers how many licences TINNOX has issued.
- It is shorter than 32 characters, so the audit scan does not read it as a token (`scripts/lib/audit-row-scan.ts:27`).
- It is never used to look anything up from outside. No route takes a licence number.

### 4.4 Dates

- Staff type calendar dates: `--until 2028-06-30`, and optionally `--from 2027-07-01`.
- A date means that day in Sydney time. `--until` is inclusive: the licence ends at the first instant of the next day in `Australia/Sydney`. `--from` starts at the first instant of that day. Without `--from` the licence starts now.
- The database holds instants. The portal shows the last day, in Sydney time, so it matches the paperwork.

## 5. Staff commands

They are added to the provisioning tool, `npm run provision -- <command>` (`scripts/lib/provision.ts`). That file is already in every allow-list the commands need (`eslint.config.js:1806`, `:1846`, `:1862`, `:1328`), and `AGENTS.md` is at its size limit of 16,384 bytes, so a new tool named there would fail `npm run check:docs`.

| Command | What it does |
|---|---|
| `org-create ... --try-out` | As today, and writes no licence |
| `org-create ... --plan P --screens N --until D [--from D] --reason R` | As today, and writes the first licence in the same transaction, with its audit row. One of the two forms is required: an organisation is never a try-out by oversight |
| `licence-grant --org ID --org-name "NAME" --plan P --screens N --until D [--from D] --reason R --request-ref X --executed-by S` | Writes one licence. Run twice with the same organisation and request reference, it answers "already written" and changes nothing |
| `licence-end --org ID --org-name "NAME" --licence TNX-... (--until D | --now | --void) --request-ref X --executed-by S` | Sets a new end. A later date extends. `--void` sets the end to the start (since the trials build, only for a licence that has not started: shared decision 2, Michael, 2026-12-18). The licence must belong to the named organisation |
| `licence-list --org ID` | Prints the organisation's licences. Writes nothing |

- Each command follows the `org-feature` pattern (`scripts/lib/org-feature.ts:153-206`): read the `organization` row by id through `asDefiner`, enter that organisation with the id the row carries, write as `tinnox_migrator` under row-level security. The organisation id comes from the row, never from the argument (`AGENTS.md` section 2).
- **The organisation is named twice.** `--org-name` must equal the name on the row that `--org` finds, or nothing is written. A wrong id then cannot license the wrong customer.
- `--request-ref` and `--executed-by` follow the rules `org-feature` already applies to them (`scripts/lib/org-feature.ts:50-54`, `:123-124`): a reference to the organisation's written request, and a work handle, never a personal e-mail address. A request reference never contains a customer's name.
- Every grant and every end commits with its audit row in the same transaction (`AGENTS.md` section 3).
- After every change the tool prints the organisation's name, its licences with each first and last day in Sydney time and the instants in UTC, its state, and a warning when more screens are connected than licensed.
- An end is one conditional statement that names the organisation, the licence number and the end the staff member expects to replace. If another change got there first, nothing is written.
- No proof of the Owner at the sign-in service. The open sign-up design asks for one because a stranger can create an organisation there. Here staff create every organisation.

**Audit actions.** `org.licence_grant` and `org.licence_end`: actor `system`, object `organization`, as `org.feature_set` is today (`packages/contracts/src/audit.ts:698-705`). Closed detail: licence number, plan, screens, start, end, reason code, request reference, `executedBy`; for an end, the previous and the new end. No free text.

## 6. Enforcement in the API

### 6.1 The read-only rule: one gate

Every operator write runs through `changeAsOperator` and its write permit (`apps/api/src/auth/permissions.ts:589-642`). Each row of `ROUTE_PERMISSIONS` gains one field:

| `licence` | Meaning | Rows |
|---|---|---|
| `'active'` | Refused with `licence_required` unless the organisation is active. Decided in the permit's re-check, inside the write's own transaction, before the route looks anything up | Every write not named below |
| `'always'` | Never refused for a licence | Revoke a player; delete a screen; every content `DELETE` (media, apps, web pages, schedules, layouts, tags, folders, playlists); remove a member; sign a member out; cancel an invitation; delete an alert address; clear an emergency message; mute a screen (DEC-59). The wayfinding rows are in `apps/api/src/auth/permissions.ts` |
| `'route'` | The route decides itself, because its refusal must commit an audit row | Pairing claim; upload; publish; push; send an emergency message (since parked screens were built: `licence-parked-screens-design.md` section 3.12, DEC-51) |

- A change of a member's role or name (`PATCH /api/members/:id`) is `'active'`: in a try-out or locked organisation an Owner may sign a member out or remove them, but not change their role or name. Michael chose this on 2026-12-17: "No, keep it read-only".
- The refusal is the same for an own, an unknown and another organisation's id, because it is decided before any id is read (`AGENTS.md` section 2). It is a 409, never a 403.
- The generic gate writes no audit row: it is a business refusal like the in-use 409s (`AGENTS.md` section 3, D3).
- The table of `'always'` and `'route'` rows is pinned by a unit test, so a change to it shows in review.
- A route added later cannot be registered without stating its rule.

### 6.2 The pairing claim: the screen limit

`POST /api/displays/:id/claim` (`apps/api/src/routes/displays.ts:506-599`), inside its existing change and before `pairingClaim` is called:

1. Look the screen up under row-level security. A missing one answers 404, so a refusal row never names an id the caller made up.
2. Not active: refuse with `licence_required` and a `pairing.claim` denied row.
3. Active: take the new counted lock `screen_licence`, count the screens in use, and refuse with `licence_limit_reached` and a denied row when the count has reached the limit.
4. A refused claim uses no wrong-code attempt.

**What "in use" counts.** A screen with a live player, or a screen that was claimed and whose player has not collected its credential yet. The second half matters: without it, any number of claims pass on the last licence while the players are held off the network, because `sec.pairing_claim` keeps a claimed session alive for at least two minutes (`db/migrations/0017_display_delete.sql:138-167`) and `sec.pairing_complete` checks no limit (`db/migrations/0013_roles_and_members.sql:537-551`). `tinnox_app` cannot read `pairing_session`. So the count comes from one new function, `sec.screens_in_use(p_except_display uuid)`: read-only, limited to the caller's organisation, one statement, returns one integer. The screen being claimed is left out, so replacing a broken player on a screen at the limit still works. A claim of a screen that already uses a licence (it has a live player, or a claim no player has collected yet) adds no screen, so it is never refused for the limit, even when the organisation is over it: only a screen that uses no licence yet is counted against the limit. Michael chose this on 2026-12-17: "Yes, allow it".

### 6.3 Upload, publish and push

- **Upload** (`apps/api/src/routes/media.ts:158-167` and `:241-266`): refused before the body is read, and again inside the counted-limit change, each with a `media.upload` denied row, as the storage limit does today.
- **Publish and push:** a new rejection code `licence_required` in `PUBLISH_REJECTION_CODES` (`packages/contracts/src/playlist.ts:334-365`), reported for each screen through the rejected-publication audit that exists. A replay of an earlier success under the same Idempotency-Key answers as before and creates nothing.

### 6.4 The session summary

`GET /api/session` gains one field, for every role:

```
licence: {
  state: 'tryout' | 'active' | 'locked',
  screens: { limit: number, inUse: number },
  activeUntil: string | null,
  lockedSince: string | null,
  licences: [{ number, plan, screens, startsAt, endsAt, status: 'current' | 'upcoming' | 'ended' | 'void' }]
}
```

_Note, 2026-12-20: since the trials build the summary also carries `trial`, and each licence its `kind` (`licence-trials-design.md` section 4.2, DEC-52)._

The list is capped at the 50 newest. The summary carries no staff id, request reference or reason. Those stay in the row and in the detail of the `org.licence_grant` and `org.licence_end` audit rows. An organisation's Owners and Admins (`audit.read`) see that detail in their activity log (`GET /api/audit`), just as they already see the request reference and staff id of `membership.create` and `org.feature_set`. Michael chose this on 2026-12-17: "Yes, show them".

### 6.5 Error codes

`licence_required` and `licence_limit_reached`, both 409, in the closed list of `packages/contracts/src/errors.ts`. The API's message is what the customer reads, so it names the state and what to do: "This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on." and "All 120 screen licences are in use. Ask TINNOX for more, or disconnect a screen." When more screens are connected than licensed (an organisation over its limit, section 9), the refusal names both numbers: "3 screens are connected and this organisation has 1 screen licence. Ask TINNOX for more, or disconnect screens." Michael chose this on 2026-12-17: "Yes, name both".

## 7. The portal

- A banner under the header: try-out ("This is a try-out. You can look around; nothing can be changed yet."), locked ("Your licence ended on 30 June 2028. Screens keep playing. Nothing can be changed until it is renewed."), and ending soon, from 60 days before `activeUntil`. Owners and Admins read who to contact. A Viewer's line carries no instruction.
- "37 of 120 in use" on the Screens page.
- Controls that would be refused are hidden through one licence-aware rule in `useCan` (`apps/portal/src/session/AuthenticatedSession.tsx:22-43`), plus the four places where one permission key covers both an "add" and a "remove".
- A read-only **Licence** page, fed from the session: number, plan, screens, first day, last day, status.
- An item in use cannot be deleted, and its message says to unassign it first; in a try-out or locked organisation unassigning is itself a change (it edits the screen or the playlist), so it is refused too. The portal says so where it matters: a read-only organisation can delete only what is not in use, and a renewed licence lets it change the rest. No rule changes. Michael chose this on 2026-12-17: "Explain it in the portal".
- A window that takes away what cannot be put back now says so (Michael, 2026-12-24). While the organisation is read-only: no player can be paired (revoke, delete a paired screen, cancel a pairing), no address can be added (an alert address). The list of removed people leaves out that they can be invited again; the windows that remove a person or cancel an invite keep their words, which say that this can be done later. Over the screen limit, pairing again needs a free licence, and the window says so unless the deletion itself frees one; it counts the players it takes away, not a pairing code that no player has collected (`pairAgainLimit` in `apps/portal/src/lib/licence.ts`). Revoking a map link and withdrawing a map follow later.
- A licence refusal from the API refreshes the session once, as a role refusal does (`apps/portal/src/api/client.ts:266-279`).
- In phase 1 the existing "Editors make changes" lines stay under the banner. Licence-specific wording for those 41 lines is a later, separate change. Done in part on 2026-12-23 (Michael: "Take all five"): in try-out or locked the 12 read-only notes (`ReadOnlyNote`) now say "This organisation is read-only, so nothing here can be edited." The short hints are the second step, done on 2026-12-24 (Michael's yes to the table of hints) but for the Wayfinding pages: they say "This organisation is read-only, so no screen can be added." and the like, or nothing (`whileReadOnly` in `apps/portal/src/lib/guidance.ts`).

## 8. Tests, the seed and rollout

- **Fixtures first.** The API test helper `createOrg` (`apps/api/test/support.ts:468-509`) writes one far-dated licence by default, with an opt-out. The development seed grants a licence to each seeded organisation through the audited command path. Both land before the gate, or most suites turn read-only.
- **The seed and the clock.** The development seed's licences start at the database's now(), and the gate judges by the API host's clock. If the database's clock runs ahead of the host's (a Docker VM after the machine sleeps), writes made right after seeding are refused as try-out until the host's clock passes the licence's start. Accepted as a caveat in the test and development documents, with no code change. Michael chose this on 2026-12-17: "Accept as a caveat".
- **Isolation.** `tests/integration/cross-org.test.ts` gets a second pass with an organisation in try-out: every write must answer another organisation's id exactly as it answers an unknown one.
- **Database.** This branch adds a migration, so its integration runs use their own `*_test` database, never the shared one.
- **Rollout.** Production has no customers yet. In the test environment, deploy the table and the commands, write licences for the organisations that exist, then deploy the gate.

## 9. What phase 1 does not change

- **No player route reads a licence.** A screen in a try-out, locked or over-limit organisation plays, updates and shows emergency messages as before.
- **"A lapse locks publishing, never playback" stays true in this phase** (DEC-26, test ENT-01). Michael's holding-screen decision changes that sentence when the e-mail phase builds it, with its own approvals: the notice table and its grant, the protocol amendment and the residuals.
- **An organisation over its limit** (a licence ended while more screens were connected) shows "37 of 20 in use", cannot connect more, and can still publish to all its screens until slice S10 (parked screens) is built. Slice S10 (`docs/licence-parked-screens-design.md`) builds them.
- **The pairing claim is the only way a screen is registered in the code today** (`db/migrations/0013_roles_and_members.sql:545`). The spec's pre-provisioned claim token and Huidu commissioning are not built. Whoever builds one must count it against the licence the same way.
- **Added 2026-12-23:** the warning e-mails and the holding screen are built by the e-mail phase (`docs/licence-email-phase-design.md`) and are not yet live. With it, player routes read the licence, and a lapse locks publishing at once and playback only after a warning.

**The repository's own acceptance tests for licences** (`docs/acceptance-tests.md:214-224`, all PROPOSED), and where this phase leaves each:

| Test | In this phase |
|---|---|
| ENT-01, a lapse locks publishing and never playback | Met for the locked state: the portal is read-only and screens keep playing. There is no `grace` state. The `expired` step and the holding slate wait for the e-mail phase, where Michael's holding-screen decision rewrites this test |
| ENT-02, a downgrade disables and does not delete | Not in this phase. The plan is a label |
| ENT-03, the seat limit refuses extra registrations | Met for the pairing code, with the message naming licences used and owned, an audit row for each refusal, and a free replacement of a broken player. Changed: `demo` is a reason on an organisation's licence, not a state of one screen |
| ENT-04, the billing export | Not in this phase |
| ENT-05, what each delivery route supports | Not touched |

## 10. What needs Michael's yes

The repository's rule: a migration, a grant to a database role, a `sec.*` function, an allow-list or register entry and a decision-register row are the owner's to approve. Each item has a recommendation.

**APPROVED by Michael, 2026-12-16.** Asked "Do you approve the recommended choices in section 10: yes to all, or do you have changes?", he answered: "Yes to all". So every "Recommended" column below is what is built. Two things his answer could not supply and are still his to give: the names for item 19, and his reading of the drafted decision-register row of item 14 before the enforcement slices merge. On 2026-12-17 he also decided that a customer's Owners and Admins see the request reference, staff id and reason in the licence audit rows (section 6.4). Asked whether they should, he answered: "Yes, show them". The same day he decided that an organisation over its screen limit may still replace a broken player on a screen that already uses a licence (section 6.2). Asked whether it may, he answered: "Yes, allow it". He also decided that, over the limit, the refusal names both the screens connected and the licences owned (section 6.5): "Yes, name both". And he decided that a change of a member's role or name stays refused while the organisation is read-only (section 6.1): "No, keep it read-only". And that the portal explains why a read-only organisation cannot delete what is in use, with no rule change (section 7): "Explain it in the portal". And that slice S11 records, as a residual with Michael as its owner and a review date, that the read-only gate and the pairing claim read the licence without a lock (tinnox_app may only SELECT it), so a write that read "active" just before a staff licence-end may commit just after it; the runbook's licence-end step then looks at what changed around that moment: "Yes, record it". And that the seed's licence start under clock drift is accepted as a documented caveat (section 8): "Accept as a caveat". Asked again, after the trade-off was laid out, whether customers should type a licence key or activation code, he answered: "Keep no key for now". So the licence stays a staff-written record with a reference number that authorises nothing (section 3.1). A redeemable activation code (section 3.4) gets its own design only when a sales channel needs one (a reseller, hardware sold with included months, or a tender that asks for it). The gap between payment and access is closed by the later Stripe phase. And, asked whether to design parked screens (slice S10) now, since the spec had no design for them and they need a new migration, he answered: "Ok defer it". So S10 moves to a later phase with its own design and approvals, and until then an organisation over its limit can still publish to every connected screen (item 18). For item 19 he answered: "For now, Michael will do it (michael@tinnox.com.au)". So, for now, Michael alone runs the licence commands and checks licences against orders each month; the recommendation of two named people for the commands stays open for when a second person joins.

**A. The database (needed before slice S2).**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 1 | Migration `0026_licence_grant.sql`: the one new table of 4.1 | Yes | None: there is nowhere else to keep a licence |
| 2 | `tinnox_app` may `SELECT` the table's columns, and nothing else | Yes. The catalogue test requires a `SELECT` on any tenant table | A table-wide `SELECT`, as `display_update` has |
| 3 | New function `sec.screens_in_use`, executable by `tinnox_app` (6.2) | Yes. It makes the screen limit exact | Accept the bypass as a written residual, and build parked screens in the same release |
| 4 | A new lock name, `screen_licence`, for the claim | Yes | None that keeps the count and the claim one step |
| 5 | The register entries that follow from 1 to 4 (grants snapshot, `sec.*` register, constraint and check registers, the upgrade test) | Yes | None |

**B. Rules (needed before slices S3 and S6).**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 6 | Read-only means "look and remove" (6.1), the same for try-out and locked | Yes | Locked blocks only publishing, uploads, new screens and invitations, and lets other edits through |
| 7 | A locked organisation may still send an emergency message | Yes in this phase, unchanged. The limit of the other design's decision 7 (highest severity only, a few a day) is built with the holding screen. Since built with parked screens, not with the holding screen: Emergency severity only, at most 60 minutes, at most 3 in 24 hours (`licence-parked-screens-design.md` section 3.12, item 26; DEC-51) | Refuse it, with an audit row |
| 8 | Staff commands live in the provisioning tool. `AGENTS.md` section 1 lists who may read through `asDefiner` and says to flag any other caller, so one sentence there gains "provisioning's licence commands read an `organization` row". The file is at its size limit: the edit removes as many bytes as it adds | Yes | A separate tool: three lint entries, a longer `AGENTS.md` edit, the image and the cloud script |
| 9 | `licence-list` is a staff command that reads and writes no audit row | Yes | No list: grant and end print the licences |
| 10 | Two audit actions, `org.licence_grant` and `org.licence_end`, and the wider refusal reasons of 6.2 and 6.3 | Yes | A new `licence` category |
| 11 | Plans `essential`, `professional`, `custom`; reasons `contract`, `pilot`, `demo`, `hardware_included`, `staff_exception` | Yes. Changing a list later is a small migration | Other names |
| 12 | Licence number `TNX-XXXX-XXXX`; dates in Sydney time, last day inclusive | Yes | A running number; another prefix; another time zone |
| 13 | `org-create` refuses to run without `--try-out` or the licence flags | Yes | Try-out by default |

**C. Words (needed before the enforcement slices merge).**

| # | Item | Recommended |
|---|---|---|
| 14 | A decision-register row for this model, in Michael's words, with the spec, backlog and acceptance wording that follows. An agent drafts; Michael approves | Draft in slice S11 |
| 15 | A control row for licence enforcement in the security control matrix, with tagged tests | Yes |
| 16 | Parked screens (slice S10): in this phase, or later | Last slice of this phase |

**D. Limits to accept, and things only Michael can supply.**

| # | Item | Recommended |
|---|---|---|
| 17 | A copied player uses no second licence and is not detected today (3.6) | Accept for this phase as a written residual with a review date. Detection (an alert when one player reports from two places) is its own later piece of work |
| 18 | Until slice S10, an organisation over its limit can still publish to every connected screen | Accept until S10 |
| 19 | Who at TINNOX holds the database owner's sign-in and may run the licence commands, and who checks licences against orders, and how often | Two named people for the commands; one named person checks monthly |
| 20 | The words in the product: "licence" and "licence number", never "key" | Yes |

## 11. Build order

Each slice is built, tested and reviewed alone. Slices that touch the same files run in sequence. The model column follows the routing rule: Fable 5.2 designs, reviews and builds the security-critical pieces; Opus 5.5 builds ordinary pieces; Sonnet builds easy ones.

| Slice | What | Needs first | Builds | Reviews |
|---|---|---|---|---|
| S1 | Contracts and the pure state function; the two error codes | Nothing | Opus | Fable |
| S2 | Migration 0026, `sec.screens_in_use`, the registers, the lock name | S1; approvals 1 to 5 | Fable | Fable and Opus |
| S3 | Staff commands and `org-create`; the audit actions | S2; approvals 8 to 13 | Fable | Fable and Opus |
| S4 | Licences for the seed and the test fixtures | S3 | Sonnet | Opus |
| S5 | The entitlement service and the session summary | S4 | Opus | Fable |
| S6 | The read-only gate | S5; approvals 6 and 7 | Fable | Fable and Opus |
| S7 | The screen limit at the pairing claim | S6 | Fable | Fable and Opus |
| S8 | Upload, publish and push refusals | S7 | Opus | Fable |
| S9 | The portal | S5 for the field; merged after S8 | Opus | Fable |
| S10 | Parked screens: deferred to a later phase (Michael, 2026-12-17), then designed and built in `docs/licence-parked-screens-design.md` (approved 2026-12-18) | Its own design and migration first (0028) | Opus | Opus and Fable |
| S11 | Documents, the control row, the runbook | S8; approvals 14 and 15 | Sonnet | Fable |

## 12. Where this differs from the open sign-up design

`docs/self-serve-signup-and-billing-design.md` (pull request 199, another session's, PROPOSED) proposes a phase 1 that is almost this work. Reading the code for this spec found these differences. They are for that design's owner to weigh; this file changes nothing there.

- **The uncollected-claim gap is a bypass, not a race.** That design accepts "two claims a few seconds apart". In the code a claimed session lives at least two minutes and collection checks no limit, so many claims pass from one free licence. This spec closes it with `sec.screens_in_use`.
- **The runtime role needs `SELECT` only** on the licence table in a staff-written phase. That design gives it `INSERT` and `UPDATE` with a guard, for Stripe rows that arrive later. _Note, 2026-12-28: the payment phase as built gives it neither, only the right to call one function that inserts a paid licence (DEC-50)._
- **The holding screen cannot be built dormant in phase 1.** It needs the notice table to be tested, and its holding id must cover the manifest's content, because the manifest route answers "unchanged" by id alone (`apps/api/src/routes/player.ts:526-532`).
- **The Owner proof it borrows from `fulfil` does not exist.** `fulfil` compares e-mail addresses and never checks a role (`scripts/lib/provision.ts:685-689`, `:734-738`).
- **A new staff tool cannot simply be named in `AGENTS.md`.** The file is at its size limit.
- **The development seed's audit exemption does not cover licences** (`packages/contracts/src/audit.ts:144-145`).
- **There is no sample media** for a "setup" state to build with.
