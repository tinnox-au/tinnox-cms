# Licences, the e-mail phase: notices and the holding screen (design)

Date: 2026-12-17. Revised 2026-12-18, first after an independent review and then for Michael's sixteen shared decisions. Branch: `claude/licence-email-phase-76f996`, on `origin/main` at `64ac855`. Status: **APPROVED by Michael, 2026-12-18** ("Approve all"; the record is at the start of section 12). Rows of the banner table changed with his yes of 2026-12-20 ("Take all 12", on the payment mock-up; sections 12 and 15). Twelve e-mail phase points decided 2026-12-21 ("Take all twelve"; section 12): a guard on `licence_contact`, `confirm_links`, a column-level INSERT on `licence_notice`, time-order rules, an index on `(org_id, display_id)`, and `--removed-on-request`. The link guard (option B) and the staff command's six points and two items were decided the same day ("Take them all"; section 12). Six confirmation-link points (E4) decided the same day ("Take all six"; section 12): the public page confirms only when its button is pressed, the route has its own file, and the activity words. Nothing is built yet. The build waits for its turn in the agreed order: parked screens, then trials, then this phase (section 13). Added 2026-12-23: slices E1 to E8 are built on this branch and not yet live.

**Where this sits.** Michael set the order of the later licence phases on 2026-12-18 ("Yes, that order"): parked screens, then trials, then this e-mail phase, then copied players (step 1), then Stripe. _Note, 2026-12-28: Stripe no longer waits for copied players (Michael, 2026-12-20, "Yes, use the waves")._ So this phase builds on parked screens (migration 0028) and trials (0029); main took 0027 for wayfinding maps (PR 214). Its numbers follow that order:

- migration **0035**;
- control part **B26.8**;
- acceptance tests **ENT-07** and **ENT-08**, and the rewrite of ENT-01 (parked screens take ENT-06);
- a decision row numbered when it merges.

Its heartbeat change lands before copied players', which builds on it.

**Shared decisions.** All sixteen of the decision sheet's shared decisions are **DECIDED by Michael, 2026-12-18 ("Approve all")**, each as the sheet recommends:

- 1, 2, 3, 11, 12, 13 and 15 in his first answer that day;
- 4, 5, 6, 7, 8, 9, 10, 14 and 16 in his second.

Section 1 lists what each says for this phase.

**How to read this.**

| Section | What it is |
|---|---|
| 0 | The whole design in plain words |
| 1 | What is already decided |
| 2 | What the code says that shapes the design |
| 3 to 9 | The design |
| 10 | What changes in other documents |
| 11 | The tests |
| 12 | What Michael must still approve |
| 13 | The build order |
| 14 | What the review of 2026-12-18 changed |
| 15 | The one banner table of shared decision 9 |

**How to read the evidence.** A path such as `apps/api/src/routes/player.ts:525` is a file and line at `64ac855`. "PR 199" is `docs/self-serve-signup-and-billing-design.md` on the open branch `claude/subscription-org-join-flow-f2acc5`, read and not changed. "Shared decision N" is item N of section 2 of the decision sheet of 2026-12-17, kept in the session notes. "Unverified pending runtime" marks something read in the code and not yet run.

## 0. Summary

1. **Who gets the e-mails.** Licence contacts. Staff record one or more work addresses per organisation, and each contact confirms its address with one click, as alert addresses do. Every path that creates a licence requires at least one contact. Only confirmed contacts get licence e-mails. (Shared decision 6, DECIDED.)
2. **Warnings before an end** (shared decision 8, DECIDED):
   - a yearly licence: 60 days, 14 days and 1 day before;
   - a monthly licence: 7 days before;
   - a trial: 3 days and 1 day before;
   - a licence that renews automatically: none. Stripe e-mails a failed payment, and the CMS warns only once renewal is turned off.

   E-mails go at 09:00 Sydney time, and the portal's banner follows the same days.
3. **Fewer screens coming.** An e-mail 14 days before the screen limit falls while cover continues. It names the screens that will be parked (shared decision 8, DECIDED).
4. **When a licence has ended.** An e-mail names the day the screens will show a holding screen. Reminders follow a week before and the day before, and one more e-mail goes on the day the hold starts. When a licence is renewed by staff, an e-mail states the new last day and screens. Stripe's own receipt covers a payment (shared decision 8).
5. **Each e-mail is tried at most once a day.**
   - Every attempt is recorded and audited before sending.
   - "Sent" is recorded after our mail provider has taken the message.
   - If a notice is still not recorded after its second attempt, staff get an e-mail, once; a daily reminder of parked screens (`parked_hold_7`, `parked_held`) when it went unsent two Sydney days running, once per run of failing days (2026-12-21, E5a review point 2).
6. **The holding screen.** 30 full days after the "ended" e-mail was handed to our mail provider for a confirmed contact, each screen of the locked organisation shows "Screen paused. The owner can turn it back on.":
   - white text on dark slate blue;
   - no organisation name and nothing about money;
   - inside the screen's working hours.

   Nothing is unpaired, deleted or unpublished. When a licence counts again, every online screen returns to its own content at its next poll.
7. **Parked screens are held too** (shared decision 4, DECIDED). A screen that is parked gets its own warning e-mail. If it stays parked, it shows the same holding screen 30 full days after that e-mail, not counting days without a licence (2026-12-24).
8. **No notice, no hold, and staff are told.** An organisation with no confirmed contact, or whose e-mail cannot be handed over, gets no new notices; a hold already announced still starts on its day (2026-12-22, E6 point 3). A hold never announced never starts. Staff normally get one e-mail a day that lists every such organisation (section 4.4).
9. **One staff list:** `LICENCE_STAFF_EMAILS` for every licence matter. In production, while it is empty, the API logs an error at start and `alerts:once` exits non-zero; the notice job still runs, closes parked notices and sends nothing (shared decision 7, DECIDED; 2026-12-21, E5a review point 6).
10. **One switch stops every hold.** `LICENCE_HOLDS_OFF=true`, at the next API restart.
11. **How a screen is held.** The manifest route answers with a small ready-made manifest of one text item, version 3, which every player from `player-web/0.3.0` on draws, and the heartbeat takes a version 8 id that is no publication as a holding id and stores it as none. There is no new manifest version: it is a protocol amendment (section 8). One player release goes with it, which keeps the customer's files during a hold (section 6.7; Michael, 24 December 2026).
12. **Emergency messages** (shared decision 5, DECIDED). They still show above the holding screen, and clearing always works. In try-out, while locked, or on a parked screen:
    - only the highest severity;
    - at most 60 minutes each;
    - at most 3 in 24 hours.

    TINNOX staff get an e-mail for each one, tried once (2026-12-22, decision 21 point 1). An active organisation's licensed screens are unchanged.
13. **Production waits for the mail provider review** (RES-114). This phase does not ship to production before that review finishes (shared decision 16, DECIDED). Until then nothing is held in production.
14. **The rule becomes** "a lapse locks publishing at once, and playback only after a warning" (DEC-26, section 10.1).

## 1. What is already decided

| Source | What it says | Used here |
|---|---|---|
| DEC-50 (`docs/decisions-2026-11.md:65`) | Three states worked out from staff-written licences and the server's clock: try-out, active, locked. Read-only in try-out and locked. Phase 1 changes nothing a screen shows; the holding screen comes with the e-mail phase | Unchanged states, clock and gate; this phase adds notices and the hold |
| DEC-26 (`docs/decisions-2026-11.md:41`) | "A lapse locks publishing, never playback." PROPOSED | Replaced (section 10.1) |
| PR 199, decision 5 | **DECIDED by Michael, 2026-12-16:** "b is good": a fixed time after the lock, with e-mail warnings, screens show a neutral holding screen; paying brings them back | The rule this phase builds |
| PR 199, decision 37 | **Accepted for now:** 30 days; "Screen paused. The owner can turn it back on."; no name, no phone, nothing about money; hardware customers alike; no notice, no hold, waiting for the first warning | Asked again as final (items 8, 9 and 13) |
| Order of the later phases | **DECIDED by Michael, 2026-12-18** ("Yes, that order") | The numbers at the top |
| Shared decision 1 | **DECIDED, "Approve all", 2026-12-18:** a payment during a trial starts the paid licence the day after the trial; staff may override | Section 4.2, trials |
| Shared decision 2 | **DECIDED:** only a never-used licence may be voided; after first use staff end it with `--now` | An ended trial is locked and held (section 4.2) |
| Shared decision 3 | **DECIDED:** staff's tool warns when a change leaves the customer over its limit; the portal says in advance which screens will be parked | The `drop` notice and banner (sections 4.2 and 15) |
| Shared decision 4 | **DECIDED:** "PR #199's rule 6(d) stands". The e-mail phase adds the parked screen's own warning e-mail, and the holding screen 30 days after it, using the same holding screen | Section 6.10 |
| Shared decision 5 | **DECIDED:** in try-out, while locked, or on a parked screen: only the highest severity, at most 3 in 24 hours, each at most 60 minutes. An active organisation is unchanged | Section 7 |
| Shared decision 6 | **DECIDED:** staff record one or more licence contacts with work addresses; each confirms with one click, as alert addresses do; every path that creates a licence requires one (org-create, licence-grant, a trial, a Stripe offer); copy alerts use the same list | Section 3 |
| Shared decision 7 | **DECIDED:** `LICENCE_STAFF_EMAILS` is the one staff list for every licence matter (copies of notices, copy alerts and failed sends); the player-update list stays separate; in production, while it is empty, the API logs an error at start, `alerts:once` exits non-zero and the notice job sends nothing | Section 4.3 |
| Shared decision 8 | **DECIDED:** yearly 60, 14 and 1 days; monthly 7 days; trials 3 and 1 days; no "ends" warnings while renewing automatically (Stripe e-mails a failed payment; the CMS warns only if renewal is turned off); fewer screens coming: 14 days ahead, naming the screens that will be parked; receipts and renewal reminders from Stripe only | Section 4.2 |
| Shared decision 9 | **DECIDED:** this session drafts one table of what each role sees in every state; Michael approves it once; each later build fills its own rows | Section 15 |
| Shared decision 10 | **DECIDED:** RES-136 is accepted everywhere the licence is read without a lock, the parked decision and the hold included | Item 40 |
| Shared decision 11 | **DECIDED:** licence audit names use `org.licence_*` | Section 5.4 |
| Shared decision 12 | **DECIDED:** one pass over the decision register, in build order | Section 10.1 |
| Shared decision 13 | **DECIDED:** releases that change what the portal reads are grouped, one reload note each | Section 13 |
| Shared decision 14 | **DECIDED:** one privacy-statement update (Stripe's offshore billing data and the licence contacts), one retention row for licence contacts, one lawyer brief (payment terms, refunds, the hold for customers who bought hardware); Michael or the lawyer carries these out | Section 9.4; item 13 |
| Shared decision 15 | **DECIDED:** new residuals are reviewed on 2027-03-12 | Group G |
| Shared decision 16 | **DECIDED:** the mail provider review (RES-114) finishes before the e-mail phase ships; until then nothing is held in production | Section 13; item 36 |
| Trials review, banner words | **DECIDED by Michael, 2026-12-20** ("Take all four"): the trial row and the trial-ended words of the locked row, as the trials review gives them | Section 15 |
| Payment mock-up, Q1 to Q12 | **DECIDED by Michael, 2026-12-20** ("Take all 12"): every recommendation of the mock-up's question panel. Q1, Q3, Q6 and the payment-failed words D1 to D5 change this design's banner table; the Stripe design records the rest | Section 15 |
| E-mail phase points 1 to 12 | **DECIDED by Michael, 2026-12-21** ("Take all twelve"): every recommendation of the questions file. Points 1 to 5 keep what E1 built; points 6 to 12 change this design (sections 3, 5, 9 and 13) | Sections 3, 4.2, 4.4, 5.1, 6.10, 9 and 13 |
| Link guard and staff command, 2026-12-21 | **DECIDED by Michael, 2026-12-21** ("Take them all", on the link-guard question and the slice E3 points 1 to 8): the guard also holds a link's hash and expiry; `--contact` needs `--confirmed-with`; a lock on the contact write; the activity words; one new residual | Sections 3.1, 3.2, 5.2, 5.4, 9.3 and 13 |
| Confirmation link, E4 points 1 to 6, 2026-12-21 | **DECIDED by Michael, 2026-12-21** ("Take all six", point 1 as revised): the public page posts the token only when "Confirm this address" is pressed; the route lives in `apps/api/src/routes/licence-contacts.ts` with its own `PRE_ORG_CHANGE_FILES` entry; the activity words of the confirmation and of E5's link entry; `confirmLicenceContact` exempt like `confirmAlertRecipient`; one new accepted limit beside B26.8; the alert page's button later | Sections 3.2, 5.4, 6.6, 9.3, 12 and 13 |
| Notice job, E5a points 1 to 4, 2026-12-21 | **DECIDED by Michael, 2026-12-21** ("Take all four"): the job joins `UNSCOPED_HELPER_FILES` for `displayAlertOrgs`; no contact notice is claimed while an organisation has no confirmed contact, and staff's daily list names a locked organisation, or one with a parked screen, from its first day; three activity texts for `org.licence_notice`; the confirmation e-mail's subject | Sections 3.2, 4.4, 5.2, 5.3 and 5.4 |
| Notice job review, E5a points 1 to 7, 2026-12-21 | **DECIDED by Michael, 2026-12-21** ("Take all seven"): `sent_at` is the hand-over time (the clock read after the first accepted address, never before the run's start); staff hear of a daily parked-screen reminder unsent two Sydney days running; RES-82 widened in E9 to both jobs, all staff e-mail the exception; the README row for `LICENCE_STAFF_EMAILS` and the licence job named in T2, B17 and SH-48 (E9); the job always closes the notices of screens no longer parked, sending nothing when it may not send; an organisation the job could not finish is named on the daily list, and B26.8 gains one sentence (E9) | Sections 4.1, 4.3, 4.4 and 5.2 |
| E5b staff e-mail, points 1 to 11, 2026-12-21 | **DECIDED by Michael, 2026-12-21** ("Take all eleven"): each staff e-mail tried at most once; a staff copy only of an e-mail handed over; one copies e-mail and one stuck-notice e-mail per run, a refusal logged with the organisation ids; an organisation with no contact at all listed every day; "three links unanswered" only with no contact confirmed; the time limits as built; one list a day from 09:00, normally one e-mail; the daily-list record's activity words, with no number; `alerts:once` close-only with no mail server; the customer footer and the "Organisation:" line; B26.8's sentence qualified | Sections 3.2, 4.3, 4.4, 4.5, 4.6, 5.2 and 5.4 |
| The hold, E6 points 1 to 4, 2026-12-22 | **DECIDED by Michael, 2026-12-22** ("Take all four"): "Not paired" and "Not reporting" come before "Holding screen", and a held screen that is not reporting keeps its hold day; the heartbeat takes any version 8 id that is no publication as a holding id and stores it as none; a hold already announced still starts after the contacts are removed or replaced; a screen with nothing published is never held | Sections 1, 3.1, 6.1, 6.4 to 6.7, 6.10, 8, 11 and 12 (items 9, 30 and 38) |

## 2. What the code says, and why it shapes the design

1. **The CMS keeps no e-mail address for an Owner or an Admin.**
   - `membership` holds the subject, role and name (`db/migrations/0001_schema.sql:54-63`, `0013_roles_and_members.sql:36-60`), and an invitation's address is cleared on completion (`0013:207-208`).
   - Michael's choice D3 a of stage C (`docs/portal-v2/stage-c-roles-decision.md:408`).
   - DEC-44 makes e-mail optional at sign-in.
2. **"Sent" can only mean "handed to our mail provider".** `apps/api/src/mail.ts:21-44` hands each message to the SMTP host of the configuration. Hence the one-click confirmation.
3. **Production sends no e-mail today.** `REVIEWED_SMTP_HOSTS` is empty (`apps/api/src/config.ts:381`; RES-114). _Note, 2026-12-29: the list holds Amazon SES in Sydney; production still sends none until `SMTP_HOST` is set._
4. **The manifest route answers "unchanged" by id alone** (`apps/api/src/routes/player.ts:529-537`). A holding manifest's id must change whenever its content would.
5. **An empty answer cannot clear a screen.** It is a 204, and a player keeps what it has (`player.ts:524-527`).
6. **The heartbeat refuses ids that are not publications of the screen** (409, `player.ts:748-768`), and the stored columns point at real publications (`0001_schema.sql:338-345`).
7. **The player wakes on a different `desiredPublicationId`** (`apps/player-web/src/core/sync.ts:298-302`).
8. **A text item is drawable from `player-web/0.3.0` on**, the Linux device included. An older player refuses v3 and keeps its content (protocol sections 5 and 9).
9. **An emergency message is drawn above every zone and slate**, outside working hours too (protocol section 8, version 2).
10. **A message can last a day.** Durations are 15, 60, 240 or 1440 minutes, and 20 messages an hour are allowed (`packages/contracts/src/emergency.ts:57`, `:66`).
11. **A cross-organisation list exists**, `sec.display_alert_orgs()`, returning ids only (`db/migrations/0014_display_alerts.sql:123-129`).
12. **A confirmation link has a pattern**: the alert route and `sec.alert_recipient_by_token_hash` (`apps/api/src/routes/alert-recipients.ts:228-280`; `0014:131-140`).
13. **Play records of the holding item are dropped and counted** (`player.ts:930-978`).
14. **Parked is worked out, not stored** (parked-screens design, migration 0028). While an active organisation has more screens in use than licences, the screens it added last, as many as it is over, are parked. A parked screen's hold therefore needs one stored fact: since when it has been parked without a break. PR 199 found the same.

## 3. Who gets the notices (shared decision 6, DECIDED)

### 3.1 Licence contacts that staff record

- **What.** One to five work e-mail addresses per organisation, in a new tenant table, `licence_contact`, for licence matters only. Copy alerts (phase 4) use the same list.
- **Who adds and removes them.** Only TINNOX staff, with the provisioning tool:

  `licence-contact --org ID --org-name "NAME" --set a@x,b@y --request-ref X --confirmed-with Y --executed-by S`

  It replaces the list. `org-create` (licensed form) and `licence-grant` take `--contact`, and the trial command does the same. The Stripe offer command takes no `--contact`: it needs a contact who has already confirmed (payment design, section 9). Each run writes one `org.licence_contact_set` audit row with counts and no address. The API writes only the confirmation columns.
- **The rules of the command** (2026-12-21, slice E3 points 1 to 4 and 6):
  - `--contact` on `org-create` and `licence-grant` needs `--confirmed-with`, as `licence-contact` does. It is the reference of the ticket or reply in which the customer gave the addresses, in the `--request-ref` format, never a name or an address. The command's help text says so too.
  - `--contact` on `licence-grant` replaces the whole list, as `--set` does: an address that stays keeps its row and its confirmation, and one left out is deleted. A renewal leaves `--contact` out to keep the contacts; the runbook says so.
  - `--removed-on-request` is refused together with a non-empty `--set`.
  - The contact write first locks the organisation's row `FOR NO KEY UPDATE` and checks that exactly one row was found, so two staff runs at the same moment cannot leave more than five contacts. Another contact write on that organisation, or `org-feature`, waits; a grant without `--contact`, `licence-end` and the API never do.
  - The dev seed sets contacts only when the organisation has none, and its licence grant does not pass its contact when the organisation already has contacts.
- **Never empty.** Every path that creates a licence must leave at least one contact, or it writes nothing (DECIDED). The rule binds only the paths that create a licence. `licence-contact --set` may take zero addresses only together with `--removed-on-request`, audited as `org.licence_contact_set` with `after = 0` (2026-12-21, point 12). The organisation then has no confirmed contact, so it gets no new notices; a hold already announced still starts on its day (2026-12-22, E6 point 3). Staff's daily list (section 4.4) names it every day until a contact is recorded.
- **Who sees them.** Owners and Admins see the addresses and whether each is confirmed, on the read-only Licence page (item 3).
- **It keeps people's addresses.** These are personal information, narrower than D3 b: at most five, chosen by the customer, for one purpose. Shared decision 14 adds the privacy-statement line and the retention row (section 9.4).

### 3.2 One-click confirmation

- **"One click" means no account and no password: the link, then one press** of "Confirm this address" (2026-12-21, E4 point 5).
- **The confirmation e-mail.** The notice job sends it for each unconfirmed contact with no live link. Its body, line by line (2026-12-22, decision 23, point 3): "Organisation: ⟨name⟩"; "The organisation above named this address to receive TINNOX CMS licence notices. To agree, open this link within 14 days and press 'Confirm this address'."; the link on a line of its own; "Contact TINNOX: ⟨contact line⟩"; and the customer footer of section 4.5, last. It has no "Licence details" line, because its reader may have no portal account. The token travels in the link's fragment, as the alert link's does (`apps/api/src/alerts.ts:529-546`). The job stores only its hash and expiry, in a change with `org.licence_contact_confirm_issued`, and sends after the commit, at most once per link. It writes the hash, the expiry and `confirm_links` + 1 in one `UPDATE`, which the guard needs (slice E5). Its subject is "Confirm licence notices from TINNOX CMS", as the alert one's is "Confirm alert e-mails from TINNOX CMS" (2026-12-21, E5a point 4). The organisation's name stands only on its "Organisation:" line and the sentence no longer begins with it, as in every licence e-mail to a customer (section 4.5; 2026-12-21, E5b point 10; final words 2026-12-22, decision 23, point 3, which also settles that this e-mail gets the footer).
- **The page `/licence/confirm`.** Its notice under "This link is not valid any more" (a title reused from the alert confirmation page, `docs/portal-v2/stage-c-alerts.md`) reads: "A confirmation link works once, within 14 days. If it was already used, nothing more is needed. If you have not confirmed yet, open the link in the e-mail again. If a newer confirmation e-mail has reached this address, use the link in that one." It also shows after a reload or without a token, while the e-mailed link still works (2026-12-22, decision 23, point 3).
- **Three links at most** per contact, each sent once the last has expired. After that no more links are sent to that contact. When no contact is confirmed and every contact has had its three links, staff's daily list gives 'three links unanswered' as the reason (section 4.4) (2026-12-21, E5b point 5). The count is a column of `licence_contact`, `confirm_links` (0 to 3), which the job raises when it stores a link's hash (2026-12-21, point 7).
- **A guard trigger on `licence_contact`** (2026-12-21, point 6):
  - the address never changes, so a new address is a new, unconfirmed row;
  - `confirmed_at` is set once, and only while an unexpired link is out, compared with the confirmation's own time and not the database's clock;
  - a link's hash and expiry change only as a new link, counted in the same statement (`confirm_links` + 1), or are cleared when the contact confirms (2026-12-21, link guard, option B);
  - `confirm_links` changes only with a new link;
  - `id` and `org_id` never change.
  - The guard has no insert rule: a staff insert of an already confirmed contact is not stopped by it, and the tool's test pins that staff add contacts unconfirmed.
- **Opening it.** The public page shows a "Confirm this address" button and posts the token to `POST /api/licence-contacts/confirm` only when it is pressed, so a mail gateway that merely loads the page cannot confirm (2026-12-21, E4 point 5). The handler lives in its own file, `apps/api/src/routes/licence-contacts.ts`, with its own `PRE_ORG_CHANGE_FILES` entry, whose reason reads "the confirmation link of a licence contact: its token is resolved to the organisation and the contact inside the transaction that confirms it, with no session (accepted by Michael on 2026-12-21)" (E4 point 1). The route resolves it with `sec.licence_contact_by_token_hash(bytea)`, which returns the organisation and contact id of an unexpired, unconfirmed contact, never the address. It then confirms the contact in one conditional statement, audited as `org.licence_contact_confirm`. Unknown, used and expired tokens all get the same 404.
- **Only confirmed contacts get notices**, and only a notice handed over for a confirmed contact counts towards a hold. A new address recorded by staff starts unconfirmed.

## 4. Which notices, when, and by which clock

### 4.1 The clock and the day

- **The API host's clock**, as for every licence decision. The job receives `now`, the run's start, as a parameter, and judges and writes by it.
- **`sent_at` is the hand-over time** (2026-12-21, E5a review point 1). The job reads the API server's clock once more, right after the first accepted address, and stamps the later of that reading and the run's start; everything else in the run keeps the one start time. So a run that starts before Sydney's midnight and hands the e-mail over after it records the day the e-mail went. In such a run the e-mail's own text may name a hold day one day earlier than the real one, in the customer's favour; the later reminders and the banner name the real day.
- **Sydney calendar days.** The last day `L` is the Sydney date of the instant just before `activeUntil`.
- **Due at 09:00 Sydney on its day.** These are sent at once instead:
  - the `ended` e-mail of a licence that staff ended during the day;
  - `parked`, when the screen was parked during the day;
  - `renewed`.

### 4.2 The notices to contacts (shared decision 8, DECIDED; items 5 and 7 for the details)

**The kind of licence that ends** decides the warnings. It is the licence whose end is the end of cover; if several end then, the longest decides.

- A **trial** is a licence of reason `trial` (phase 2).
- A **monthly** licence is a Stripe licence with a monthly interval (phase 5), or a staff licence whose period is shorter than 60 days. _Note, 2026-12-28: the code looks at the length alone, whoever wrote the licence: shorter than 60 days is monthly (`coverKindOf`, `packages/domain/src/licence-notices.ts`)._
- **Yearly** is every other licence. The 60-day line for staff licences is item 48.

| Kind | Yearly | Monthly | Trial | `about` | What it says (texts in 4.6) |
|---|---|---|---|---|---|
| `ending_60` | 09:00 on `L − 59` | | | `activeUntil` | "ends in 60 days" |
| `ending_14` | 09:00 on `L − 13` | | | `activeUntil` | "ends in 14 days" |
| `ending_7` | | 09:00 on `L − 6` | | `activeUntil` | "ends in 7 days" |
| `ending_3` | | | 09:00 on `L − 2` | `activeUntil` | "trial ends in 3 days" |
| `ending_1` | 09:00 on `L` | | 09:00 on `L` | `activeUntil` | "ends today" |
| `drop` | 09:00, 14 days before the drop | the same | the same | the drop instant | "From 3 March: 20 screen licences, 25 connected; these 5 will be parked: …" |
| `ended` | 09:00 on `L + 1`, or at once if the lock came after 09:00 | the same | the same | `lockedSince` | "has ended"; names the hold day `H` |
| `hold_7`, `hold_1` | 09:00 on `H − 7` and `H − 1`, after `ended` was sent | the same | the same | `lockedSince` | "screens show a holding screen from …" |
| `held` | 09:00 on `H`, after `ended` was sent, not while holds are off | the same | the same | `lockedSince` | "your screens now show a holding screen" |
| `renewed` | At once (rules below) | the same | the same | the new `activeUntil` | "now runs until ⟨last day⟩, with ⟨N⟩ screens" |

The parked-screen notices are in section 6.10. The rules, each one pure function in `packages/domain` with the clock as a parameter:

- **Catch-up sends one notice.** Of the `ending_*` notices due for one end, only the most urgent is sent, and only when neither it nor a more urgent one was sent for that end. Its text gives the real number of days. The same holds for the hold notices. After an outage, a contact's late confirmation or a date staff change in the night, a customer can get the earlier reminder and, at 09:00 the same day, the next one (left as it is, 2026-12-24).
- A reminder handed over between midnight and 5 am Sydney counts its days by Sydney's date, so "today", "tomorrow" or "in N days" can be one day early for a reader whose clock is behind Sydney's, in the customer's favour. The day in the body is right.
- **Renewing automatically means no ending notices.** The rule takes `renewsAutomatically`, which is false for every licence until the full version of payment sets it (version S, built and not released, renews nothing: each payment buys one period). When renewal is turned off, the licence follows the monthly or yearly rule from then on. When an automatic renewal fails and cover ends, `ended` and the hold follow as usual.
- **`drop`** is due 14 days before the next fall in the screen limit that is not a fall to zero (`nextLimitDrop`).
  - It names the screens the parked-screens rule would newly park at that limit. The list is capped at 50 names, then "and N more; the Screens page lists them".
  - With screens parked already, it counts and names only the newly parked ones, as the portal does: "3 more screens will be parked from that day:", and "one more screen" for one (2026-12-24, quality round item 8). The sentence of 4.6 is for when nothing is parked yet. Known limit, the same in both: when the limit first rises and then falls, a screen parked now that the rise releases and the fall parks again is not counted. It still gets its own `parked` e-mail and 30 days.
  - A drop that parks nothing is not e-mailed.
  - The fall to zero is the end, which the ending notices cover.
- **`renewed`** is due when all of these hold:
  - the organisation is active;
  - at least one ending, ended, hold or renewed notice was sent, and its `activeUntil` is later than the last end the contacts were told of. That end is the latest `about` of those notices, moved on to the end of each paid licence that starts at or before it and carries another licence on (`lastEndToldOf`, `packages/domain/src/licence-notices.ts`; changed by the payment phase, built and not released);
  - so a payment that carries the licence on sends none, because Stripe's receipt tells the customer (shared decision 8: receipts from Stripe only). A paid licence that starts after a time without a licence sends one, by the same rule (Michael, 2026-12-27, "Take all ten").

  **Accepted for good** (22 Dec 2026, decision 25): a `renewed` e-mail goes only when cover runs past the latest end the contacts were ever e-mailed about. That end stays the mark when no licence has it any more: a licence voided, ended early or shortened after its e-mail went. So no e-mail by itself tells the contacts of a staff change that leaves cover ending on or before the mark:
  - a licence ended early (`--now`, or `--until` an earlier day) or voided, with or without a replacement to the same or an earlier last day;
  - more or fewer screens to the same last day;
  - a last day moved later with `licence-end --until` (a trial's included) that does not pass the mark;
  - the number of screens a coming drop parks, once its e-mail went;
  - any later licence, a renewal after a lapse included, until one runs past the mark.

  After such a lapse no e-mail says the organisation works again: `ended`, or the hold e-mails after it (the first 7 days before the hold day), stay the last ones until the next ending warning. A hold that had started ends with the new licence.

  What still goes:
  - the ending warnings of the end cover then has, by the rule of the licence that ends last, the first at once when it is already due, each with the screens licensed then;
  - `parked` at once for every screen a lower number parks;
  - `drop` 14 days ahead, once for each day the limit falls. A number corrected for the same day after its `drop` e-mail went gets no second one: the e-mail's count and named screens stand, whether the new number parks more screens or none. Each parked screen still gets its own `parked` e-mail and 30 days;
  - `ended`, with a new 30 days, at every end.

  No screen is held or parked without its own e-mail. An ending or `ended` e-mail that went between two staff commands is corrected by a `renewed` e-mail only when cover then runs past the mark. Otherwise the next ending warning is the first e-mail with the true last day.

  Three staff paths still name the first licence after a trial "has been renewed", not "is in place":
  - a licence `--from` today, then the trial `--now`;
  - a trial ended or set back with cover running on, for example shortened with `--until` and a licence starting at its new end;
  - a licence on file after a trial, voided and granted again.

  These are words only. Staff get the copy of every `ended` (section 4.3). Staff grant before they end, and tell the customer of these changes themselves (runbook). The portal shows the true last day and screens throughout.

  It states the screens from the old end, which for a licence that ran its term is the first instant of the day after its last day, or from now when the old end has passed: an organisation renewed after its licence ended, or a licence ended with `--now` whose `ended` e-mail went, where the old end is the moment it was ended, so the day is today.

  When no licence on file ends at the old end any more, because staff ended it early, voided it, set it back or moved its last day later, the latest licence end on file before the old end takes its place: the screens are stated from that end, or from now when it has passed. After a trial or licence is ended with `--now` and replaced, that is today, unless another licence on file ends between the early end and the old end; then it is that licence's end. A licence whose last day is moved later is stated from today, or from the end of the licence before it when that is still to come; with no earlier licence on file it keeps the day after its old last day. The day is never later than the day after the old end and never before today (22 Dec 2026, decision 25).

  A renewal made before any notice is shown in the portal only. Its words have four forms (2026-12-22, decision 23, 2b; texts in 4.6): a licence renewed before its end, or, with "Everything works again.", after cover had lapsed at it or the `ended` e-mail about it was handed over; a licence that follows a trial, "is in place"; and a trial whose last day staff move later, "has been extended". The e-mail tells them apart from the last end it e-mailed about: a trial's form when the cover now is a trial's, "in place" when the licence that ended there was a trial (`apps/api/src/licence-notice-texts.ts`). When no licence ends there any more, the parts of the e-mail use different ends. The date uses the latest licence end on file before the old end, as above. The subject and "Everything works again." use that end only when cover stopped there and every notice about the old end went before it, for a licence as well as a trial; otherwise they use the old end (2026-12-22, decisions 24 and 25). A licence recorded on the day after the old last day, from that day, leaves no gap in the dates, though the contacts read at 09:00 that the licence has ended; once the `ended` e-mail about the old end was handed over, the `renewed` e-mail therefore adds "Everything works again." also with no gap (2026-12-24, quality round item 7). Not covered, and left so: a licence ended early after a warning about its later end went, or an announced renewal voided so the old licence runs out, and then a new licence from that same day; staff write to that customer (runbook). The Licence page has no notice's `about`, so it works out the notice's name from the licences on file today (`renewalKindOf`, `packages/domain/src/licence-notices.ts`).

  **Accepted for good** (22 Dec 2026, decision 25): when the notice job runs between `licence-grant --from` today and the trial's `licence-end --now`, the "is in place" e-mail goes while the trial still runs and names the day after the trial's last day. It was true when sent, and no e-mail follows. The same holds for the runbook's "Fewer screens, from now" order for a paid licence: `licence-grant` with the new number, then `licence-end --now` on the old one. Its e-mail names the day after the end last e-mailed about.

  **Accepted for good** (23 Dec 2026, decision 25): "Everything works again." follows the real end whenever the `renewed` e-mail goes, so one staff path says it late. Cover lapses after an e-mail about a later end, the old end, went: a licence ended early or set back, or an announced renewal voided so the old licence runs out. Cover comes back on a licence whose last day is on or before the old end, a new one or one already on file, so no `renewed` e-mail goes. Later staff move that last day past the old end with `licence-end --until`. The `renewed` e-mail then states the screens from today and adds "Everything works again.", months after the lapse if need be. It is the first e-mail since the lapse to say so. It does not add it once a notice about the old end went after cover stopped, for example the returning licence's own first ending warning when it ends on the old end (60 days before, or 7 days before for a licence shorter than 60 days). No licence or notice row shows that a last day was moved; the `org.licence_end` audit rows do, and the e-mail does not read them. A rule on how long ago cover came back would take the sentence from a renewal whose e-mail is handed over late. A trial does the same (decision 24). A licence followed by a new licence gets the sentence only if cover lapsed again, or the `ended` e-mail about the old end was handed over. Words only: no screen is held or parked by it, and the runbook step of decision 25 (slice E9) has staff write to the customer at each of these steps.
- **A trial** uses "trial" in its e-mails, and after a trial they say "until a licence starts" and ask "Ask TINNOX for a licence.", the banner's trial words (2026-12-22, decision 23, 2a). A paid licence starts the day after a trial, so cover continues: no `ended` goes, and a trial whose `ending_*` was sent gets `renewed`. An ended trial is locked, cannot be voided after use, and is held by the same rule (shared decisions 1 and 2).
- **A second lapse starts again** with a new `lockedSince`, a new `ended` and a new 30 days.
- **Try-out gets nothing.**
- **Readings where this section was silent** (Michael, 2026-12-21, points 1 to 5, "Take all twelve"; E1 built them):
  - an `ended` e-mail for a licence staff ended before 09:00 goes at 09:00 the same day, the first 09:00 after the end;
  - a screen first found parked overnight gets its `parked` e-mail at 09:00, not in the night, and its 30 days count from that e-mail; so does one tried again, for example after a lock (2026-12-24);
  - a missed day of `parked_hold_7` and `parked_held` is caught up the next day, as for the other notices;
  - a renewal whose new licence itself ends within 7 days sends both `renewed` and the ending notice;
  - one gap is accepted for now: only 3 days' warning of a second drop 3 days after the first, because the design warns only of the next fall. The other gap of these readings, no `renewed` e-mail for a renewal to a date before the old end after its 60-day warning went out, is accepted for good (decision 25, under `renewed` above).

### 4.3 TINNOX staff (shared decision 7, DECIDED)

`LICENCE_STAFF_EMAILS` (at most 20 addresses) is the one staff list for every licence matter. _Note, 2026-12-28: the payment phase, built and not released, sends it three more e-mails, about a paid Stripe invoice that wrote no licence: refused, of a customer linked to no organisation, or without an offer id._ This phase sends it:

1. a copy of every `ended`, `held` and `parked_held` e-mail, one line per organisation. It opens "These licence notices were handed to our mail provider, each for at least one confirmed licence contact:", and an `ended` line reads "'licence or trial has ended' e-mail sent" (2026-12-22, decision 23, point 4); _Note, 2026-12-28: once the `STRIPE_` settings are set, this e-mail also has a line for the first "ends" warning about an end, which reminds staff to send the next invoice (payment phase, built and not released; `licence-stripe-design.md`, section 9). Its words are DECIDED by Michael, "Take all thirteen", 2026-12-28._
2. an e-mail for every emergency message sent while not active or to a parked screen (section 7);
3. failed sends: an e-mail when a notice is still not recorded after its second attempt, once; a daily reminder of parked screens (`parked_hold_7`, `parked_held`) when it went unsent two Sydney days running, once per run of failing days (2026-12-21, E5a review point 2) (section 5.2). It ends "The API log says why each send or record failed. The next attempt is a day later." (Michael, 25 December 2026, "Accept all four"; this replaces a sentence of decision 23, which spoke of failed sends only);
4. the daily list (section 4.4).

**One e-mail per run** (2026-12-21, E5b point 3): one copies e-mail and one stuck-notice e-mail per run, with a line per organisation and notice. A staff e-mail may name several organisations and goes only to the staff list. When a staff e-mail is refused, the log names the organisation ids on it (ids only).

**Each staff e-mail is tried at most once** (2026-12-21, E5b point 1): the copies e-mail, the stuck-notice e-mail and the daily list, each in the run that found it, and the e-mail of each limited emergency message, right after the message commits (2026-12-22, decision 21 point 1; section 7). A refusal is logged; for the emergency e-mail the line gives the organisation's id, the message's id and the error code (decision 21 point 2). A stop between an emergency message's commit and its staff e-mail loses that e-mail, and nothing is logged. A stop before the send loses that run's staff e-mail, and a stop between recording the day's list and sending it loses that day's list. The next day's list names any organisation still unreachable. A lost copy or stuck-notice e-mail does not come back. Accepted gap: a `held` or `parked_held` e-mail that keeps failing is told to staff once only.

**In production the notice job may not send while the list is empty.** The API logs an error at start, and `alerts:once` exits non-zero. With no new notices there are no new holds; a hold already announced still starts on its day. Elsewhere the job runs and logs the empty list once a day.

**The job always closes parked notices, even when it may not send** (2026-12-21, E5a review point 6): with no mailer, in production with an empty staff list, or when it cannot sign in to the mail server (section 5.2; 2026-12-24), it still runs over every organisation and closes the `parked` rows of screens no longer parked. Then it claims nothing, sends nothing and issues no links. The API's main loop runs the job even without a mailer, so it closes these rows there. `alerts:once` with no mail server runs the licence job close-only, then exits 1 as before; in production with no staff list it also logs that error. The display alert check still does not run without a mail server. With a mail server the order stays alert check, then licence job, and every exit code stays as before (2026-12-21, E5b point 9), but for the sign-in that fails: it exits 1, also when nothing was due (2026-12-24).

### 4.4 The daily list of organisations nobody can warn

Once a day from 09:00 Sydney, staff normally get one e-mail with a line for each organisation that:

- is locked, or has a parked screen, and has no confirmed contact, from the first day: the list works out from the rules what is due, since the job claims no notice for such an organisation (section 5.2; 2026-12-21, E5a point 2); or
- is locked, or has a parked screen, and whose `ended` or `parked` notice has not been handed over for a confirmed contact within a day of being due; or
- is active, ends or drops within 60 days, and has no confirmed contact.

Each line names the organisation, its id and why: no contact, none confirmed, three links unanswered, or not handed over. "Three links unanswered" is given once every contact's third link has expired, and "none confirmed" before that. The list opens "No licence notice can reach these organisations. That starts no hold, and it stops none already announced:" (2026-12-22, decision 23, point 4). An organisation the notice job could not finish gets a line with its id alone and "not checked: the notice job failed for this organisation" (2026-12-21, E5a review point 7). An organisation with a licence and no contact at all is named every day, whether its last contact was removed on request or none was ever recorded (section 3.1; 2026-12-21, E5b point 4). Each organisation listed gets a record of kind `unreachable` for that day, with its audit row.

The list is made by the first full run from 09:00 that reaches every organisation, has anyone to name and finds no `unreachable` record about the day: it records each organisation named, in that organisation's own change, before the list is sent, so a later run that day, or a second runner, finds the day's records and sends no second list. An organisation that comes onto the list after it was sent waits for the next day's. The run that makes the list checks every organisation itself, so one the job failed for earlier that day is named only if it fails again then. An organisation whose late notice is handed over and recorded in the run that makes the list is not named. A run that cannot sign in to the mail server (section 5.2) makes no list; the next run that can does. The one exception (2026-12-21, E5b point 7): if the day's list named only organisations the job cannot read, a later run cannot see that it went, and a second, short list can follow the same day; no organisation is named twice in a day.

The list is tried once, in the run that makes it (2026-12-21, E5b point 1, section 4.3): a stop between recording the day's list and sending it loses that day's list, and the next day's list names any organisation still unreachable.

### 4.5 What a notice contains, and never contains

- **Plain text.** The subject is fixed text. Customer text (the organisation's and screens' names) goes only on labelled lines in the body (`apps/api/src/emergency-mail.ts:52-60`).
- **It contains** the organisation's name, the last day in Sydney time, the screens licensed, the hold day where there is one, a link to the Licence page, and TINNOX's contact line (item 44; its shape and place are in the next point).
- **TINNOX's contact line** (2026-12-22, decision 23, point 1) is a line of its own, "Contact TINNOX: ⟨contact line⟩", with no full stop, in every customer e-mail directly under "Licence details: ⟨portal⟩/licence" and above the footer, in the confirmation e-mail above its footer, and on the Licence page for Owners and Admins. Its value is one constant, `LICENCE_CONTACT_LINE` (`packages/contracts/src/licence.ts`), `support@tinnox.com.au` (Michael, 2026-12-26: "make it support@tinnox.com.au for now"); a guard test (`packages/contracts/src/licence-contact-line.test.ts`) refuses a placeholder. The sentence that held it is now "To renew, ask TINNOX.", after a trial "Ask TINNOX for a licence.".
- **A customer who pays through Stripe** (2026-12-28, the Stripe design's section 8.2; words DECIDED by Michael, "Take all ten", 2026-12-27). When paying the next invoice of an open offer continues or restarts the licence, one of these sentences stands in the place of "To renew, ask TINNOX." or "Ask TINNOX for a licence.":
  - `ending_60` and `ending_7`: "To renew, pay the invoice for the next month. Stripe will send it for TINNOX in the next few days.";
  - `ending_14`, and `ending_1` of a licence: "To renew, pay the invoice for the next month. Stripe sends it for TINNOX. If you have not received it, ask TINNOX.";
  - `ending_3` and `ending_1` of a trial: "To keep going, pay the invoice from TINNOX. Stripe sends it. If you have not received it, ask TINNOX.";
  - `ended`, `hold_7`, `hold_1` and `held`: "Pay the invoice from TINNOX. Stripe sends it. If you have not received it, or have already paid it, ask TINNOX."

  They say "the next year" when the invoice buys a year, whatever the licence that ends was. A licence on file that starts later is named instead, as before (4.6), and when it starts on or before the hold day the e-mail still asks TINNOX. Every other word of these e-mails is the same, and without such an offer the whole e-mail is.
- **It never contains** a price, a request reference, a staff id, the licence's reason, an offer's terms or purchase order number, an id of Stripe's, or anything of another organisation.
- **The organisation's name** is only on the "Organisation:" line at the top; screens go on their own "Screen:" lines (2026-12-21, E5b point 10). A web address in a screen's name is broken up, so that it is no link: "https://pay.example" is printed as "https: //pay. example".
- **The footer:** "You receive this because TINNOX has this address as a licence contact of the organisation named above. To change it, ask TINNOX." (2026-12-21, E5b point 10).

### 4.6 The texts (final: items 44 and 45, 2026-12-22, decision 23)

These were drafts until Michael's yes of 2026-12-22 ("Take all seven", decision 23); the words below are final, as built in `apps/api/src/licence-notice-texts.ts`. Every e-mail ends with the link, the contact line and the footer, as in `ending_N`; the others show the body only. A customer whose next Stripe invoice renews the licence reads a sentence of section 4.5 in the place of the one that asks TINNOX (2026-12-28).

`ending_N`:

```
Subject: Your TINNOX CMS licence ends in 14 days

Organisation: ⟨name⟩
Last day of the licence: Friday 30 June 2028 (Sydney time)
Screens licensed: 120

After that day nothing can be changed in TINNOX CMS until the licence is renewed. Screens keep playing for at least 30 days after we e-mail that it has ended.
To renew, ask TINNOX.

Licence details: ⟨portal⟩/licence
Contact TINNOX: ⟨contact line⟩

You receive this because TINNOX has this address as a licence contact of the organisation named above. To change it, ask TINNOX.
```

After a trial (decision 23, 2a), the subject and last-day line say "trial", and: "After that day nothing can be changed in TINNOX CMS until a licence starts. Screens keep playing for at least 30 days after we e-mail that it has ended." then "Ask TINNOX for a licence.".

`ended`:

```
Subject: Your TINNOX CMS licence has ended

Organisation: ⟨name⟩
Last day of the licence: Friday 30 June 2028 (Sydney time)

TINNOX CMS is now read-only: you can look and remove, but not add, change, upload, pair or publish.
Screens keep playing what they show until Monday 31 July 2028.
From Tuesday 1 August 2028 they show a holding screen ("Screen paused") until the licence is renewed.
Renewing brings back every screen the licence covers within minutes. Nothing needs to be paired or published again.
To renew, ask TINNOX.
```

After a trial (decision 23, 2a): "From ⟨H⟩ they show a holding screen ("Screen paused") until a licence starts.", "When a licence starts, every screen it covers comes back within minutes. Nothing needs to be paired or published again." and "Ask TINNOX for a licence.".

While a `parked` e-mail that was handed over is still open, one more line follows "From ⟨H⟩ …", after a licence and after a trial: "Days without a licence do not count towards the 30 days of a parked screen." (2026-12-24; section 6.10).

`hold_7` and `hold_1` (subject "Your TINNOX CMS screens will show a holding screen in ⟨N⟩ days", "… tomorrow", or "… show a holding screen from today"; the real days to `H`):

```
From Tuesday 1 August 2028 your screens show a holding screen ("Screen paused") until the licence is renewed.
Renewing brings back every screen the licence covers within minutes.
To renew, ask TINNOX.
```

After a trial: "… until a licence starts.", "When a licence starts, every screen it covers comes back within minutes." and "Ask TINNOX for a licence.".

`held` (subject "Your TINNOX CMS screens now show a holding screen"; the real hold day, also when caught up): "Since ⟨H⟩ your screens show a holding screen. Renewing brings back every screen the licence covers within minutes." then "To renew, ask TINNOX."; after a trial "Since ⟨H⟩ your screens show a holding screen. When a licence starts, every screen it covers comes back within minutes." then "Ask TINNOX for a licence.".

**A licence on file** (decision 23, 2c). The ending e-mail, when a licence on file starts after the last day, says "The next licence starts on ⟨Tuesday 1 August 2028⟩." in place of "To renew, ask TINNOX." (a trial's: "A licence starts on ⟨…⟩." in place of "Ask TINNOX for a licence."). The `ended`, `hold_7`, `hold_1` and `held` e-mails do the same, "The next licence starts on ⟨…⟩.", when it starts after the hold day. A void licence is never named. **Accepted for good** (2026-12-22, decision 23, 6e): when the licence on file starts on or before the hold day, the `ended`, `hold_7` and `hold_1` e-mails still name the hold day and say "To renew, ask TINNOX.".

`drop`:

```
From Friday 3 March 2028 (Sydney time) this organisation has 20 screen licences, and 25 screens are connected. If nothing changes, 5 screens will be parked from that day:
Screen: Front window
Screen: Lobby
Screen: Bar
Screen: Stairs
Screen: Rear door

A parked screen keeps playing what it has but receives nothing new, and 30 days after we e-mail that it is parked it shows a holding screen.
To keep them, ask TINNOX for more licences, or disconnect screens you no longer need.
```

`parked`:

```
These screens are now parked. They keep playing what they have but receive nothing new:
Screen: ⟨name⟩
Screen: ⟨name⟩

From ⟨H⟩ each shows a holding screen ("Screen paused"), unless licences are added or other screens are disconnected.
```

`parked_hold_7` (subject "Parked TINNOX CMS screens will show a holding screen in ⟨N⟩ days" or "… tomorrow") opens "These parked screens show a holding screen ("Screen paused") from the day given, unless licences are added or other screens are disconnected."; `parked_held` (subject "Parked TINNOX CMS screens now show a holding screen") opens "These parked screens show a holding screen.". Both group the screens by hold day, under a "From ⟨H⟩:" line (`parked_hold_7`) or a "Since ⟨H⟩:" line (`parked_held`), each screen on its own "Screen:" line, and end "Adding licences or disconnecting other screens brings them back within minutes.". The e-mails that announce a hold day quote the holding screen's heading, from `HOLDING_HEADING` (`packages/domain/src/holding.ts`); the two "held" e-mails and `drop` do not (decision 23, 2d). A screen whose name could not be read is "Screen: a screen whose name could not be read".

`renewed` (decision 23, 2b):

- a licence renewed: subject "Your TINNOX CMS licence has been renewed", body "Your licence now runs until ⟨last day⟩, with ⟨N⟩ screens from ⟨day⟩.", and "Everything works again." after it only when cover had lapsed at the old end, or at the real end of a licence ended early (section 4.2), whenever the e-mail goes; while a screen is parked, it says "Everything works again, except the screens that are parked." instead (2026-12-24);
- a licence that follows a trial: subject "Your TINNOX CMS licence is in place", the same body, with "Everything works again.", or its form for parked screens, only when cover had lapsed at the trial's end; on the Licence page "Licence in place";
- a trial whose last day staff move later: subject "Your TINNOX CMS trial has been extended", body "Your trial now runs until ⟨last day⟩." and nothing more (only a running trial can be moved later); on the Licence page "Trial extended".

**Accepted for good** (2026-12-22, decision 23): "your screens show a holding screen" is said also of a screen with nothing published, which is never held, and a parked e-mail may name such a screen (6f). "Everything works again." was accepted too as loose when a renewal leaves some screens parked, because a new `parked` e-mail followed. Since 2026-12-24 none follows for a screen that keeps its row (section 6.10), so the e-mail names the exception.

## 5. Tried once a day at most, recorded and audited

### 5.1 The table `licence_notice`

A tenant table, with forced row-level security and the tenant policy.

| Column | Meaning |
|---|---|
| `id`, `org_id` | |
| `kind` | The closed list of sections 4.2, 4.4 and 6.10 |
| `display_id` | Set only for `parked`: the screen. A foreign key to `display` |
| `about` | The instant the notice is about (4.2). For `parked`, when the job first saw the screen parked. For per-day kinds (`unreachable`, `parked_hold_7`, `parked_held`), 00:00 Sydney of the day |
| `first_attempt_at`, `last_attempt_at`, `attempts` | Each attempt, recorded before sending |
| `sent_at`, `recipients` | When our provider took the message for the first confirmed contact (for staff-only kinds, the first staff address), by the job's clock, and how many it took, at least one (2026-12-24). Null until then |
| `closed_at` | Set only for `parked`: when the job saw the screen no longer parked |

- `UNIQUE NULLS NOT DISTINCT (org_id, kind, about, display_id)`, and a partial unique index on `(org_id, display_id)` allowing one open `parked` row per screen (`closed_at IS NULL`). It is on both columns so that another organisation's screen id answers as an unknown id does (AGENTS.md section 2; 2026-12-21, point 10).
- `tinnox_app` has `SELECT`, a column-level `INSERT` on `org_id`, `kind`, `display_id`, `about`, `first_attempt_at`, `last_attempt_at` and `attempts` only, and `UPDATE` on `last_attempt_at`, `attempts`, `sent_at`, `recipients` and `closed_at`. No `DELETE`. A notice is marked sent only by the later "sent" step (2026-12-21, point 8).
- **Time order** (2026-12-21, point 9): `CHECK (sent_at >= first_attempt_at)` and `CHECK (last_attempt_at >= first_attempt_at)`; the guard also lets `last_attempt_at` only move forward, so a fault cannot move it back to pass the job's own once-a-day test early (the job's clock still holds the 24 hours).
- **A guard trigger** keeps the hold's facts still:
  - `kind`, `display_id`, `about`, `org_id` and `first_attempt_at` never change;
  - `attempts` only grows;
  - `sent_at`, `recipients` and `closed_at` are set once, and `closed_at` never before `sent_at` or `first_attempt_at`.
- It holds no address and no text.
- **Its readers**, which the header of 0035 names, are the notice job, the hold, the screen status view (`apps/api/src/display-state.ts`), the session's hold day, and the Licence page's list through the session's notices sent (section 6.6; `apps/api/src/licence.ts`).

### 5.2 The job, `apps/api/src/licence-notices.ts`

It runs every 15 minutes from the API's main loop and once per `alerts:once`, under its own session lock, `licence_notices`. In production it may not send while `LICENCE_STAFF_EMAILS` is empty (section 4.3).

**Each run that may send first checks that it can sign in to the mail server** (2026-12-24, quality round item 4). If it cannot within 30 seconds, or the server offers no sign-in though one is set, the run goes as with no mailer: it claims nothing, sends nothing and issues no links, and still closes parked rows. It logs an error with the error code on every such run, and the next run, 15 minutes later, tries again; `alerts:once` exits 1. So an outage uses up no notice's attempt of the day and no contact's link. Two faults it does not see: a server that fails in the middle of a run, and a provider that takes the sign-in but refuses our sender (the go-live steps of the runbook, section 8.5).

For each organisation of `sec.display_alert_orgs()`:

1. **Decide**, in one `readOrg`: read its licences, notices, contacts and, when it is over its limit, its parked screens (the parked-screens phase's rule). Compute the due notices, the confirmation links, and the `parked` rows to open and close.
2. **Claim**, in one change of the job:
   - insert each due row, or add an attempt to an unsent row whose last attempt is at least 24 hours old;
   - close the `parked` rows of screens no longer parked, or deleted, only while the organisation is active (section 6.10);
   - each with an `org.licence_notice` audit row (`step: attempt` or `closed`).
3. **Send** after that commit. Confirmed contacts are read again just before each message (RES-82's pattern). A refusal, or a message the server has not taken within 60 seconds, is logged with the contact's id and its error code, never the address.
4. **Record "sent"**, in one more change: `sent_at` and `recipients` where still null, audited (`step: sent`). `sent_at` is the hand-over time: the clock read right after the first accepted address, or the run's start if that is later (section 4.1; 2026-12-21, E5a review point 1).

What that gives:

- **At most one attempt per notice per day.** A failure in step 3 or 4, or a claim whose `COMMIT` was not confirmed, means the next try is a day later.
- **Two reminders get a single try**: the one on the last day (`ending_1`) and the one a day before the holding screen (`hold_1`), because a day later the next notice has taken their place. Staff are not told when it is refused (the log has it). No hold rests on either (left as it is, 2026-12-24).
- **A late record makes a late hold, never an early one.**
- **Staff hear of a stuck notice**: when a notice is still not recorded after its second attempt, once; a daily reminder of parked screens (`parked_hold_7`, `parked_held`) when it went unsent two Sydney days running, once per run of failing days (2026-12-21, E5a review point 2). The row of these two kinds is about its day, so it never has a second attempt: in the run of a day's attempt that is not recorded, staff hear when the kind was also unsent the day before and was not unsent the day before that (`isStuckNotice` in `packages/domain`). The e-mail is tried in that run only.
- **One e-mail per run** for staff's copies and one for the stuck notices, each with a line per organisation and notice, tried once and sent only to the staff list; a refused one is logged with the organisation ids on it, ids only (2026-12-21, E5b points 1 and 3; section 4.3).
- **With no mailer, or (in production) no staff list**, the job claims nothing, sends nothing and issues no links, and still closes the `parked` rows of screens no longer parked, the close in the same one change as step 2 (2026-12-21, E5a review point 6).
- **The API's log shows that the job runs** (2026-12-24, quality round item 6): it logs a run's result when the run did or failed something, and once each Sydney day also when every count is 0. A failed run does not stand for its day, so the next quiet run shows that the job works again. A day with no line is a day no run ended. At start it logs that licence notices are off when there is no mail server.
- **The run's result names the organisations it could not finish** (2026-12-21, E5a review point 7): the ids from both failure paths, a step that threw for the organisation and a claims change that rolled back or was not confirmed, for staff's daily list (section 4.4).
- **No confirmed contact, no contact notice claimed** (2026-12-21, E5a point 2). Nothing is lost: the hold, catch-up and parked-screen rules read only sent notices. A contact who confirms later gets the current notice at the next run, and an unsent row left from when a contact existed takes its next attempt at the first run after the confirmation that is at least 24 hours after its last. The job still closes the organisation's `parked` rows and still issues its contacts' links, and staff's daily list names the organisation (section 4.4).

### 5.3 The cross-organisation reads

- **The organisation list.** The job reuses `sec.display_alert_orgs()`, with its register reason widened (item 21). `apps/api/src/licence-notices.ts` joins `UNSCOPED_HELPER_FILES` with the reason "not before the organisation is known, but across all of them: poolAsTx for displayAlertOrgs, the list of organisations the licence notice job then enters one by one with readOrg and changeAsJob (docs/licence-email-phase-design.md sections 5.2 and 5.3, item 21)" (2026-12-21, E5a point 1). The function lists every organisation, so 0014's shortcut of narrowing it to organisations with paired screens can no longer be taken as written (SH-48).
- **The confirmation link** needs `sec.licence_contact_by_token_hash(bytea)`, with `tinnox_definer` `SELECT` on four `licence_contact` columns. It is justified as the alert link's function is: no session, ids only (item 22).
- **Parked screens.** The job and the player routes use the parked-screens phase's function and rule (0028). This phase adds no new read for them.

### 5.4 Audit (names under `org.licence_*`, shared decision 11, DECIDED)

| Action | Actor | Written by | Closed detail |
|---|---|---|---|
| `org.licence_notice` | `system` | The job: each claim, close and "sent" | `{ kind, about, displayId?, step: 'attempt' \| 'sent' \| 'closed', attempt, recipients? }`; no `recipients` for `unreachable` |
| `org.licence_contact_set` | `system` | The staff tool | `{ before, after, requestRef, confirmedWith, executedBy }`, where `before` and `after` are counts |
| `org.licence_contact_confirm_issued` | `system` | The job, storing a link's hash | `{ contactId, link: 1..3 }` |
| `org.licence_contact_confirm` | `anonymous` | The confirmation route | `{ contactId }` |

- No detail holds an address, a token or a link.
- **The activity log's words for the confirmation entries** (2026-12-21, E4 points 2 and 3):
  - `org.licence_contact_confirm`: done, "Licence contact confirmed from its link"; attempt, "Licence contact confirmation". The log knows the link was used, not who used it. The attempt words are required by the code and never shown, since a dead link writes no entry.
  - `org.licence_contact_confirm_issued`: done, "Licence contact confirmation link issued"; attempt, "Issuing a licence contact confirmation link". "Issued", not "sent": the row commits before the e-mail goes out, and a send can fail.
- **The activity log's words for `org.licence_contact_set`** (2026-12-21, slice E3 point 5): done, "Licence contacts changed by TINNOX"; attempt, "Changing the licence contacts". When the list is emptied (`after = 0`), the done text reads "All licence contacts removed by TINNOX". There is no "on request" and no consequence in the customer's log. Editors and Viewers do not see the entry, as now.
- **The activity log's words for `org.licence_notice`** (2026-12-21, E5a point 3), by `detail.step`: `attempt`, "Licence notice due: sending recorded"; `sent`, "Licence notice sent to N licence contacts" ("1 licence contact" for one); `closed`, "Parked-screen notice closed: screen no longer parked". The fallback is "Licence notice recorded", and the attempt words, never shown, "Recording a licence notice". The text never prints the days of the notice's kind: a caught-up notice's e-mail gives the real number, which can differ. Staff's daily list record, kind `unreachable`, has its own words (2026-12-21, E5b point 8): `attempt`, "Licence notices to check: listed for TINNOX"; `sent`, "Licence notices to check: list sent to TINNOX". They are true for every reason the record is written ("not checked" and a failed "sent" record included) and name no fault and no consequence. The entry shows no number: the audit detail of this record leaves out `recipients`, the staff-address count, which the table keeps. Owners and Admins of a listed organisation see two such lines a day while it is listed; the Audit page's Detail column still shows "unreachable". A parked screen's entry names its screen under the sentence on the dashboard ("Screen: ⟨name⟩"), as a related item, never as the subject, so the decided sentences stay as they are.
- Nothing is written when a hold starts.
- The day of a hold rests on audited facts: the licence's end or the parked row's opening, the notice's "sent", the contact's confirmation, and anything that ends it.

## 6. The holding screen

### 6.1 When a screen is held

A screen is held when holds are not switched off (section 6.9) and either:

- **(A) its organisation is held:**
  - the organisation is `locked`;
  - the `ended` notice about this `lockedSince` has a `sent_at`;
  - `now` is at or after `H`: 05:00 Sydney on the 31st day after the Sydney date of that `sent_at`;
- **or (B) the screen itself is held** (section 6.10):
  - the organisation is active;
  - the screen is parked now;
  - its open `parked` row has a `sent_at`;
  - `now` is at or after its own `H`, worked out the same way, then moved later by the days without a licence (section 6.10).

So a customer always has at least 30 full days from the e-mail. The hour is 05:00 so that the hold day has begun everywhere in Australia when the hold starts. "The day before" in the e-mail and the banner is the calendar day before the hold day. Try-out is never held. `holdFromOf` and `HOLD_AFTER_NOTICE_DAYS = 30` are pure. Every screen of a held organisation that has something published is held. A screen with nothing published is never held: it keeps its own "Waiting for content" slate, since no manifest could bring it back from the holding screen, and the portal shows "nothing published" (2026-12-22, E6 point 4).

Once the `ended` or `parked` e-mail has gone to a confirmed contact, the 30 days run and the hold starts on its day, even if the contacts are later removed or replaced: no new notices; a hold already announced still starts on its day (2026-12-22, E6 point 3).

### 6.2 What it shows (items 9 and 45)

- The heading **"Screen paused"** and the line **"The owner can turn it back on."** (final: 2026-12-22, decision 23; the look was approved under item 9).
- No word about payment, licence or account. No organisation name, phone number or large brand.
- White on dark slate blue (`#1e2a3a`). Nothing moves or flashes.
- The screen's own canvas, content rectangle, rotation, time zone and working hours.

### 6.3 How it is built: the holding manifest

**The manifest.** `holdingManifest(display)`, a pure function in `packages/domain`, builds a manifest v3 from the screen's row (`DISPLAY_PLAN_COLUMNS`, `apps/api/src/publishing.ts:98-102`):

- `transition: cut`, `shuffle: false`, `muted: true`;
- one app item: `{ kind: "app", appId: HOLDING_APP_ID, durationMs: 60000, content: { type: "text", settings: { heading, body, textColour, backgroundColour } } }`;
- a fixed `createdAt` per holding version (if the words ever change, keep it or take another past instant: a date ahead of a player's clock makes that player ignore the working hours).

**Its id.** The SHA-256 of `tinnox-holding/1`, the display id and the canonical JSON of the manifest without its id, cut to 128 bits as an RFC 9562 version 8 UUID. That gives:

- the same id for the same content, so 304 keeps working;
- a new id for any change;
- a different id per screen, never equal to a stored publication's version 4 id;
- nothing to store.

Whether every UUID check accepts version 8 is **unverified pending runtime** on the player (bench Pi); slice E1's first test holds it on the server. A version 4 layout is no longer a fallback: the heartbeat takes a holding id by its version 8 form (2026-12-22, E6 point 2), so any other layout is a question for Michael.

### 6.4 The manifest route

`GET /player/manifest` (`player.ts:507-545`), in its existing `readOrg` with the device's organisation:

1. Read the stored publication. With none, answer 204 as today, held or not (section 6.1, 2026-12-22, E6 point 4).
2. Read the licence rows, the `ended` notice of the current lock, and this screen's open `parked` row (one query).
3. If (A) holds, or the screen's `parked` row has passed its `H`, confirm the rest of the rule. For (B), that means checking that the screen is still parked now through the parked-screens rule; this extra read happens only when such a row exists. Then answer the holding manifest, with the holding id as ETag and in the `If-None-Match` check.
4. Otherwise answer the stored publication, exactly as today.

There is no new source of an organisation id, and no new refusal.

### 6.5 The heartbeat

`POST /player/heartbeat` (`player.ts:720-925`) changes in three places:

1. It **accepts** a version 8 id that is no publication of the screen: it is taken as a holding id and stored as none (2026-12-22, E6 point 2). The version is read from the id's version nibble and variant. An unknown id of any other form, versions 1 and 7 and the nil id included, is still refused `409`. The id is judged by its form alone, so the answer is the same whether it is this screen's holding id, an outdated one, another screen's or another organisation's, or nobody's; it is kept only in the screen's own 24-hour heartbeat log.
2. It **stores** `NULL` in place of every such id, in every field of the report (downloaded, active, errors), with the item index, and no staging of one.
3. It **names** the holding id as `desiredPublicationId` while the screen is held and has something published, decided by the same rule as the manifest route. The screen's row is read only then.

A version 8 id is accepted whether or not the screen is held now, so a player still drawing an outdated holding screen after a renewal, an edit or a release keeps reporting. Copied players (phase 4) counts these reports too and does not rely on a refusal. A fault in the hold rule (2026-12-24) does not stop the report: it is logged, and the screen is answered as not held, with its emergency message; an error of the database in that read does stop it. `LICENCE_HOLDS_OFF` (section 6.9) is the way out of both, because nothing of the hold is read then.

### 6.6 What the portal shows

The words are in the banner table (section 15). The data:

- **Screen status.** A new summary, `held` ("Holding screen since 1 August"), decided after not paired and not reporting in `buildDeliveryStatusView` (`packages/domain/src/delivery-state.ts`; 2026-12-22, E6 point 1):
  - a screen with no player reads "Not paired";
  - a paired player that has never reported reads "Waiting for player" or "Nothing pushed";
  - a player that has stopped reporting reads "Not reporting";
  - a held screen whose player is reporting reads "Holding screen", also when the player reports an error. Its explanation is "TINNOX sends this screen a holding screen instead of its content." (final: 2026-12-22, decision 23).

  A held screen that is not reporting keeps its hold day: the view's `holdFrom` is set and not after `asOf` exactly when the screen is held, whatever its summary. E8 shows the "Held" badge beside "Not reporting", "Waiting for player" or "Not paired", with the sentence "A player paired to this screen gets a holding screen instead of its content.", which is true beside "Not paired" too (2026-12-22, decision 23, 5b). The organisation's banner comes from the licence, so it says "held" even when every screen is offline. The dashboard's held count means held screens that report. A parked screen also shows "Holding screen from ⟨H⟩" once its `parked` e-mail is sent; **accepted for good** (2026-12-22, decision 23, 6j), that badge has no year: it shows for 31 days at most. Once a parked screen is held, its page gives "Holding screen since ⟨date⟩." and then only "Nothing new can be pushed to it while more screens are connected than licensed.", without the 30-day sentence (decision 23, 5c).
  **Accepted for good** (2026-12-22, decision 23, 6i): a parked screen with nothing published, which is never held, still reads the hold sentence on its page, and the warned, held and parked banner rows and the "Notices sent" list speak of holding screens it never shows.
- **An open tab** moves from warned to held at its next read of the session, and each screen's "Held" badge is judged by that screen view's own `asOf` (`apps/portal/src/lib/licence.ts`).
- **The session summary** (`LicenceSummarySchema`, `packages/contracts/src/licence.ts:257`) gains:
  - `holdFrom` and `held`;
  - for Owners and Admins only, `contacts`: each address and whether it is confirmed;
  - for Owners and Admins only, `notices`: the notices handed over to the contacts, one line per e-mail with its kind, when it was handed over and how many screens a `parked` e-mail named, newest first, at most 50, without staff's daily list (2026-12-22, decision 22, point 2). For Editors and Viewers both keys are absent and neither is read.
- **The Licence page** shows the contacts and the notices sent (kind and date) to Owners and Admins, and to them alone TINNOX's contact line, "Contact TINNOX: ⟨contact line⟩", under the state line of the "This organisation" card, shown when the session carries the contacts (2026-12-22, decision 23, point 1). Editors and Viewers see no contact line: the banner tells Editors that an Owner or an Admin can ask TINNOX. It is a role-dependent sentence for the reviewer (AGENTS.md section 5).
  **Accepted for good** (22 Dec 2026, decision 24): the names of the renewal e-mails under "Notices sent" are worked out when the page is read, from the licences on file then, and are not recorded when the e-mail goes. For an organisation that began with a trial, a name can therefore differ from its e-mail or change later. "Trial extended" reads "Licence in place" once the licence that follows the trial is on file, so "Licence in place" can show twice. "Licence in place" reads "Licence renewed" once a later licence is on file, when its e-mail went after the licence had started. A "has been renewed" e-mail for the first licence after a trial reads "Licence in place" when staff moved that licence's last day later, and a "Licence in place" line reads "Trial extended" while the licence it announced is void and no licence on file runs on from the trial. The date, the e-mail and the activity log do not change. "Trial ending" and "Licence ending" follow the notice: a 3-day warning is only ever a trial's, and a 7-, 14- or 60-day warning never is. The last-day warning is named by the e-mail's rule over the licences that had started when it was sent; only a licence recorded later the same Sydney day with `--from` today can change it. "Trial ended" and "Licence ended" are named from the cover that ended at the last end before the e-mail, which no later licence changes. TINNOX keeps no record of which form a renewal e-mail took. Recording it would need a migration and a grant, and sending it a new session field; neither is taken.
- **The wayfinding sentences about screens.** The portal says in several places that screens go on showing what their last push gave them. While the session says `held`, one sentence stands directly before it: "Your screens are on hold now. What follows is about what they show when the hold ends." Beside closures it stands after the sentence about phones, which is true during a hold too (Michael, 25 December 2026, "Accept all four"). A single parked screen held in an active organisation is not covered.
- **A public page**, `/licence/confirm`, posts a contact's token when its button is pressed.

### 6.7 Coming back, offline screens and the bypass

- **The moment of the change.** An online screen takes the holding screen as it takes any new publication (`docs/player-protocol-v1.md` section 7, step 3). An image, an app or a web page gives way within one poll (15 seconds, up to a fifth longer). A video is never cut: one on air finishes first, so the screen can play its own content past 05:00 until that video ends. With the default limit of 10 minutes (`LIMIT_MAX_VIDEO_DURATION_MS`) that is up to 10 minutes, or about 13 if the video has stalled; a higher limit makes it longer. On a layout with a video in the main zone, every zone waits for it. A screen in the middle of a download changes when that download ends. For that time the portal already reads "Holding screen". On the way back the holding screen gives way as soon as the media is verified. Accepted by Michael, 23 December 2026; no residual.
- **Renewal.** The next poll answers the stored publication. The player kept the customer's files while it showed the holding screen, so it does not download them again. It opens each file once to see that it still plays, one after another, and the holding screen stays until the last one is checked (Michael, 24 December 2026, "Take all thirteen", item 3; **unverified pending runtime** on the bench Pi). A parked screen comes back the same way when licences are added or another screen is disconnected. If other content was published before that poll, the player downloads only what is new, and the holding screen stays until every file is verified. When that does not fit on the player's disk, or its storage reports another error, the player removes the files that the new content does not use and tries again: after about 30 seconds the first time, and after at most 10 minutes when it keeps failing. It removes nothing when the Linux player's supervisor cannot be reached or answers 503, but a call that times out, or a supervisor that restarts between two parts of a download, does cost these files; they are downloaded again if the old content returns first. A file that was stored before this try and does not open or play is removed, once for each file until a publication becomes active or the player's page restarts, and the next try downloads it (one such file for each try). A second hold, a restart during the hold and one holding screen for another change nothing about the files. A reset or a revoked player still removes them all. **Which players download everything again:** one that runs a release from `player-web/0.3.0` to `player-web/0.11.0`, or up to `player-device/0.11.0`, when the hold starts, because these releases remove the files then (a player before 0.3.0 never shows the holding screen and keeps its content); an update during the hold does not bring them back. Nothing reloads a running browser player, so every browser screen is reloaded once, and every Linux player updated, before the first hold. During a hold the server still gives a changed player the files of the publication that was assigned to the screen before the hold (RES-160; accepted in substance with item 38, and in words by Michael on 24 December 2026).
- **By accident.** An offline screen keeps what it shows until it is next online.
- **On purpose: a bypass.** A customer can keep their last content by cutting a player off from TINNOX, or by running a player that ignores the holding manifest (a changed or cached page, or one older than 0.3.0). It gets nothing new. Only a player cut off from TINNOX shows as "Not reporting". A player that ignores the holding screen but keeps reporting reads "Holding screen" while it shows its old content, and the portal does not flag it (2026-12-22, E6 point 1). Its stored report could reveal it; that is left out on purpose and comes back with E8's words only if item 39's query finds such a player. This is recorded in T23 and item 38.

### 6.8 Not in this phase

- A holding picture the customer chooses.
- A new manifest field for a player-drawn slate.
- Closing the public phone map. An organisation's public links keep opening after its licence ends, also during the hold (Michael, 25 December 2026, "Accept all four"; `docs/wayfinding-plan.md` section 6.3).
- Deleting a locked organisation's data, and the 90-day notice; the tool does not exist ("M0 cannot delete an organisation", `docs/security/operations-and-release-checklist.md:271`).

### 6.9 The switch that turns every hold off (item 18)

- `LICENCE_HOLDS_OFF=true`, read at start. It takes effect at the next API restart. While it is on:
  - no screen is held, whether the organisation is held (A) or the screen alone (B);
  - the session's `held` is false;
  - the banner reads as before the hold.
- **Notices keep going**, except `held` and `parked_held`, which wait. **Accepted for good** (2026-12-22, decision 23, 6g and 6h): the `ended`, `hold_7`, `hold_1`, `parked` and `parked_hold_7` e-mails still go and name a hold day, and `drop` still says a parked screen shows a holding screen after 30 days; the portal's "30 days" sentence still shows, and "Holding screen coming" can show under "Notices sent". Telling the portal that holds are off would be a new session field, which needs its own yes.
- **When it is turned back off**, screens past their `H` are held again at the next poll. So staff first choose the day of the release, list the locked customers whose "has ended" staff copy is 31 days old or more on that day and the parked screens whose `H` is that day or earlier, and tell those customers the day their screens will change (runbook, beside `LICENCE_HOLDS_OFF`; 2026-12-24, quality round item 5). The `held` and `parked_held` e-mails that then go still say "Since ⟨H⟩", the day announced; a customer who had one before the switch was turned on gets no second one.
- **For one organisation**, staff write a short licence, as phase 1 allows.
- Starting with it on logs a warning.

### 6.10 Parked screens: their own warning and hold (shared decision 4, DECIDED)

A parked screen is one the parked-screens phase parks: in an active organisation over its limit, the screens added last, as many as it is over. It keeps playing what it has, and publish and push refuse it. This phase adds:

**Notices to contacts**

- **`drop`, 14 days ahead**, names the screens that will be parked (section 4.2).
- **`parked`, one row per screen.** The job opens it the first time it sees the screen parked: `display_id` is the screen, and `about` is when it first saw it.
  - The e-mail is one per organisation per run. It lists every screen newly parked, by name on labelled lines, and gives each screen's hold day.
  - Each screen's row gets its own `sent_at` when that e-mail is handed over.
- **`parked_hold_7`, one per organisation per day.** It lists the screens whose holding screen starts in 7 days.
- **`parked_held`, one per organisation per day.** It lists the screens whose holding screen started today, with a copy to staff.

**The hold.** A screen whose `parked` row was sent shows the holding screen from 05:00 Sydney on the 31st day after that send, for as long as it is still parked and its row is open (section 6.1, B).

**Days without a licence do not count towards the 30 days** (2026-12-24, second quality round, item A). Otherwise a customer who always renews late would get a new 30 days each time and could keep the extra screens playing for good.

- The hold day moves later by the Sydney dates from one licence's end to the next one's start (`parkedHoldFromOf`, `packages/domain`): for each such period that has ended and that began before 05:00 on the hold day, as the periods before it moved it, and only for its days after the hand-over. Staff write no licence into the past, so an ended period keeps its days. The day a licence starts again counts as a day with a licence, whatever the hour, so after a late renewal the time with a licence can be a little under 30 times 24 hours; staff avoid this by granting with `--from` that day, which starts the licence at 00:00 and leaves the hold day as it is.
- For example, e-mailed on day 0, locked from day 12, licensed again from day 33: the hold day is day 52, and the reminder goes on day 45.
- When a reminder went before the hold day moved, a second one goes from 7 days before the new day, unless one has already gone for another screen since then. The day an earlier e-mail named can be too early, never too late.
- A parked screen that is held plays its last publication again while the organisation is locked, until the organisation's own hold day. If it is still parked when a licence counts again, it is held again at its next poll, with no second 'now show a holding screen' e-mail.

**When a screen stops being parked**

- The job closes its row at the next run (at most 15 minutes), when:
  - licences are added;
  - another screen is disconnected;
  - the screen is deleted.
- It closes no row while the organisation is locked. Nothing is parked then and the organisation's own rule (A) applies, and a screen still parked once a licence counts again keeps its row.
- The manifest route checks "parked now" itself, so the screen is released at its next poll, without waiting for the job.
- A screen parked again later gets a new row, a new e-mail and a new 30 days.
- A screen parked again before the job closed its old row keeps that row and its date. It was parked, and its contacts were warned.

**Other rules**

- **A new player for a parked screen** keeps the screen's row, because the display is the same.
- **No notice, no hold.** A parked screen whose row has no `sent_at` is never held, and staff's daily list names the organisation.
- **One open row per screen is unique within the organisation** (`(org_id, display_id)`, section 5.1), so another organisation's screen id gets the answer an id never issued gets.
- **Readings** (2026-12-21, points 2 and 3): a screen first found parked overnight gets its `parked` e-mail at 09:00; a missed day of the two hold e-mails is caught up the next day.
- **Portal.** The Screens list's parked badge (parked-screens design) gains "Holding screen from ⟨H⟩" once the e-mail is sent, and the status `held` once it starts and its player reports (section 6.6). The Screens page's notice for one parked screen that is held reads "⟨C⟩ screens are connected and this organisation has ⟨N screen licences⟩. The screen added last is parked: nothing new can be pushed to it, and it shows a holding screen now. No other screen can be paired." (2026-12-22, decision 23, 5a); the Licence page's notice, which has no held count, and the banner's one-screen parked row keep "it keeps playing what it has" (accepted, decision 23, point 5). **Accepted for good** (2026-12-22, decision 23, 6k): the banner's parked and coming rows and the Screens and Licence pages' notices word the same state differently; they never show together.

## 7. Emergency messages (shared decision 5, DECIDED)

- Line numbers in this section are this branch's, not those of `64ac855` (2026-12-23).
- **Shown on a held screen**, above every zone and slate (finding 9). **Clearing always works.**
- **In try-out, while locked, or when a target is a parked screen:**
  - only severity `emergency`;
  - each message at most 60 minutes long (of `EMERGENCY_DURATIONS_MINUTES`, only 15 and 60);
  - at most 3 such messages in any 24 hours, counted under the existing `emergency_trigger_count` lock, as built on main (`restrictedSentToday`, `apps/api/src/routes/emergency.ts:85-115`; the lock at `:446-451`; the check at `:476-483`).
- **A message to all screens** of an active organisation that has a parked screen is held to these caps, because it reaches that screen. To send a longer message, target the licensed screens.
- **Refusals** are as parked screens built them on main: 409 `licence_restricted`, with a message that names the rule, and an `emergency.trigger` denied row with reason `licence_restricted` (`packages/contracts/src/emergency.ts`, `LICENCE_RESTRICTED_EMERGENCY`; `apps/api/src/licence.ts`, `licenceRestricted`). This phase adds no code and no reason: Michael, 2026-12-20, "Keep what's built".
- **Each message sent** under these caps e-mails `LICENCE_STAFF_EMAILS` after the commit, tried once (section 4.3), with the organisation's name and id, the message's id, why it was limited (in try-out, locked, or it reaches a parked screen), the number of screens (the audit row's, "(all screens)" when it went to every screen), the duration, when it was sent in Sydney time, and the heading; never the body, the sender, the screens' names or the severity (2026-12-22, decision 21 points 3 and 4; `sendEmergencyStaffMail` in `apps/api/src/emergency-mail.ts`). Its words are decision 21's, final with item 45 (2026-12-22, decision 23); the send dialog gains no words (decision 23, point 7). A refused message, a repeat by its Idempotency-Key and a clear send staff nothing, and nothing is e-mailed with no mail server or an empty list.
- **An active organisation's messages to licensed screens are unchanged.**
- **The route's licence rule** is already `route` on main, in the pinned table of `apps/api/src/auth/permissions.ts` (item 27, built by parked screens).
- **The portal's dialog**, as built on main, keeps every severity and length on offer, states the limit (in try-out or locked: "This organisation is read-only, so only an Emergency message of up to 60 minutes may be sent, at most 3 in 24 hours."; for a parked screen: "This message reaches a parked screen, and a parked screen shows only Emergency messages of up to 60 minutes, at most 3 in 24 hours."), marks a parked screen and stops a draft that does not fit at Review (`apps/portal/src/lib/emergency.ts`). E7 adds no dialog words ("Keep what's built", 2026-12-20; decision 21, "For information").
- **So E7 builds only** the staff e-mail after each limited message ("Keep what's built", 2026-12-20).

## 8. The protocol amendment (`docs/player-protocol-v1.md`; item 30)

There is no new version. The player release that keeps the files during a hold (section 6.7) changes nothing on the wire.

- **Section 5, "Holding manifest".** While a screen is held (its organisation's licence ended, or the screen is parked, and the notice period passed), the route answers 200 with a version 3 holding manifest of one `text` item in place of the stored publication. With nothing published it answers 204, as before, held or not (2026-12-22, E6 point 4).
  - Its `publicationId` is a version 8 UUID worked out from the screen and the content, not a publication.
  - The stored publication is untouched, and is answered again once the screen is no longer held. The player keeps its files meanwhile (section 6.7).
- **Section 8, "Publications".** "…a publication of that display: otherwise `409 conflict`. **A version 8 id that is no publication is taken as a holding id and stored as none.**" (2026-12-22, E6 point 2.)
- **Section 8, response.** "`desiredPublicationId` is the holding id while the screen is held and has something published."
- **Section 13.** "A play record that names a holding id is dropped and counted."
- **Section 9.** "A player before `player-web/0.3.0` refuses the holding manifest and keeps its last content." One from 0.3.0 to 0.11.0 shows it and removes its files (section 6.7).

## 9. Rules of AGENTS.md, and what is new for the reviewer

### 9.1 Roles (section 1)

- **One new `sec.*` function**, `sec.licence_contact_by_token_hash(bytea)`: `crossOrg: true`, returning ids only, with `tinnox_definer` `SELECT` on four `licence_contact` columns.
- **The register reason of `sec.display_alert_orgs()` widens.**
- **`tinnox_app` grants:** on `licence_notice`, `SELECT`, a column-level `INSERT` (the claim's seven columns) and the `UPDATE` columns of 5.1; on `licence_contact`, `SELECT` and `UPDATE` of its confirmation columns only (`confirmed_at`, the link's hash and expiry, and `confirm_links`).
- **Only the staff tool adds or removes a contact.**
- **AGENTS.md section 1's list** "(session, device token, pairing, e-mail alerts)" becomes "(session, device token, pairing, e-mail)". That covers the confirmation link and frees 7 bytes (item 34).

### 9.2 Tenant isolation, audit and migrations (sections 2 to 4)

- **Tenant isolation.**
  - The player routes read with the credential's organisation, and the holding id comes from its own screen.
  - The confirmation route answers one 404 for every bad token.
  - `tests/integration/cross-org.test.ts` covers the new route, and checks that another organisation's held state, or parked screens, never change this one's answers.
- **Audit.**
  - Every attempt, close and "sent" commits with its row.
  - Emergency refusals write denied rows.
  - Nothing is written when a hold starts.
- **Migration** `0035_licence_notices.sql`:
  - two new tables, with foreign keys to `organization` and, for `display_id`, to `display`;
  - the guard triggers (`licence_notice` and `licence_contact`, sections 3.2 and 5.1), the time-order checks and the new function;
  - `-- Locks:` SHARE ROW EXCLUSIVE on `organization` and `display` until commit. Writes to `display` wait for the migration's few milliseconds.
  - No existing table is altered. Its upgrade-test reason is "new tables, no existing data".

### 9.3 Control and threat

- **B26.8**, in full: "No screen is held unless holds are on, and either its organisation is locked, or the screen is parked in an active organisation; the ended or parked notice was handed over for a confirmed contact; and 30 full days have passed since (for a parked screen, not counting days without a licence). Held means the holding manifest and nothing else, and the end of the reason ends it at the next poll."
- **The words on a backdated notice** (2026-12-21, point 11; no new residual; reworded 2026-12-24, because `tinnox_app` cannot insert a row already sent). They stand word for word in the header of 0035 and in B26.8's residual column: "A notice's times are trusted as every licence time is: the job writes the time of each attempt, send and close from the API host's clock (design section 4.1), and nothing here bounds them by the database's clock. So a fault that marks an unsent 'ended' or 'parked' notice as sent long enough ago that its hold day has come holds its screens from the next poll, if the rest of the hold's rule is met (design section 6.1). A send is never before the first attempt, but a fault can also insert a notice whose first attempt is in the past. The guard holds what is written; the job's tests (slice E5) hold what it writes." The reason: every licence time comes from the API host's clock (DEC-50, section 4.1), the hold is decided in API code, and a database bound would need a trigger that reads the database's clock, which section 4.1 rules out.
- **The sentence on a confirmation** (2026-12-21, link guard, option B). Beside the point-11 sentence, it goes word for word into B26.8's residual column in slice E9: "A confirmation is trusted as every licence time is: the API's role writes both the link and the confirmation, so a fault can confirm a contact nobody confirmed, through a counted link of its own or at a time before the expiry of a link the row still has; 0035 holds that a confirmation needs a link on the row and is set once, that every stored link is counted, three at most, and that a stored link never changes; nothing there bounds a link's length or the mail sent." What it leaves open is a forged confirmation, how long a link lasts (14 days is the job's rule) and the mail actually sent.
- **The sentence on who confirms** (2026-12-21, E4 point 5; no RES number). Beside the two sentences above, it goes word for word into B26.8's residual column in slice E9: "A confirmation shows that someone who had the e-mail opened its link and pressed the button, not who; a gateway that presses buttons, or a person at a mistyped address, can still confirm a contact."
- **A new residual** (2026-12-21, slice E3 point 8; owner Michael, review 2027-03-12; RES-157). The reference format of `--request-ref` and `--confirmed-with` keeps out "@" and spaces but not a one-word name, and only the runbook rule holds the rest. A name there would be personal information in a permanent audit row. The false comment at `packages/contracts/src/licence.ts:114-117` is corrected in E3.
- B26's sentence "No player route reads a licence" goes.
- **T23** gains the hold, the bypass and the gaps.
- **RES-136** gains the hold and the parked decision (shared decision 10, DECIDED).

### 9.4 Privacy and retention (shared decision 14, DECIDED; Michael or the lawyer carries it out)

- **Retention row** for `docs/security/operations-and-release-checklist.md` section 3:

  "Licence contacts (`licence_contact`) | E-mail address of a person the customer named | Kept while the organisation has a licence or its data is kept; removed when the customer asks or staff remove it, which deletes the row (when the customer asks, the last contact too: `--removed-on-request`, section 3.1); an unconfirmed contact stays and is listed to staff | Needed to send licence notices | NEEDS TINNOX INPUT (how long after the last licence ends)".
- **Data location.** The address goes to TINNOX's mail provider, under its review (RES-114).
- **The privacy-statement line**, in the one update: "If you are named as a licence contact, TINNOX keeps your work e-mail address to send you notices about that organisation's licence. It is shown to the organisation's Owners and Admins, and removed on request."
- **The lawyer brief** covers the hold for customers who bought hardware (item 13).

## 10. What changes in other documents (drafts)

### 10.1 DEC-26, the proposed new text (item 31)

Written in the one pass over the register, in build order: after the parked screens' and trials' rows, before Stripe's (shared decision 12, DECIDED).

> **A lapse locks publishing at once, and playback only after a warning.** The states are DEC-50's: try-out, active, locked. Try-out and locked are read-only. In try-out, in active, and for at least 30 full days after TINNOX's first e-mail to a confirmed licence contact saying that the licence has ended, every screen keeps playing its last publication. From 05:00 Sydney time on the 31st day after that e-mail (after midnight everywhere in Australia), each screen of the locked organisation shows a neutral holding screen ("Screen paused. The owner can turn it back on.": no word about money, no organisation name, inside the screen's working hours) until a licence counts again. A parked screen of an active organisation is held the same way, 30 full days after its own e-mail. Nothing is unpaired, deleted or unpublished, and the end of the reason brings every online screen back at its next poll. **No notice, no hold:** a screen whose e-mail was not sent is never held, and TINNOX staff are told each day. One switch turns every hold off. Warnings follow the one policy: yearly 60, 14 and 1 days; monthly 7; trials 3 and 1; none while renewing automatically; 14 days before fewer screens. Emergency messages show above the holding screen. In try-out, while locked, or on a parked screen, only the highest severity may be sent, for at most 60 minutes, at most 3 in 24 hours, and TINNOX staff are told. There is no grace state in the portal. Downgrades disable features but do not delete data ("disabled, not deleted").

The decision gets a new row, numbered at merge, in Michael's words.

Added 2026-12-23: Michael took this text with E6 point 4's words added ("each of the locked organisation's screens that have something published") and the phase's own row, DEC-54 ("Take all"); both are in `docs/decisions-2026-11.md`, and `docs/licence-email-phase-decision-draft.md` shows the two forms. "TINNOX staff are told" of a limited emergency message means an e-mail tried once (2026-12-22, decision 21 point 1).

### 10.2 ENT-01, rewritten (item 32)

| ID | Title | Level | Preconditions | Steps | Expected |
|---|---|---|---|---|---|
| ENT-01 | Locked, warned, then held; renewal brings the screens back | SIM+HW | One TINNOX player playing a video publication; organisation active with one yearly licence and one confirmed licence contact; mail to Mailpit; simulated clock | 1. Move past the last day (Sydney) to 09:00 on the next day. 2. As Owner and Editor, try to publish, upload, pair and change a screen. 3. Move to 04:59 on the 31st day after the `ended` e-mail; take screenshots. 4. Move to 05:00 on the 31st day; wait one poll and the end of the video on screen; take screenshots. 5. Send an emergency message of severity `warning`; then one of `emergency` for 240 minutes; then one for 60 minutes. 6. Grant a licence; wait one poll | 1. One `ended` e-mail naming the hold day; its attempt and sent audit rows; the banner names the hold day. 2. As phase 1. 3. Own content still plays. 4. "Screen paused …" in working hours, black outside; portal "Holding screen since …"; no blank frame. 5. `warning` and 240 minutes refused, each with a denied row; the 60-minute message shown above the holding screen; staff e-mailed. 6. Own publication at the next poll, with no media download, no blank frame and no pairing; a `renewed` e-mail |

### 10.3 New tests (item 32)

- **ENT-07, notices on time, once, and to confirmed contacts only.**
  - Yearly: 60, 14 and 1 days. Monthly: 7. Trial: 3 and 1. A licence that renews automatically: none.
  - An unconfirmed contact gets only its link.
  - Twice per step means once.
  - A failed record waits a day, and staff are e-mailed when a notice is still not recorded after its second attempt, once; a daily reminder of parked screens (`parked_hold_7`, `parked_held`) when it went unsent two Sydney days running, once per run of failing days (2026-12-21, E5a review point 2).
  - A 10-day licence gets one notice.
  - An add-on that ends while cover goes on gets a `drop` 14 days ahead, naming the screens.
- **ENT-08, no notice, no hold; parked screens; the switch.**
  - Locked with no confirmed contact: no hold after 40 days, and staff's daily list names it. Confirm a contact: the hold comes 30 full days after the `ended` e-mail.
  - A parked screen gets its `parked` e-mail and is held 30 full days later, while the licensed screens play on. One added licence releases it at the next poll.
  - `LICENCE_HOLDS_OFF=true` releases every held screen.
  - In production configuration with `LICENCE_STAFF_EMAILS` empty, the job claims nothing, sends nothing and issues no links, and still closes the `parked` row of a screen no longer parked (2026-12-21, E5a review point 6).

Spec 20.4 and 20.6, backlog N2 and the phase 1 spec's section 9 get pointers here (item 33).

## 11. Tests

- **Pure** (`packages/domain`, with property tests):
  - `dueNotices`: every kind, yearly, monthly and trial, catch-up, renewing, renewal with fewer screens, second lapse, a gap in cover, daylight saving;
  - `nextLimitDrop`, `holdFromOf` and `holdingManifest` (which passes `ManifestV3Schema`);
  - `holdingIdOf` (in `apps/api/src/holding.ts`, which uses Node's built-in SHA-256, not `packages/domain`): stable, changes with each input, never version 4;
  - the parked-row open and close decision.
- **Integration**, on a private database, never the shared `tinnox_test`:
  - the job: claim, send, record, close and audit; once a day at most; the staff e-mail at attempt 2; the daily list; with no mailer, and in production with an empty list, nothing claimed, sent or issued and the parked rows still closed (2026-12-21, E5a review point 6); `sent_at` across Sydney's midnight (point 1); the organisations a run could not finish (point 7); a mail server that cannot be signed in to, as with no mailer, and one line in the log each day (2026-12-24);
  - confirmation: issue, open, expire, reissue three times, the 404s;
  - the staff command;
  - the guard triggers, including the address, `confirmed_at` and `confirm_links` rules of `licence_contact`, and the time-order rules of `licence_notice`;
  - the manifest route for (A) and (B), with 304, the boundary at `H − 1 ms` and `H`, release at the next poll, the switch, and another organisation;
  - the heartbeat;
  - emergency caps for try-out, locked and parked targets: main's tests (`tests/integration/licence-parked.test.ts`), not this phase's;
  - the staff e-mail after each limited emergency message: one per staff address for try-out, locked, a named parked screen and all screens with one parked, and none for an unlimited, refused, repeated or cleared message, an empty list or no mail server; the refusal's log line (`tests/integration/licence-emergency-staff-mail.test.ts`);
  - the session's contacts and notices sent (2026-12-22, E8): Owners and Admins get both, Editors and Viewers neither key, by role name; only notices handed over, one line per e-mail, newest first, at most 50, never staff's daily list; the keys of the contract only (B26.5); each organisation's session lists its own and none of another's (`apps/api/test/licence-session.integration.test.ts`, `tests/integration/cross-org.test.ts`);
  - a parked screen with nothing published, past the hold day of its sent row: never held, dated or counted (`tests/integration/licence-hold.test.ts`);
  - the catalogue.
- **Portal** (2026-12-22, E8): the banner's rows for every role, in order, with holds off reading as locked, the trial and licence-on-file forms, the ending row's start by cover (yearly, monthly, trial, and 60 days when no listed licence ends then), the parked and coming rows left out on the Screens and Licence pages; the Held and "Holding screen from" badges and the hold day on the screen's page; the dashboard's attention order; the Licence page's contacts and notices with their empty states; and the page scans of each.
- **Mutations:**
  - the hold ignores the notice, the 30 days, or confirmation;
  - the switch is ignored;
  - an unparked screen stays held;
  - the manifest is held in active;
  - the heartbeat accepts an unknown id of any form, not only version 8;
  - a screen with nothing published is sent the holding manifest (2026-12-22, E6 point 4);
  - the job records before sending, or resends within 24 hours;
  - the emergency duration cap or the parked-target cap is skipped (main's);
  - the emergency staff e-mail is sent for a message that was not limited;
  - the emergency staff e-mail is not sent for a parked target;
  - the session's contacts and notices: the role check removed, the link's hash selected, an unsent notice listed, or staff's daily list listed (2026-12-22, E8).
- **Player**: the holding manifest stages and draws; the switch back waits for verified media. Then the bench Pi once.
- **End-to-end**: ENT-01's SIM half.

## 12. What needs Michael's yes

**APPROVED by Michael, 2026-12-18.** Asked "Approve the e-mail phase's open items as recommended?", he answered: "Approve all". That covers every item still open below, each as recommended:

- 3, 4, 5, 7;
- 8: 30 days for locked organisations;
- 9: the holding screen's words and look, and every screen of a held organisation held (since 2026-12-22, E6 point 4: every screen with something published);
- 13: hardware customers the same, subject to the lawyer;
- 14, 16 to 34, 47 and 48;
- 49: the one banner table of section 15, approved once;
- 36 to 39 and 41, accepted as residuals with owner Michael and review on 2027-03-12.

**Banner rows changed, 2026-12-20.** The Stripe session's mock-up of the payment and renewal screens (in the session notes, with its string table) asked twelve questions. Asked "Take all 12 mock-up recommendations, or go through them one by one?", Michael answered "Take all 12". For section 15 that is the yes a row change needs (item 49): Q1, the ending row's steps by role; Q3, "payment failed" above "warned" and "locked" while a renewal is past due, with a line for after the end; Q6, the step when Pay by card shows; and the payment-failed row's words, D1 to D5 of the string table. The Stripe design records the other questions and points to section 15 for these words.

**Trial rows changed, 2026-12-20.** The review of the trials build compared its banner words with section 15. Asked "Take all four trials recommendations, so trials can push?", Michael answered "Take all four". For section 15 that changes the trial row (when it shows, the words with a licence on file, its tone) and gives the locked row a trial's own words: "until a licence starts", with "for now" added by this phase's build to both ended lines together.

**E-mail phase points, 2026-12-21.** The e-mail phase session raised twelve points while building E1 (the pure rules) and E2 (migration 0035), in the session notes. Asked "Take all twelve recommendations, or go through them one by one?", Michael answered "Take all twelve". Points 1 to 5 keep what E1 built: the `ended` time before 09:00, an overnight `parked`, a missed hold e-mail, a renewal that itself ends soon, and two accepted gaps (section 4.2). Points 6 to 12 change this design: a guard on `licence_contact` (6), `confirm_links` (7), a column-level INSERT on `licence_notice` (8), three time-order rules (9), the one-open-parked-row index on `(org_id, display_id)` (10), no new residual, with one sentence in 0035's header and in B26.8 (11), and `--removed-on-request` (12). The holding id also moved to `apps/api/src/holding.ts`. The decision sheet records it as section 14.

**Link guard and staff command, 2026-12-21.** Two more questions followed in the session notes: the link-guard question and the slice E3 points (points 1 to 8, with Fable 5.2's changes). Asked "Take every final recommendation on both sheets, items 7 and 8 included, or go through them one by one?", Michael answered "Take them all". The decision sheet records it as section 15. The link guard takes option B (a link's hash and expiry change only as a counted new link or are cleared at the confirmation; `confirm_links` changes only with a new link; `id` and `org_id` never change; no insert rule) and its B26.8 sentence (section 9.3). The staff command takes its rules (section 3.1), the activity words (section 5.4), the new residual of section 9.3, and DEC-52's new wording in E9 (section 13).

**Confirmation link, 2026-12-21.** The e-mail phase session raised six points while building E4 (the confirmation link), in the session notes. Asked "Take all six recommendations, with point 1 as revised, or go through them one by one?", Michael answered "Take all six". The decision sheet records it as section 16. The points:

1. the route's handler moves to its own file, `apps/api/src/routes/licence-contacts.ts`, with its own `PRE_ORG_CHANGE_FILES` entry (revised from widening the alert file's reason);
2. the activity words of a confirmed contact (section 5.4);
3. the activity words of E5's "link issued" entry, asked now (section 5.4);
4. `confirmLicenceContact` joins `confirmAlertRecipient` on the draft-save rule's exemption list, with one comment for both;
5. the page confirms only when "Confirm this address" is pressed, "one click" becomes the link then one press, and one new accepted limit goes beside B26.8 (sections 3.2 and 9.3);
6. the alert confirmation page gets the same button later, with its entry reworded to "Alert address confirmed from its link" and the threat model's sentence updated: a follow-up, not this phase.

**Notice job, 2026-12-21.** The e-mail phase session raised four points while building E5a (the notice job's core), in the session notes. Asked "Take all four recommendations, as checked, or go through them one by one?", Michael answered "Take all four". The decision sheet records it as section 17. The points: the job's `UNSCOPED_HELPER_FILES` entry (section 5.3); no contact notice claimed with no confirmed contact, with staff's daily list naming such an organisation from its first day (sections 4.4 and 5.2); three activity texts by step (section 5.4); and the confirmation e-mail's subject (section 3.2).

**Notice job review, 2026-12-21.** A fresh Fable 5.2 review and an Opus 5.5 second review of E5a raised points that Fable checked and Opus challenged, with two more from a completeness check, in the session notes. Asked "Take all seven E5a review recommendations, as checked?", Michael answered "Take all seven". The decision sheet records it as section 18. E5b builds points 1, 2, 6 and 7(a) (sections 4.1, 4.3, 4.4 and 5.2); E9 carries points 3, 4, 5 and 7(b).

**E5b staff e-mail, 2026-12-21.** The e-mail phase session raised twelve points while building E5b (the staff e-mails, the daily list and the e-mail texts), in the session notes. Fable 5.2 checked them, Opus 5.5 challenged each verdict and a completeness check added one; eleven came to Michael. Asked "Take all eleven E5b recommendations, as checked?", Michael answered "Take all eleven". The decision sheet records it as section 19. The points:

1. each staff e-mail (copies, stuck notice, daily list) is tried at most once, in the run that found it; a held e-mail that keeps failing is told to staff once only (sections 4.3 and 4.4);
2. staff get a copy only when the customer's e-mail was handed over;
3. one copies e-mail and one stuck-notice e-mail per run, a line per organisation and notice, and a refused staff e-mail is logged with the organisation ids on it, ids only (sections 4.3 and 5.2);
4. an organisation with a licence and no contact at all is listed every day (section 4.4);
5. "three links unanswered" shows only when no contact is confirmed (section 3.2);
6. the time limits as built: 60 days counted in Sydney calendar days from 09:00, and "within a day" as 24 hours;
7. one list a day, from 09:00, normally one e-mail, with the exception named (section 4.4);
8. the daily-list record's activity words, with no number in the entry (section 5.4);
9. `alerts:once` with no mail server runs the licence job close-only, then exits 1 (section 4.3);
10. the customer footer, the organisation's name only on its "Organisation:" line, and the same rule for the confirmation e-mail when its final words come (sections 3.2, 4.5 and 4.6);
11. the B26.8 sentence of the E5a review's point 7(b) ends "...and staff's daily list names the organisation, unless its record for the list cannot be written either; then only the log names it."

**The hold, 2026-12-22.** The e-mail phase session raised two points while building E6 (the hold), in the session notes. Fable 5.2 checked them, Opus 5.5 challenged each verdict and Fable broke the one tie; a completeness check and two further checks, each confirmed by Opus, added points 3 and 4. Asked "Take all four final recommendations, as checked, or go through them one by one?", Michael answered "Take all four". The decision sheet records it as section 20. The points:

1. a screen's status reads "Not paired", "Waiting for player" or "Nothing pushed", and "Not reporting" before "Holding screen"; item 38 and section 6.7 reworded; a held screen that is not reporting keeps its hold day; "Holding screen" joins P2-04's list of status words in E9 (section 6.6);
2. the heartbeat takes any version 8 id that is no publication of the screen as a holding id and stores it as none; any other unknown id is still refused (sections 6.5 and 8; item 30);
3. a hold already announced still starts on its day after the contacts are removed or replaced (sections 1 and 6.1; section 3.1); the runbook line goes to E9;
4. a screen with nothing published is never held and keeps its own slate (sections 6.1, 6.4 and 8; item 9).

**Emergency staff e-mail, 2026-12-22.** The e-mail phase session raised five points for E7 (the staff e-mail after each limited emergency message), in the session notes. Fable 5.2 checked each point, Opus 5.5 tried to refute each verdict and upheld all five, and of six items a completeness check raised, Opus upheld four (two folded into point 3, two became notes). Asked "Take all four, or go through them one by one?", Michael answered "Take all four". The decision sheet records it as section 21. The decisions:

1. the staff e-mail is tried once, right after the message commits; the sender does not wait for it and the message never fails because of it; nothing is recorded or tried again (section 4.3);
2. a refused staff e-mail is logged as which e-mail it was, the organisation's id, the message's id and the error code, one line per refused address (section 4.3);
3. it gives the organisation's name and id, the message's id, why it was limited, the number of screens ("(all screens)" when it went to every screen), the duration, when it was sent in Sydney time and the heading, and nothing else (section 7);
4. its provisional words (item 45): a fixed subject, one labelled line per fact, and the other staff e-mails' footer (section 7).

Point 5, the dialog, was already settled by "Keep what's built" and DEC-51: E7 adds no dialog words. No migration, grant, `sec.*` function, residual or allow-list entry. With an empty list, the start-up error and the daily warning also say that limited emergency messages are not e-mailed to staff.

**The portal, 2026-12-22.** The e-mail phase session raised seven points for E8 (the portal), in the session notes. Fable 5.2 checked each point, Opus 5.5 tried to refute each verdict and Fable broke the two ties by taking Opus's version, and a completeness check raised six items, of which Opus upheld five. Asked "Take all four final recommendations, as checked, or go through them one by one?", Michael answered "Take all four". The decision sheet records it as section 22. The decisions:

1. the banner gains the screens-parked and fewer-screens-coming rows in section 15's words, without the parked row's held count, and leaves both out on the Screens and Licence pages, whose notices stay as built and gain "Each shows a holding screen 30 days after we e-mail that it is parked."; the same sentence replaces "keeps playing what it has" in the push dialog, the screen's page and the server's refusal; the Screens page's notice says how many parked screens show a holding screen, counted from the screens' status (section 15);
2. after a trial, the warned and held rows take the locked row's trial words and step, with "When a licence starts, every screen comes back within minutes."; with a licence on file, both add "The next licence starts on ⟨date⟩." and show no step, and when that licence starts on or before the hold day the banner keeps the plain ended words, with no hold day (section 15);
3. a held screen stays in "Needs attention" and its short list, after errors and screens that stopped reporting (section 6.6);
4. Michael's final words (items 44 and 45) come as the last step of E8, before the phase merges, in one list of every provisional word.

For information, with no answer needed: the Licence page's notices sent come with the session, beside the contacts and by the same rule (Owners and Admins, `member.manage`, decided from the role before any read): the notices handed over to the contacts, one line per e-mail, newest first, at most 50, without staff's daily list (section 6.6); a screen with nothing published is never held or counted held; the ending banner starts on the day of the first ending e-mail, by the e-mails' own rule. No migration, grant, `sec.*` function, residual or allow-list entry.

**The final words (items 44 and 45), 2026-12-22.** After E8 the session listed every provisional word, in the session notes. Fable 5.2 checked the list in eight passes, Opus 5.5 tried to refute each verdict, and a completeness critic's upheld items shaped seven recommendations. Asked "Take all seven final recommendations, as checked, and keep everything else as written? Or go through them one by one? Either way, please give TINNOX's contact line, and say whether replies to the sending address will be read.", Michael answered "Take all seven". The decision sheet records it as section 23. The decisions:

1. TINNOX's contact line is one labelled line, "Contact TINNOX: ⟨contact line⟩", in every customer e-mail, the confirmation e-mail and, for Owners and Admins, the Licence page; "To renew, contact ⟨…⟩." becomes "To renew, ask TINNOX." (sections 4.5 and 6.6). The banners and section 15 do not change;
2. the customer e-mails: after a trial, the banner's trial words (2a); the `renewed` e-mail's four forms (2b); a licence on file named in place of the ask (2c); the holding screen's heading in the `parked` and `parked_hold_7` e-mails (2d) (sections 4.2 and 4.6);
3. the confirmation e-mail gets an "Organisation:" line, the contact line and the footer, and its page one more sentence (section 3.2);
4. three staff lines change: the copies e-mail's opening, the ended copy line ("'licence or trial has ended' e-mail sent") and the daily list's opening (sections 4.3 and 4.4); the "not recorded" e-mail keeps the internal kind names;
5. the portal: the Screens page's notice for one held parked screen (5a), the "Held" badge's sentence (5b) and a held parked screen's page (5c) (sections 6.6 and 6.10);
6. the notes accepted until item 45 are fixed by points 2 and 5 or accepted for good (6e to 6k), each beside the text it concerns (sections 4.6, 6.6, 6.9 and 6.10); the hold-reminder rule and a holds-off session field are not taken;
7. the emergency send dialog gains no words (section 7).

Every other word in the list is final as built, the holding screen's "Screen paused" and "The owner can turn it back on." included. The contact line's value came on 2026-12-26: "make it support@tinnox.com.au for now"; the test that refuses a placeholder landed with it. Whether replies to the sending address (MAIL_FROM) will be read was answered the same day: "Yes, read them". So both answers that the merge and a mail server waited for (decision 22, point 4) are given. No e-mail invites a reply. The staff tool's line after the last contact is removed follows decision 20 point 3 ("a hold already announced still starts on its day"). No migration, grant, `sec.*` function, residual or allow-list entry, and no approved row of section 15 changes.

**Notice names on the Licence page, 2026-12-22.** The session building decision 23 asked whether a notice's name under "Notices sent" may change after it was sent, in the session notes. Asked "Take the checked recommendation on notice names, or another option?", Michael answered "Take it". The decision sheet records it as section 24: the renewal names may change later, accepted for good, and the ending and ended names follow the notice (section 6.6). No session field, contract change, migration, grant, `sec.*` function or residual. **Three sentences that were not always true, 2026-12-24.** Michael approved these words with the portal's other licence questions (decision sheet, section 32). While no contact has confirmed, the Licence page's lead ends "No address below has confirmed yet, so no notice is sent until one does." Its list of 50 notices says "Any older ones are in the activity log.", since there may be none. The playback report says that time under a holding screen ("Screen paused") is not in it, because the server drops a play record of the holding screen (`docs/player-protocol-v1.md`).

**A licence ended early, voided or replaced, 2026-12-22.** The session building decision 24 asked two questions, in the session notes: no `renewed` e-mail when a replacement's last day is on or before the end already e-mailed about (case 2), and the date a `renewed` e-mail states after a trial or licence ended early (the addendum). Two read-only checks, each with a Fable 5.2 pass, an Opus 5.5 challenge, a Fable tie-break and a Fable critic, came first. Asked "Take both, or go through them one by one?", Michael answered "Take both". The decision sheet records it as section 25: the `renewed` rule stays and case 2 is accepted for good, with a runbook step for E9; the e-mail states its screens from the latest licence end on file at or before the old end, or from now; and its subject and "Everything works again." follow the real end of a licence ended early as well as a trial's (section 4.2). No session field, contract change, migration, grant, `sec.*` function or residual. The build then found that a licence whose last day is only moved later can get "Everything works again." late. After a second read-only check, asked "Accept the late "Everything works again." for good (recommended), or take it away for licences in this case?", Michael answered "Accept for good" on 2026-12-23 (section 26 of the decision sheet; the note is in section 4.2).

Items 42 to 46 are things only Michael supplies before the phase ships. It does not ship to production before the mail provider review (RES-114). Anything the build needs that this approval does not cover stops and goes back to Michael as a question.

**Already decided before that** (shared decisions, "Approve all", 2026-12-18), so not asked again: items 1, 2, 6, 10, 11, 12, 15, 35 and 40; the warning days of item 5; the staff list of item 28; the audit names of item 24; when item 31 is written; the review date of group G. Each is marked **DECIDED** below. Items 47 to 49 are new in this revision.

**A. Who is told, and when**

| # | Item | Status or recommendation | Other ways |
|---|---|---|---|
| 1 | Licence contacts that staff record, each confirming with one click | **DECIDED** (shared 6) | |
| 2 | Every path that creates a licence leaves at least one contact | **DECIDED** (shared 6) | |
| 3 | Owners and Admins see the contacts and their confirmation on the Licence page; Editors and Viewers do not | Recommended: yes | Shown to no customer role |
| 4 | Only confirmed contacts get notices; links last 14 days, at most three, then staff's daily list | Recommended: yes | Notices to unconfirmed contacts too; other numbers |
| 5 | The days are **DECIDED** (shared 8). Still asked: e-mails at 09:00 Sydney; catch-up sends only the most urgent; the hold reminders 7 days and 1 day before, and `held` | Recommended: yes | Other hours; no hold reminders |
| 6 | No ending notices while renewing automatically; receipts from Stripe only | **DECIDED** (shared 8) | |
| 7 | `renewed` for staff-written renewals, when the end moves past the last end e-mailed about, stating the screens | Recommended: yes | A notice for every new licence |
| 8 | The hold starts 30 full days after the `ended` e-mail. Shared 4 fixes 30 for parked screens; confirm 30 for locked organisations | Recommended: yes, 30 | 14 or 60 |
| 9 | The holding screen's words and look (section 6.2), and that every screen of a held organisation that has something published is held; a screen with nothing published keeps its own slate (2026-12-22, E6 point 4, which takes "only screens with content") | Recommended: yes | Other words; every screen, including one with nothing published |
| 10 | Parked screens: their own warning and the hold 30 days later | **DECIDED** (shared 4). Its mechanics are item 47 | |
| 11 | Emergency caps in try-out and while locked: severity `emergency`, 60 minutes, 3 in 24 hours, staff told (an e-mail for each, tried once: 2026-12-22, decision 21 point 1) | **DECIDED** (shared 5) | |
| 12 | The same caps on a parked screen | **DECIDED** (shared 5) | |
| 13 | Hardware customers get the same rule, said in the sale paperwork. The lawyer's brief covers it (shared 14) | Recommended: yes, subject to the lawyer | Never hold them |
| 14 | No grace in the portal: read-only from the end of the last day | Recommended: yes | A banner-only grace |
| 15 | Trials: warned 3 days and 1 day before, held by the same rule, not voidable after use, a paid licence starts the next day | **DECIDED** (shared 1, 2 and 8) | |

**B. Safety nets**

| # | Item | Recommendation |
|---|---|---|
| 16 | One attempt per notice per day, recorded and audited before sending; staff e-mailed at the second | Yes |
| 17 | Staff's daily list of organisations nobody can warn | Yes |
| 18 | `LICENCE_HOLDS_OFF`, which stops every hold at the next restart | Yes |

**C. Database**

| # | Item | Recommendation | Other ways |
|---|---|---|---|
| 19 | Migration `0035_licence_notices.sql`: `licence_notice` (with `display_id`, `closed_at`, the guard trigger, the time-order checks and the index on `(org_id, display_id)`) and `licence_contact` (with `confirm_links` and its guard trigger, which also holds a link's hash and expiry, `id` and `org_id` (2026-12-21)); its header carries the sentence of section 9.3 (2026-12-21) | Yes | Contacts as a column on `organization` |
| 20 | The grants of section 9.1, with the column-level INSERT on `licence_notice` (2026-12-21) | Yes | None |
| 21 | The job lists organisations through `sec.display_alert_orgs()`, its reason widened | Yes | A new `sec.licence_notice_orgs()` |
| 22 | `sec.licence_contact_by_token_hash(bytea)`, a cross-organisation read of ids only. Shared 6 decided the one-click confirmation; the function itself is asked here. | Yes | None that confirms without a session |
| 23 | The upgrade-test reason "new tables, no existing data" | Yes | None |

**D. Code rules, registers and allow-lists**

| # | Item | Status or recommendation |
|---|---|---|
| 24 | The four actions and their closed details. Names under `org.licence_*` are **DECIDED** (shared 11). The emergency refusal keeps main's 409 `licence_restricted` and its denied reason `licence_restricted`, with no new reason (Michael, 2026-12-20: "Keep what's built"; section 7). `org.licence_contact_set` also covers `--removed-on-request`, with `after = 0` (2026-12-21); the activity words are in section 5.4 (2026-12-21) | Recommended: yes |
| 25 | A `JOB_AUDIT` row, the session lock and `JOB_CHANGE_FILES` for the job | Recommended: yes |
| 26 | The public route `POST /api/licence-contacts/confirm` in `OTHER_ROUTE_AUDIT`, rate-limited; its handler in `apps/api/src/routes/licence-contacts.ts` with its own `PRE_ORG_CHANGE_FILES` entry, and the page posts only when its button is pressed (2026-12-21) | Recommended: yes |
| 27 | The emergency trigger's licence rule is `route` (already so on main, built by parked screens) | Recommended: yes |
| 28 | `LICENCE_STAFF_EMAILS` and its production refusal are **DECIDED** (shared 7). Still asked: `LICENCE_HOLDS_OFF` as a runtime name | Recommended: yes |
| 29 | B26.8 replaces "No player route reads a licence"; T23 updated | Recommended: yes |

**E. The protocol**

| # | Item | Recommendation | Other ways |
|---|---|---|---|
| 30 | The amendment of section 8 | Yes | A player-drawn slate, a new version and a release |

**F. Documents and AGENTS.md**

| # | Item | Status or recommendation |
|---|---|---|
| 31 | The text of section 10.1 and the new row. When it is written is **DECIDED** (shared 12) | Recommended: yes |
| 32 | ENT-01 rewritten; ENT-07 and ENT-08 | Recommended: yes |
| 33 | Spec, backlog, phase 1 spec pointer, runbook (contacts after deploying, the copies, the daily list, the switch, the e-mail of each limited emergency message) and the grouped reload note (shared 13, DECIDED) | Recommended: yes |
| 34 | AGENTS.md: "e-mail alerts" → "e-mail" | Recommended: yes |
| 35 | Retention row and privacy-statement line | **DECIDED** (shared 14); Michael or the lawyer carries it out |

**G. Residuals** (owner Michael; review date 2027-03-12, **DECIDED**, shared 15)

| # | Residual | Status or recommendation |
|---|---|---|
| 36 | No notice, no hold: a screen whose e-mail was not handed over for a confirmed contact is never held. Production waits for RES-114 (**DECIDED**, shared 16) | Accept; staff see the daily list. With it: each staff e-mail is tried at most once, and a `held` or `parked_held` e-mail that keeps failing is told to staff once only (2026-12-21, E5b point 1, section 4.3). RES-158 |
| 37 | Handed over is not read | Accept; confirmation and the banner lower it. RES-159 |
| 38 | The bypass: a player cut off, or one that ignores the holding manifest, keeps its content | Accept; the screen gets nothing new. Only a player cut off from TINNOX shows as "Not reporting"; a player that ignores the holding screen but keeps reporting (older than 0.3.0, or a changed page) reads "Holding screen" while it shows its old content, and the portal does not flag it (2026-12-22, E6 point 1). RES-160 |
| 39 | Players before 0.3.0 keep their content | Accept, after one query in the test environment. Still open on 2026-12-23: the query has not been run, so no RES number |
| 40 | The hold and the parked decision read without a lock | **DECIDED** (shared 10): RES-136 covers them |
| 41 | A notice may arrive twice, at most once a day | Accept. RES-161 |

**H. Only Michael can give**

| # | Item |
|---|---|
| 42 | The test environment's mail |
| 43 | The addresses for `LICENCE_STAFF_EMAILS` |
| 44 | TINNOX's contact line in e-mails and on the Licence page (2026-12-22, decision 23, point 1: the shape and where it shows; 2026-12-26: the value, `support@tinnox.com.au` "for now") |
| 45 | The final words of the e-mails, the confirmation e-mail and the holding screen (**DECIDED** 2026-12-22, decision 23, "Take all seven") |
| 46 | The contacts for every licensed organisation in the test environment |

**I. New in this revision**

| # | Item | Recommendation | Other ways |
|---|---|---|---|
| 47 | How parked screens are held (section 6.10): one `parked` row per screen, opened when the job first sees it parked and closed when it no longer is; one e-mail per organisation per run listing the screens; `parked_hold_7` and `parked_held` per organisation per day; the manifest route releases at the next poll | Yes | One e-mail per screen; no reminders |
| 48 | A staff licence shorter than 60 days follows the monthly rule (7 days), and 60 days or more the yearly rule (60, 14 and 1) | Yes | Another line, for example 90 days |
| 49 | The one banner table of section 15, approved once (shared 9), with its precedence rule: one banner at a time, most urgent first | Yes | Several banners at once |

## 13. Build order

This phase starts after parked screens (0028) and trials (0029) have merged. Models: Fable 5.2 for security-critical pieces, Opus 5.5 for ordinary ones, Sonnet for easy ones. Integration runs use this branch's own `*_test` database.

| Slice | What | Needs first | Builds | Reviews |
|---|---|---|---|---|
| E1 | Contracts; the pure functions (`dueNotices`, `nextLimitDrop`, `holdFromOf`, `holdingManifest`, `holdingIdOf`, the parked-row decision); the UUID check | Items 5, 7 to 9, 24, 30, 47 and 48 | Opus | Fable |
| E2 | Migration 0035, the guard trigger, the grants, the function, the registers | Items 19 to 23 | Fable | Fable and Opus |
| E3 | `licence-contact` (zero addresses only with `--removed-on-request`, section 3.1), `--contact` on the licence commands (with `--confirmed-with` and the lock, section 3.1), seed and fixtures | E2; item 3 | Fable | Opus |
| E4 | The confirmation link, its route (in its own file) and page (a button) | E3; items 4, 22 and 26 | Fable | Fable and Opus |
| E5 | The notice job: claims, sends, records, closes, parked rows, daily list, staff e-mails, in production with no staff list nothing sent and only parked notices closed (with the error logged at start), texts, `JOB_AUDIT`, lock, lint, loop and `alerts:once` | E4; items 16, 17, 25 and 28 | Fable | Fable and Opus |
| E6 | The hold (A and B) in the manifest and heartbeat routes, the `held` status and the switch | E5; item 18 | Fable | Fable and Opus |
| E7 | The staff e-mail after each limited emergency message; any dialog words not on main | E6; item 27 | Opus | Fable |
| E8 | The portal: the banner table's rows, session fields, Licence page, status, parked badge, confirmation page | E6; item 49 | Opus | Fable |
| E9 | Documents: protocol, ENT tests, decision draft, B26.8 (with all three sentences of section 9.3, the point-11 one, the confirmation one and the who-confirms one, in its residual column), DEC-52 and the trials design reworded from "at least one confirmed licence contact" to "at least one licence contact, which then confirms by link" (2026-12-21), the new residual of section 9.3, T23, RES-136, residuals, retention, runbook, AGENTS.md. The guard test `packages/contracts/src/licence-contact-line.test.ts` is not part of E9: it lands in the commit that sets the contact line's value (decision 23) | E7 and E8; items 29, 31 to 34 and 36 to 41 | Sonnet | Fable |
| E10 | ENT-01's SIM half; the player test; the bench Pi once | E9 | Opus | Fable |

- **The contact line and replies** (items 44 and 45; decision 22 point 4 and decision 23): both answers came on 2026-12-26, the value `support@tinnox.com.au` and that replies to MAIL_FROM will be read. MAIL_FROM must therefore be a mailbox that exists and that a person reads. _Note, 2026-12-29: with `MAIL_REPLY_TO` set, replies go there, and that is the mailbox a person must read._
- **No hold before a notice.** E6 cannot fire before E5 has recorded a confirmed `ended` or `parked` notice in the same environment.
- **Copied players.** E6 lands before copied players' heartbeat work.
- **Releases** (shared decision 13, DECIDED). What the portal reads changes in E6 (the `held` status, a new value of a strict contract) and E8. Both ship in the grouped release of the licence phases, with one reload note.
- **Production** (shared decision 16, DECIDED). This phase ships to production only after the mail provider review lists a host. Until then nothing is held there.

## 14. What the review of 2026-12-18 changed

| # | Review point | Change |
|---|---|---|
| 1 | A 3-a-day cap does not stop a free sign | A 60-minute cap per message; parked targets included (section 7; shared 5, DECIDED) |
| 2 | "Accepted by the mail server" means our own provider | "Handed to our mail provider" throughout; one-click confirmation (section 3.2; shared 6, DECIDED) |
| 3 | A partial end gets no notice; "renewed" can be wrong | `drop` notices naming the screens; `renewed` states the screens (section 4.2; shared 8, DECIDED) |
| 4 | Resent every 15 minutes | One attempt a day; staff e-mailed at the second (section 5.2) |
| 5 | Nobody is told about an organisation that cannot be warned | Staff's daily list (section 4.4) |
| 6 | Privacy and retention | Section 9.4 (shared 14, DECIDED) |
| 7 | The offline or blocked escape | Recorded as a bypass (section 6.7, item 38) |
| 8 | One switch for every hold | `LICENCE_HOLDS_OFF` (section 6.9) |
| 9 | Audit names, renewing licences, a monthly rule, 6(d) | `org.licence_*`; the warning policy; parked screens held (sections 4.2, 5.4 and 6.10; shared 4, 8 and 11, DECIDED) |

## 15. The one banner table (shared decision 9, DECIDED; item 49)

**How it works.**

- **One banner under the header, at most.** It names the most urgent of what applies, in this order:
  1. held;
  2. payment failed, while a renewal is past due (above "warned" and "locked": Q3, 2026-12-20);
  3. warned;
  4. locked or trial ended;
  5. try-out;
  6. trial;
  7. ending;
  8. screens parked;
  9. fewer screens coming.

  Active with none of these, or renewing automatically, shows no banner; a renewal that is past due shows "payment failed" (Q3).
- **The Screens page** always shows each screen's parked or holding badge, whatever the banner says.
- **The role rule is phase 1's** (`apps/portal/src/lib/guidance.ts:272-330`):
  - everyone reads the line;
  - Owners and Admins read the step;
  - Editors read who can take it;
  - a Viewer reads the line alone.

  On the rows marked 2026-12-20, where only an Owner can take the step (paying, or changing renewal, in Stripe's full version), Admins read who can take it, as Editors do: "An Owner of this organisation can pay or change renewal." (Q1 and Q6, 2026-12-20). Dates are Sydney days.
- **Where a licence was a trial**, the locked, warned and held rows give a trial its own words: "until a licence starts", and the step "Ask TINNOX for a licence." (2026-12-20, trials review, for the locked row; 2026-12-22, decision 22, point 2, for the warned and held rows, in place of reading "trial" for "licence"). Phase 1's locked line and the trials build's trial-ended line, as built, say "Screens keep playing." without "for now"; this phase's build adds "for now" to both together (`apps/portal/src/lib/guidance.ts`, and the tests that pin the words).
- **When Pay by card shows** (Q6, 2026-12-20): the Licence page shows Pay by card (Stripe's full version) when the Stripe design's section 8.2 says it does; that section is the one place the rule is written. Then, on the try-out, locked, warned and held rows, Owners read "Pay for it on the Licence page." and Admins and Editors read "An Owner of this organisation can pay or change renewal." While a renewal is past due, the payment-failed row applies instead (Q3).
- **"S" and "B"** are the Stripe design's two sizes: S, staff send the invoice; B, the full version with the Owner's billing page.
- **"Built by"** says which phase fills the row. Its words are drafts that Michael approves once here. A later build changes a row only with his yes. His yes of 2026-12-20 ("Take all 12", on the payment mock-up) changed the order and the try-out, ending, payment failed, locked, warned and held rows; each change is marked "2026-12-20". His yes of the same day on the trials review ("Take all four", asked "Take all four trials recommendations, so trials can push?") changed the trial row and the trial words of the locked row (in the session notes).
- **The 60-day notice of the parked-screens design** becomes 14 days here, because shared decision 8 says "warn 14 days ahead". The parked-screens session should align its section 3.10.
- **Screens parked and fewer screens coming** (2026-12-22, decision 22, point 1): the banner's parked row leaves out its held count, which the Screens page's notice and each screen's badge give, and neither row shows in the banner on the Screens and Licence pages, whose notices say the same in the parked-screens build's words (with the hold sentence added). Elsewhere they show when nothing more urgent applies.
- **A licence on file** (2026-12-22, decision 22, point 2): on the ending, locked, warned and held rows, a licence on file that starts later adds "The next licence starts on ⟨date⟩." and nobody is asked. On the warned and held rows, when it starts on or before the hold day no screen is held unless it is withdrawn first, so the banner reads as the locked row, with that sentence and no hold day.
- **The steps of S** (2026-12-28; words DECIDED by Michael, "Take all ten", 2026-12-27). When paying the next invoice of an open offer continues or restarts the licence (the Stripe design's section 8.2 is the one place that rule is written), Owners and Admins read one of these in the place of the table's step. They replace what the ending row said for S on 2026-12-20:
  - Try-out, and locked or trial ended: "Pay the invoice from TINNOX. Stripe sends it. If you have not received it, or have already paid it, ask TINNOX.";
  - Warned and held: the same, then the row's own second sentence, "Renewing brings back every screen the licence covers within minutes." or, after a trial, "When a licence starts, every screen it covers comes back within minutes.";
  - Trial: "To keep going, pay the invoice from TINNOX. Stripe sends it. If you have not received it, ask TINNOX.";
  - Ending: "To renew, pay the invoice for the next month. Stripe sends it for TINNOX. If you have not received it, ask TINNOX." ("next year" when the invoice buys a year).

  Editors read the table's words, which stay true, and with a licence on file nobody reads a step, as before.

| State | When | Line (everyone) | Owner and Admin | Editor | Tone | Built by |
|---|---|---|---|---|---|---|
| Try-out | No licence has counted | "This is a try-out. You can look around; nothing can be changed yet." (with a licence on file: "A licence starts on ⟨date⟩.") | "Ask TINNOX to switch it on." (none with a licence on file). When Pay by card shows (2026-12-20, Q6): Owners "Pay for it on the Licence page."; Admins "An Owner of this organisation can pay or change renewal." | "An Owner or an Admin of this organisation can ask TINNOX to switch it on." When Pay by card shows: "An Owner of this organisation can pay or change renewal." | Information | Phase 1 (built); Stripe fills the Pay by card step |
| Trial | Only a trial counts, the whole trial (a licence that counts beside it shows the licence's rows) | "This is a trial. It ends on ⟨L⟩. After that, screens keep playing for now, but nothing can be changed until a licence starts." (with a licence on file: "A licence starts on ⟨date⟩.") | "Ask TINNOX for a licence to keep going." (none with a licence on file) | "An Owner or an Admin of this organisation can ask TINNOX for a licence." (none with a licence on file) | Information; Warning in the trial's last 3 days (shared decision 8), unless a licence on file starts when the trial ends | Trials |
| Active | A licence counts and no row below applies | No banner | | | | Phase 1 (built) |
| Ending | Yearly: from 60 days before `L`. Monthly: from 7 days. Not while renewing automatically | "Your licence ends on ⟨L⟩. After that, nothing can be changed until it is renewed, and screens keep playing for at least 30 days after we e-mail that it has ended." (with a licence on file that starts after `L`: "The next licence starts on ⟨date⟩.", and no step for anyone, as phase 1 built it; recorded 2026-12-22, decision 22) | "Ask TINNOX to renew it before then." With Stripe (2026-12-20, Q1): in S, Owners and Admins the step under "The steps of S" above (2026-12-28); in B, Owners "Pay for next month, or turn on automatic renewal.", and Admins, whenever the organisation has an open offer, "An Owner of this organisation can pay or change renewal." For a yearly offer, S and B both say "next year" (Q2, recorded in the Stripe design) | "An Owner or an Admin of this organisation can ask TINNOX to renew it." In B, whenever the organisation has an open offer: "An Owner of this organisation can pay or change renewal." | Warning | Phase 1, words changed here; Stripe fills its steps |
| Renewing | A Stripe licence that renews automatically | No banner. The Licence page says "Renews automatically on ⟨date⟩" | | | | Stripe |
| Payment failed | While a renewal is past due: Stripe reported a failed charge and is still retrying (the Stripe design's past-due field, Q4). Ranked above warned and locked (Q3) | Title "Payment failed". Before the licence ends: "The automatic payment for this licence did not go through. The licence ends on ⟨L⟩ unless a payment arrives first." After it has ended (Q3): "The automatic payment for this licence did not go through, and the licence ended on ⟨L⟩. Screens keep playing for now. Nothing can be changed until a payment arrives." | Owners: "Check the card in Cards and invoices: Stripe tries it again for up to a week. A late payment does not give back the days without a licence." Admins: "An Owner of this organisation can pay or change renewal." | "An Owner of this organisation can pay or change renewal." | Warning | Stripe; words D1 to D5 approved 2026-12-20 (Stripe's trial T11 checks whether a retry uses a card changed in Cards and invoices: Q5) |
| Fewer screens coming | 14 days before a drop that parks screens | "From ⟨date⟩ this organisation will have ⟨N⟩ screen licences, and ⟨C⟩ screens are connected. If nothing changes, the ⟨K⟩ screens added last will be parked from that day. The Screens page shows which." | "Ask TINNOX for more licences, or disconnect screens you no longer need." | "An Owner or an Admin of this organisation can ask TINNOX for more licences." | Warning | Parked screens, with the 14 days here |
| Screens parked | Active and over the limit | "⟨K⟩ screens are parked: ⟨C⟩ are connected and this organisation has ⟨N⟩ screen licences. They keep playing what they have but get nothing new, and each shows a holding screen 30 days after we e-mail that it is parked." When some are held: "⟨H⟩ of them show a holding screen." (2026-12-22, decision 22, point 1: on the Screens page's notice, not in the banner) | "Ask TINNOX for more licences, or disconnect screens you no longer need." | "An Owner or an Admin of this organisation can ask TINNOX for more licences." | Warning | Parked screens; the hold clause here |
| Locked, or trial ended | Locked, before the `ended` e-mail is handed over | "Your licence ended on ⟨L⟩. Screens keep playing for now. Nothing can be changed until it is renewed." (a trial: "Your trial ended on ⟨L⟩. Screens keep playing for now. Nothing can be changed until a licence starts."; with a licence on file, for both: "The next licence starts on ⟨date⟩.") | "Ask TINNOX to renew it." (a trial: "Ask TINNOX for a licence.") When Pay by card shows (2026-12-20, Q6): Owners "Pay for it on the Licence page."; Admins "An Owner of this organisation can pay or change renewal." | "An Owner or an Admin of this organisation can ask TINNOX to renew it." (a trial: "An Owner or an Admin of this organisation can ask TINNOX for a licence.") When Pay by card shows: "An Owner of this organisation can pay or change renewal." | Warning | Phase 1, words changed here; trials fill the trial words; Stripe fills the Pay by card step |
| Warned | Locked, the `ended` e-mail handed over, before `H` | "Your licence ended on ⟨L⟩. Screens keep playing until ⟨H − 1⟩; from ⟨H⟩ they show a holding screen. Nothing can be changed until it is renewed." (a trial, 2026-12-22, decision 22: "Your trial ended on ⟨L⟩. Screens keep playing until ⟨H − 1⟩; from ⟨H⟩ they show a holding screen. Nothing can be changed until a licence starts."; with a licence on file that starts after `H`, for both: "The next licence starts on ⟨date⟩.") | "Ask TINNOX to renew it. Renewing brings back every screen the licence covers within minutes." (a trial: "Ask TINNOX for a licence. When a licence starts, every screen it covers comes back within minutes."; none with a licence on file) When Pay by card shows (2026-12-20, Q6): Owners "Pay for it on the Licence page."; Admins "An Owner of this organisation can pay or change renewal." | "An Owner or an Admin of this organisation can ask TINNOX to renew it." (a trial: "An Owner or an Admin of this organisation can ask TINNOX for a licence."; none with a licence on file) When Pay by card shows: "An Owner of this organisation can pay or change renewal." | Warning | E-mail phase; Stripe fills the Pay by card step |
| Held | Locked and past `H`, holds on | "Your licence ended on ⟨L⟩. Your screens show a holding screen until it is renewed. Nothing can be changed until then." (a trial, 2026-12-22, decision 22: "Your trial ended on ⟨L⟩. Your screens show a holding screen until a licence starts. Nothing can be changed until then."; with a licence on file, for both: "The next licence starts on ⟨date⟩.") | "Ask TINNOX to renew it. Renewing brings back every screen the licence covers within minutes." (a trial: "Ask TINNOX for a licence. When a licence starts, every screen it covers comes back within minutes."; none with a licence on file) When Pay by card shows (2026-12-20, Q6): Owners "Pay for it on the Licence page."; Admins "An Owner of this organisation can pay or change renewal." | "An Owner or an Admin of this organisation can ask TINNOX to renew it." (a trial: "An Owner or an Admin of this organisation can ask TINNOX for a licence."; none with a licence on file) When Pay by card shows: "An Owner of this organisation can pay or change renewal." | Warning | E-mail phase; Stripe fills the Pay by card step |

While `LICENCE_HOLDS_OFF` is on, the warned and held rows read as "Locked". The words differ by role, for the trial and Stripe rows by state, and on four rows by whether Pay by card shows, so each is a role-dependent sentence for the reviewer (AGENTS.md section 5).
