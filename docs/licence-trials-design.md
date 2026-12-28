# Licence trials (7 and 30 days): design

Date: 2026-12-17, revised 2026-12-18. Branch: `claude/licence-trials-b2525e`, from `origin/main` at `24e2171` (licence phase 1, PR #206). Status: **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")**: option (b), the slim trial, with every item of section 9 as recommended. **Built on this branch (slices T1 to T6, 2026-12-20).** The decision row is DEC-52 (appendix A is its draft, kept as a record). Still open: the e-mail phase (RES-144 stays open until it ships).

**Where this sits.** Michael agreed the build order of the later licence phases on 2026-12-18 ("Yes, that order"): parked screens, then trials, then the e-mail phase, copied players and Stripe. So trials are built after parked screens and use migration **0029** (0027 went to the wayfinding maps of PR #214, so the licence migrations moved up by one: parked screens 0028, trials 0029, the e-mail phase 0030, copied players 0031, Stripe 0032) and control part **B26.7**. The decision number is the next free one when the row is written, in that order. _Note, 2026-12-28: the later numbers moved. The e-mail phase took 0035, and the payment migration takes the next free number when it merges. The payment phase no longer waits for copied players (Michael, 2026-12-20, "Yes, use the waves")._

**Shared decisions already taken.** On 2026-12-18 Michael approved all 16 shared decisions of the decision sheet as it recommends ("Approve all", given twice that day: first for 1, 2, 3, 11, 12, 13 and 15, then for 4 to 10, 14 and 16). Items 13 to 17 of section 9 are settled by them, and items 11, 12, 18 and 20 partly; each is marked. The first choice of section 2 is not settled by any of them.

**How to read this.** Section 0 is the whole thing in plain words. Section 1 is what Michael said. Section 2 is the first choice: how much to build. Section 3 answers the design's questions, each with a recommendation. Sections 4 to 8 are for the engineers and the reviewer. Section 9 lists everything that needs Michael's yes, numbered, each with a recommendation. Appendix A is the drafted decision row.

**How to read the evidence.** A path such as `packages/domain/src/licence.ts:102` is a file and line at commit `24e2171`. "Phase 1" is `docs/licence-phase-1-build-spec.md` and DEC-50 of `docs/decisions-2026-11.md`. "PR #199" is the draft self-serve design `docs/self-serve-signup-and-billing-design.md` on branch `claude/subscription-org-join-flow-f2acc5` (PROPOSED, not merged). "The parked-screens design", "the e-mail phase design" and "the Stripe design" are `docs/licence-parked-screens-design.md`, `docs/licence-email-phase-design.md` and `docs/licence-stripe-design.md` on their own branches, all PROPOSED. "Shared decision N" is item N of section 2 of the decision sheet for the later licence phases (17 December 2026), which an independent reviewer wrote after reading all five designs.

## 0. Summary

1. **First choice: how much to build** (section 2). (a) Nothing: staff give a 30-day `pilot` licence, which works today. (b) A slim trial: a licence with the reason `trial`, its own words in the portal and caps in the database, and no change to how the licence state is worked out. (c) The slim trial plus a change to the state rule, so that a trial stops counting the moment another licence starts. **Recommended: (b).** Until it is built, staff use (a) for anyone who asks.
2. **A trial is a licence that TINNOX staff grant for 7 or 30 days.** For that time the organisation is active: it can upload, connect screens, publish and change everything, as with any licence.
3. **It is a row of the licence table, with the reason `trial`.** It has a licence number, a plan, a number of screens, a first day and a last day, like every licence. No new table.
4. **A trial gives 1 to 5 screens.** Staff choose the number when they grant it.
5. **A trial starts when it is granted.** Its last day is the 7th or the 30th day after the day it starts, in Sydney time. Granted on 18 December 2026, a 7-day trial's last day is 25 December, and a 30-day trial's last day is 17 January 2027.
6. **When a trial ends, the organisation is locked**, read-only, as when any licence ends. It does not go back to try-out. The banner says "Your trial ended on ...".
7. **One trial per organisation, ever, and only for an organisation in try-out.** Once a trial has started it cannot be voided; staff end it early with `--now`.
8. **A licence bought during a trial starts the day after the trial**, unless staff choose an earlier first day. So the customer keeps the rest of the trial, and the trial's screens and the licence's do not add up.
9. **Trials come after parked screens.** "Trial 5 screens, buy 2" leaves 3 screens over the limit on the licence's first day; parked screens is what stops those 3 being published to. The staff tool warns, before that day, how many screens will be parked, and the portal and e-mails warn 14 days ahead, naming them (shared decisions 3 and 8). From the e-mail phase on, a parked screen is held 30 days after its own warning e-mail (shared decision 4).
10. **Staff grant one with the commands they already have:** `licence-grant ... --trial 30`, or `org-create ... --trial 30`. From the e-mail phase on, a trial, like every licence, needs at least one licence contact, which then confirms by link (shared decision 6; reworded 2026-12-21, "Take them all"). The banner and e-mails warn 3 days and 1 day before a trial ends (shared decision 8).
11. **The existing try-out does not change.** It stays read-only and never ends ("Try out will not end").
12. **Payment and sign-up are not touched.** The Stripe design has no sign-up and no Stripe trial. Staff create every organisation and grant every trial.

## 1. What Michael said

| Topic | Michael's words | Where |
|---|---|---|
| The try-out now | "We make it read only for now" | Phase 1, section 1; DEC-50 |
| Trials later | "Later on we can have a 7d 30d trial function" | The same |
| The try-out stays | "Try out will not end" | The same |
| Trial size, in the sign-up discussion | "30 days for N screens" (as PR #199 section 6.6 quotes him) | PR #199, option B |
| The build order | "Yes, that order": parked screens, then trials | Decision sheet, section 1, 2026-12-18 |

So a trial is something new beside the try-out, not a change to it: a fixed number of days of full use. It does not replace the read-only try-out, which stays the way to look around before anything is agreed.

## 2. The first choice: how much to build

| | (a) Pilot licences now, trials later | (b) Slim trial (recommended) | (c) Full trial |
|---|---|---|---|
| What staff run | `licence-grant --plan professional --screens 3 --until 2027-01-17 --reason pilot ...` | `licence-grant --trial 30 --plan professional --screens 3 ...` | The same as (b) |
| Code, migration, grant | None. Works today | Migration 0029 (the reason, two caps, one trial per organisation), `SELECT (reason)` for the API, the staff tool, the API's words, the portal's words | (b), and a change to the state function |
| What the customer reads | "Licence ending soon … Ask TINNOX to renew it", from the first day, because a 30-day licence is always within 60 days of its end | "This is a trial. It ends on …"; after it, "Your trial ended on …" | The same as (b) |
| Caps | Staff discipline only: a licence may give up to 10,000 screens for 10 years | The database refuses more than 5 screens, more than 32 days, or a second trial | The same as (b) |
| One per organisation | Staff remember | The database holds it | The same as (b) |
| A licence bought during it | Staff type `--from` the day after, or the two add up | The licence starts the day after the trial unless staff say otherwise (3.6); if staff start it earlier, the two add up until the trial ends, and the tool says so | The licence starts the day after unless staff say otherwise; if earlier, the trial stops counting the moment the licence starts |
| The state rule | Unchanged | Unchanged | Changed: the rule the e-mail phase's dates are worked out from |
| At the end | Locked | Locked | Locked |

**Recommended: (b). APPROVED by Michael, 2026-12-18 ("Approve (b) and all").** It gives Michael's "7d 30d trial function": the customer reads "trial", the database holds the caps and the one-trial rule, and staff have a short command. It leaves the state function's rules as phase 1 built them, which the e-mail phase's dates rely on. With the default of section 3.6 (a licence bought during a trial starts the day after it), the only case (c) adds is the one where staff choose to start a licence early, and then the tool prints the command that ends the trial (section 3.6).

**Until (b) is built, use (a).** Nothing stops staff from giving a 30-day `pilot` licence today; its only faults are the words and the missing caps.

**Choose (a) for good** if trials stay rare and staff-arranged, and the "Licence ending soon" words are acceptable for them.

**Choose (c)** if a licence that starts during a trial must take over at once without anyone ending the trial: for example, if a later sign-up or payment flow starts licences early with no person involved. Neither the Stripe design nor anything else agreed does that today. _Note, 2026-12-28: version S of the payment phase, built and not released, does it for an offer that staff give a first day inside the trial. When that offer is paid, the licence is written with nobody present, and it adds up with the trial until the trial's last day. Staff are told when they write the offer: `licence-offer` names both numbers of screens, the days and the `licence-end` command, and says to end the trial after the payment has come and never before it. `licence-list` prints that command once the licence is there. An offer with no first day waits for the end of the trial (section 3.6). (b) stays as it is._

The rest of this document describes (b). Where (c) differs, it says so.

## 3. The questions

### 3.1 A licence row, or a separate record?

**Recommended: a licence row with the reason `trial`.** A trial says exactly what a licence says: a plan, a number of screens, a first day and a last day. Everything phase 1 built for a licence then works for a trial unchanged: the screen limit at the pairing claim, the read-only gate, the session summary, the licence number, the audit rows, and the rule that only the staff tool writes a licence. _Note, 2026-12-28: still true of a trial. A licence can since also be written for a paid Stripe invoice (payment phase, built and not released; DEC-50)._

What makes a trial different is held in two places, three with (c):

- **the database**: the closed list of reasons gains `trial`; a trial gives at most 5 screens and lasts at most 32 days of 24 hours (room for 30 days, the rest of the first day and a clock change); and one organisation has at most one trial that is not void (section 4.1);
- **the staff tool**: a trial is 7 or 30 days, starts now, and is granted only to an organisation in try-out; a licence granted during a trial starts the day after it by default (section 4.5);
- **with (c) only, the state function**: a trial stops counting when any other licence starts (section 4.3).

**The other ways.**

- *A separate `trial` table.* It would repeat every column, bound, policy, grant, audit action and command of `licence_grant`, and the state function would read two tables. Nothing is gained.
- *A new column `kind` (`licence` or `trial`) instead of a reason.* It keeps the reason column hidden from the API (item 5), at the cost of one more column and a reason for a trial that means nothing (one of the five, chosen arbitrarily).
- *A plan `trial`.* The plan is the product tier being tried, and later it decides features (PR #199's limits profiles). A trial of Professional should still say Professional.

This is also what PR #199 assumed: "a trial is a grant with the reason `trial`" (its section 6.6). Phase 1's spec says changing a closed list later "is a small migration" (section 10, item 11). The Stripe design adds the reason `payment` to the same list later (its migration, 0032, lists both). _Note, 2026-12-28: it did, in the payment migration, under another number._

### 3.2 How many screens?

**Recommended: staff choose 1 to 5 screens; the database refuses more.** Five is enough to try a menu board, a reception screen and a meeting-room sign, and it caps what a free trial can cost (PR #199 section 6.6, item 9: "the screen count caps it"). A larger evaluation, such as a tender pilot of 20 screens, is a normal licence with the reason `pilot`, as today.

The trial gives its screens to the same pool as any licence. "3 of 3 in use" shows on the Screens page, and the 4th claim is refused with the trial's own words (section 4.4).

**Trials depend on parked screens.** A customer who connects 5 screens in a trial and then buys 2 is over the limit on the licence's first day. Without parked screens they could still publish to all 5 (RES-138). With parked screens, the 3 added last are parked: they keep playing what they have and cannot be published to (the parked-screens design). From the e-mail phase on, each is held 30 days after its own warning e-mail (shared decision 4, DECIDED by Michael, 2026-12-18 ("Approve all")). That is why parked screens are built first (agreed 2026-12-18). The staff tool warns when the licence is granted, and the portal and e-mails warn 14 days ahead of the day, naming the screens (shared decisions 3 and 8, DECIDED by Michael, 2026-12-18 ("Approve all")).

No one but staff grants a trial: the Stripe design has no sign-up (section 8). If an open sign-up is ever designed, its trial's size must come from the server, never from the request (PR #199 section 6.6, item 1).

### 3.3 How long, and when exactly does it end?

**Recommended: 7 or 30 days, nothing else. It starts when it is granted. Its last day is the 7th or the 30th day after the day it starts, in Sydney, and it counts to the end of that day.**

- This matches how phase 1 shows every licence: by its last day, in full, in Sydney time (phase 1 section 4.4). The customer reads "Your trial ends on 25 December" and has all of the 25th.
- The customer always gets at least the full number of days: the rest of the first day is extra.
- No `--from`: a trial that starts later is a trial granted later.

**Extending a trial.** Recommended: staff may move a trial's last day later with `licence-end --until`, up to the 30th day after its first day, and no further. So a 7-day trial can become up to 30 days ("can I have another week?"), but a trial is never longer than 30 days. More than that is a licence. Ending it early with `--now` works as for any licence.

### 3.4 What happens at the end?

**Recommended: the organisation is locked (read-only), exactly as when any licence ends, with words that say it was a trial.**

| | Back to try-out | Locked (recommended) |
|---|---|---|
| What the customer can do | Look and remove | Look and remove: the same |
| The state function | Must learn to ignore an ended trial: a special case | Unchanged: a licence has counted and none counts now |
| Screens paired during the trial | Play their last content for ever: try-out never ends and is never held | Play their last content, then follow the e-mail phase's lapse rule, like every other organisation whose licence ended |
| PR #199 | | The same: "When the trial ends with no payment the organisation is `locked`" (section 6.6, item 5) |

Going back to try-out would let a customer get five screens of free signage for good: take a trial, pair five screens, publish, and let the trial end. Locked keeps one rule for every organisation whose cover has ended. How long the screens play after the end is the residual of item 18.

### 3.5 More than one trial? And voiding

**Recommended: one trial per organisation, ever, and only while the organisation is in try-out** (no licence has counted yet).

- The database holds "one per organisation" with a unique index. The staff tool holds "only in try-out" and says why when it refuses.
- A trial for an organisation whose licence has ended (to win a customer back) is a normal licence with the reason `pilot` or `staff_exception`.
- An organisation in try-out with a licence that starts later may have a trial meanwhile. This is useful: "the contract starts on 1 February, set up the screens now". The trial counts to its own last day, so when the licence starts before that, the two add up; `licence-end --until <the day before the licence's first day>` on the trial prevents it.

**Voiding (shared decision 2, DECIDED by Michael, 2026-12-18 ("Approve all"): "only a licence that was never used may be voided; after first use, staff end it with `--now`").** Today `licence-end --void` accepts any licence that is not void yet, started or not (`plannedEnd`, `scripts/lib/provision.ts`). Voiding a trial that was used would free its one-trial slot and return the organisation to try-out, where screens are never held. The decision closes that for every licence.

- The tool reads "never used" as "has not started": its first instant is still in the future. That is the only test it can make from the row.
- A trial starts the moment it is granted, so under this rule a trial can never be voided. A mistyped trial (wrong plan or screens) is ended with `--now`, its slot stays used, and staff give a `pilot` licence with the right terms if needed. The organisation was named twice when it was granted, so the wrong organisation is not the likely mistake.
- The rule changes phase 1's `licence-end --void` for every licence. Slice T3 builds it if no earlier slice in the build order has.
- The unique index still leaves void trials out, so trials voided before the rule, if any, do not block a new one.

**Not held: one trial per customer.** Staff can create a second organisation for the same customer, and it could have its own trial. While staff create every organisation, staff judge this; the runbook says to look for an earlier organisation of the same customer first (item 21). If an open sign-up is ever designed, it must answer this (PR #199's decision 39 is the start of that answer).

### 3.6 Buying during a trial (shared decision 1)

**DECIDED by Michael, 2026-12-18 ("Approve all"): a licence for an organisation with a running trial starts the day after the trial's last day by default. Staff may choose an earlier first day.**

- `licence-grant` without `--from`, while a trial counts, starts the licence at the first instant after the trial ends and says so. The customer keeps the rest of the trial, and the cover runs on without a break, so the organisation never locks in between.
- `--from <date>` overrides it, today included.
- The Stripe design's offers follow the same default under the same decision: `licence-offer` for an organisation with a running trial sets the offer's first day (`not_before`) to the day after the trial, unless staff give one. That is the Stripe design's command, so it is a change for that design (section 8). _Note, 2026-12-28: as built, not released, such an offer stores no day. The payment sets it: the licence starts the day after the trial's last day as it stands then._
- **With (b), an earlier first day means the two add up** until the trial ends: a 3-screen trial and a 2-screen licence give 5 screens until the trial's last day, then 2. The tool says so and prints the command that ends the trial (`licence-end`, which writes its own audit row): with `--now` when the licence starts today, and with `--until <the day before the licence's first day>` when it starts later. A warning comes first when the licence ends before the trial does and no other licence counts then (decided by Michael, 2026-12-24; before, always `--now`).
- **With (c), an earlier first day stops the trial** the moment the licence starts, with no further command.

### 3.7 What the customer sees

| Where | During a trial | After a trial (locked) |
|---|---|---|
| Banner title | Trial | Trial ended |
| Banner line, everyone | "This is a trial. It ends on 17 January 2027. After that, screens keep playing for now, but nothing can be changed until a licence starts." | "Your trial ended on 17 January 2027. Screens keep playing. Nothing can be changed until a licence starts." |
| Banner, an Owner or an Admin | "Ask TINNOX for a licence to keep going." | "Ask TINNOX for a licence." |
| Banner, an Editor | "An Owner or an Admin of this organisation can ask TINNOX for a licence." | The same |
| Banner, a Viewer | The line alone | The line alone |
| A licence already on file | Added to the line, for every role, and no ask: "A licence starts on 18 January 2027." | In place of the ask: "The next licence starts on ..." |
| A licence on file with fewer screens than are connected | The shared "fewer screens coming" row of the banner table, as for any organisation: from 14 days before, naming the screens that will be parked (shared decisions 3 and 8) | |
| Banner tone | Information; warning from 3 days before the end (shared decision 8: trials warn 3 days and 1 day before) | Warning |
| Licence page, state | "Trial", and "A trial counts now. It ends on 17 January 2027." | "Trial ended", and "The trial ended on 17 January 2027. The organisation is read-only." |
| Licence page, the list | The trial's row says "Trial" in a new Kind column ("Licence" or "Trial") | The same |
| Screens page | "2 of 3 in use", as for any licence | "Screen licences: none now.", as for any locked organisation (changed from "2 of 0 in use" by Michael, 2026-12-23: "Take all five"); the Licence page says "2 in use" |
| A refused write (API message) | Not refused | "This organisation's trial has ended. It is read-only. Ask TINNOX for a licence." |
| The 4th screen of a 3-screen trial | "This trial's 3 screens are in use. Ask TINNOX for a licence, or disconnect a screen." | Not reached: refused as read-only first |

- "During a trial" means the trial is the only licence that counts. If staff started a licence early (3.6), the organisation reads phase 1's licence words, because a licence counts.
- The trial's banner shows for the whole trial, in place of phase 1's "Licence ending soon" banner, which would otherwise show from the first day with words about renewing.
- Every line follows phase 1's rules for the banner: the words that differ by role are Guided entries read by the role's keys (`apps/portal/src/lib/guidance.ts:272-330`), and the dates are Sydney days.
- These are this design's proposal for the "trial" and "trial ended" rows of the one banner table. The e-mail-phase session drafts that table for every state, Michael approves it once, and this build fills in its trial rows as approved (shared decision 9, DECIDED by Michael, 2026-12-18 ("Approve all")).
- The e-mails 3 days and 1 day before a trial ends are the e-mail phase's notices (shared decision 8). It tells a trial from a licence the way the session does here: by the reason `trial`.

### 3.8 How staff start one

**Recommended: with the two commands that already write licences.**

```
npm run provision -- licence-grant --org <id> --org-name "<name>" --trial 30 --plan professional --screens 3 \
  --request-ref TKT-1042 --executed-by michael
npm run provision -- org-create --org-name "<name>" --timezone Australia/Sydney --owner <username>=<name> \
  --request-ref TKT-1042 --executed-by michael --trial 7 --plan essential --screens 2
```

- `--trial 7` or `--trial 30` takes the place of `--until`, `--from` and `--reason`: a trial starts now, its reason is `trial`, and its last day follows from the number.
- `org-create` gains a third form beside `--try-out` and the licence flags. Exactly one of the three is still required, so an organisation is never a try-out, or a trial, by oversight (phase 1 approval 13).
- `licence-grant --reason trial` without `--trial` is refused, so every trial gets the trial's rules.
- Refused with a plain reason, before anything is written: more than 5 screens; an organisation that is not in try-out; an organisation that already has a trial that is not void.
- A repeated command with the same request reference answers "already written" and changes nothing, as for any licence.
- **A warning when screens would be parked (shared decision 3, DECIDED by Michael, 2026-12-18 ("Approve all")).** After any `licence-grant` or `licence-end`, `--trial` included, the tool looks at each coming change of cover on file: the end of the trial, the first day of the licence that follows, the end of any current licence. When one of them leaves the limit below the screens connected now, it prints the day and the numbers: "WARNING: from 18 January 2027 this organisation has 2 screen licences and 5 screens connected now: the 3 added last will be parked." Today's warning, for an organisation over its limit now, stays, with the parked-screens design's addition. If the parked-screens build adds this forward warning first, trials reuse it.
- **A licence contact (shared decision 6, DECIDED by Michael, 2026-12-18 ("Approve all")).** Every path that creates a licence, a trial included, requires at least one licence contact, and each contact confirms their address with one click. The contacts come with the e-mail phase (0035), after trials (0029). So the requirement starts with the e-mail phase for every path at once, and that build must cover `licence-grant --trial` and `org-create --trial` with the others. Until it ships no path requires a contact, and no screen is held anyway. What "confirmed" requires at the moment a licence is created (`org-create` makes the organisation and its first licence together, before any contact could click) is the e-mail phase's rule for every path; a trial follows it.
- After every change the tool prints the organisation's licences, as today, with a trial marked "trial".
- No new command, no new allow-list entry and no change to `AGENTS.md`: both commands are already "provisioning's licence commands" there (section 1).

## 4. The model, for the engineers

### 4.1 Migration 0029

```sql
-- Locks: ACCESS EXCLUSIVE on licence_grant while its reason check is replaced and two checks are
-- added (each reads the table's rows: a handful per organisation), then SHARE while the unique
-- index is built. Only the staff tool writes licence_grant; the API's reads of it wait milliseconds.
ALTER TABLE public.licence_grant
  DROP CONSTRAINT licence_grant_reason_known,
  ADD CONSTRAINT licence_grant_reason_known
    CHECK (reason IN ('contract', 'pilot', 'demo', 'hardware_included', 'staff_exception', 'trial')),
  -- A trial gives 1 to 5 screens.
  ADD CONSTRAINT licence_grant_trial_screens CHECK (reason <> 'trial' OR screens <= 5),
  -- At most 30 days after the day it starts, to the end of that day: 31 days, plus an hour when
  -- Sydney's clocks change, with room. A difference of two instants, as licence_grant_term_max.
  ADD CONSTRAINT licence_grant_trial_term
    CHECK (reason <> 'trial' OR ends_at - starts_at <= interval '32 days');

-- One trial per organisation that is not void. A void trial (ends_at = starts_at) never counted.
-- No clock in the predicate: it is immutable.
CREATE UNIQUE INDEX licence_grant_one_trial
  ON public.licence_grant (org_id) WHERE reason = 'trial' AND ends_at > starts_at;

-- The API reads the reason, so it can tell a trial from a licence (item 5).
GRANT SELECT (reason) ON public.licence_grant TO tinnox_app;
```

- Parked screens take 0028 and build first. The Stripe design's migration (0032) replaces the same reason check and lists both `trial` and `payment`. Its other changes to the table (`offer_id`, `stripe_invoice_id`, and a check that the reason is `payment` exactly when both are set) let a trial row through: both are null on a trial. _Note, 2026-12-28: built so, in the payment migration, under another number._
- No existing row changes, so the `db/upgrade-tests.json` entry names a test that the existing rows still pass and the new checks and the index hold (`packages/db/test/migration-0029.integration.test.ts`).
- The 0026 test pins 0026's reason list against the `LicenceReason` type (`packages/db/test/migration-0026.integration.test.ts:46-55`). That pin becomes `Exclude<LicenceReason, 'trial'>`, because 0026 is unchanged; the 0029 test pins the new list.
- The registers move: the grants snapshot (`packages/db/test/catalogue/grants.json`, one column more for `tinnox_app`), the constraint twins (`tests/integration/twins-registers.ts`) and the contracts' twins (`LICENCE_REASONS`, and two new constants `LICENCE_TRIAL_SCREENS_MAX = 5` and `LICENCE_TRIAL_DAYS = [7, 30]`).
- No `sec.*` function, no new lock name and no change for `tinnox_definer`.

### 4.2 Contracts (`packages/contracts/src/licence.ts`)

- `LICENCE_REASONS` gains `trial`. So the closed detail of `org.licence_grant` accepts it (item 11). No new audit action and no new detail field: the reason and the two instants say it all. The action keeps the `org.licence_*` prefix, as shared decision 11 requires (DECIDED by Michael, 2026-12-18 ("Approve all")).
- `LicenceSummaryItemSchema` gains `kind: 'licence' | 'trial'`. Not the reason: the summary still carries no reason (phase 1 section 6.4), only whether the row is a trial, which the banner says anyway.
- `LicenceSummarySchema` gains `trial: boolean`: while active, only a trial counts now; while locked, every licence that has started was a trial; in try-out, false.
- Both schemas are strict, so an open portal tab from before the release fails to read the new session until it reloads. This release goes out grouped with the other releases that change what the portal reads, with one reload note (shared decision 13, DECIDED by Michael, 2026-12-18 ("Approve all")).

### 4.3 The state function (`packages/domain/src/licence.ts`)

**With (b): no rule changes.** `licenceStateOf` and `licenceStatusOf` keep phase 1's rules and results. `LicenceGrant` gains `trial: boolean`, and one new pure function beside them, `trialCoverOf(grants, now)`, gives the summary's `trial`: true when the state is active and every licence that counts now is a trial, or the state is locked and every licence that has started is a trial. A trial and a licence that count at once add up, as any two licences do.

**With (c), one more step** runs first inside `licenceStateOf` and `licenceStatusOf`:

> **The effective end of a trial** is the earlier of its own end and the start of the first other licence that is not void. When that is at or before the trial's start, the trial never counted, and it is treated as void.

Then every phase 1 rule runs unchanged on the result. The limit is the licence's alone once it has started; `activeUntil` walks through a trial into a licence that starts the moment it ends; `lockedSince` after a trial is its effective end. The step depends on the rows only, not the clock. The portal would show a trial that stopped early as ended, with its effective last day. This is the change to the core rule that the decision sheet says the e-mail phase's dates rely on, so with (c) the e-mail phase works its dates out from the effective end.

Either way, the read-only gate, the claim's limit and the upload, publish and push refusals need no change: they ask whether the state is `active` and what the limit is, and the function answers.

### 4.4 The API

- `apps/api/src/licence.ts` reads `reason` with the other columns and maps it to `trial` (`reason === 'trial'`); the reason itself goes no further.
- `LICENCE_REQUIRED_MESSAGES` (`apps/api/src/auth/permissions.ts:600-604`) gains the after-trial line of section 3.7, chosen when the state is locked and `trial` is true. The publish rejection (`apps/api/src/publishing.ts:1168`) uses the same table.
- `screenLimitMessage` (`apps/api/src/licence.ts`) gains the trial's line of section 3.7.
- No route, permission, lock or audit row changes. The cross-organisation test needs no new case: no route is added.

### 4.5 The staff tool (`scripts/lib/provision.ts`)

- Parsing: `--trial` takes `7` or `30`, and refuses `--until`, `--from` and `--reason` beside it; `--reason trial` without `--trial` is refused; `--screens` above 5 is refused for a trial.
- The trial's period: starts at the database's now; ends at `endOfSydneyDay` of the day that is 7 or 30 days after the Sydney day of the start (`packages/domain/src/licence.ts:221`).
- Before the insert, inside the organisation: refuse unless the state is try-out, and refuse when a trial that is not void exists. The unique index is the backstop against two runs at once; a conflict there is reported as "already has a trial", not as a fault.
- A licence granted without `--from` while a trial counts starts at the trial's end (3.6). With (b) and an earlier `--from`, the report says the two add up until the earlier of their last days and prints the command that ends the trial: with `--now` when the licence starts today, and with `--until <the day before the licence's first day>` when it starts later.
- `licence-end --until` on a trial: refused when the new last day is more than 30 days after the trial's first day.
- `licence-end --void`: refused for a licence that has started (shared decision 2, decided), unless an earlier slice has built it.
- The forward warning of section 3.8.
- The report prints "trial" for a trial. The usage text names `--trial`.
- Not while the Stripe session builds its own commands in the same file (`licence-offer`, `licence-offer-withdraw`); the build order already keeps them apart.

### 4.6 The portal

- `licenceBanner` (`apps/portal/src/lib/licence.ts:79-104`) gains two kinds, `trial` and `trial-ended`, read from `state` and `trial`. The trial's kind takes the place of `ending`.
- `licenceBannerWords` (`apps/portal/src/lib/guidance.ts:303`) gains their words, and the parked line of 3.7 when the licence that follows gives fewer screens than are connected.
- The Licence page: the state pill reads "Trial" or "Trial ended" when `trial` is true; `licenceStateLine` gains the two lines; the list gains a Kind column.
- `inUseLicenceNote` says "A licence lets it change the rest." after a trial, as for a try-out.

### 4.7 What does not change

- **The try-out.** Read-only, never ends, no banner change.
- **Playback.** No player route reads a licence in this design. A trial's screens play during and after it, until the e-mail phase's hold applies to them (item 18), and the 3 of "trial 5, buy 2" are parked by the parked-screens design's rule, not by anything here.
- **Emergency messages.** During a trial the organisation is active, so nothing changes. After it, it is locked, so the limits of shared decision 5 apply once they are built: highest severity only, at most 3 in 24 hours, each at most 60 minutes.
- **The read-only rule.** A trial organisation is active; an ended trial is locked; "look and remove" is the same.
- **Who writes a licence.** Only the staff tool. `tinnox_app` gains one column to read and nothing to write. _Note, 2026-12-28: since the payment phase, built and not released, the API may also have a paid licence written, through `sec.licence_grant_paid` (DEC-50). A trial is still written by the staff tool alone._
- **Audit.** `org.licence_grant` and `org.licence_end`, as today, with the reason `trial`.
- **With (b), the state function's rules.**

## 5. Security

What holds, each something a test or a reviewer can check:

1. A trial is a licence: only the staff tool writes it, under row-level security, with its audit row in the same transaction (phase 1 section 3.5, items 3 to 5).
2. The database refuses a trial over 5 screens, over 32 days, or a second one that is not void, whoever writes it.
3. A trial that has started cannot be voided back into try-out (shared decision 2, decided).
4. The API can read whether a licence is a trial, and still cannot write, lengthen or end one. _Note, 2026-12-28: this stays true of a trial. For a licence, see the note under "Who writes a licence" in section 4.7._
5. The reason reaches no Editor or Viewer as a reason: the session carries `kind` and `trial` only.

What it does not protect against:

- **A trial's screens keep playing after it ends**, at no charge (item 18). Until the e-mail phase ships, for ever: it ships only after the mail provider's review (RES-114), and until then nothing is held in production (shared decision 16). After it, for at least 30 days after the "ended" e-mail is really sent (the e-mail phase design's hold), and for ever on a screen that stays offline, or where no confirmed contact can be sent the e-mail. Shared decision 6 requires a contact on every new trial from the e-mail phase on; a trial granted before then has none until one is recorded. Bounded by 5 screens and one trial per organisation.
- **With (b), a licence started early adds to the trial** until the trial ends: at most 5 extra screens for at most 30 days, and only when staff choose an earlier first day and do not end the trial. The tool says so each time. Not proposed as a residual: it is a staff choice, printed and audited.
- **One trial per organisation, not per customer.** While staff create every organisation, staff judge. Recorded here and in the runbook, not as a residual (item 21).
- **The reason grant.** Phase 1 kept the reason from `tinnox_app` so that "a hijacked API process then cannot read them for any organisation" (0026 header). That process can already read every licence's reason through `audit_event` (control B26.5 says so), so reading the column adds nothing it could not read before. Control B26.4 and B26.5 are reworded (item 19).
- **RES-136 does not grow.** It is accepted everywhere the licence is read without a lock (shared decision 10, DECIDED by Michael, 2026-12-18 ("Approve all")). A trial ends by the clock, not by a staff write, so there is no write to race; the read-only gate judges the clock inside the write's own transaction, as for any licence that reaches its last day.

## 6. Tests

- **Unit, `packages/domain`:** `trialCoverOf` across a trial alone, a trial with a licence that starts after it, during it and on its last instant, an ended trial, and a trial followed by an ended licence. With (c), the effective end across the same cases.
- **Unit, the tool:** parsing of `--trial` and its refusals; the period at each side of a Sydney clock change; the 30-day bound of an extension; the default start of a licence during a trial and its override; the forward warning; `--void` refused once started.
- **Integration, on a private database** (never the shared `tinnox_test`): the 0029 checks and index; the grants snapshot; `licence-grant --trial` and `org-create --trial` with their audit rows and refusals; two runs at once; the session's `trial` and `kind`; a trial organisation writes, claims up to its screens and is refused the next; after the trial, the gate refuses with the trial's message; a licence granted during the trial starts the day after it; with an earlier `--from`, the limit is the sum until the trial ends; "trial 5, buy 2" parks 3 on the licence's first day.
- **Portal component tests:** the banner and the Licence page for each case of section 3.7, for each role.
- **Controls:** part **B26.7** for trials, with tagged tests and mutations, for example `second-trial-allowed`, `trial-screens-unbounded`, `trial-voided-after-start` and `licence-during-trial-starts-now` (item 19).

## 7. Build order and rollout

Each slice is built, tested and reviewed alone, after Michael's yes to section 9, and after parked screens are built.

| Slice | What | Needs first |
|---|---|---|
| T1 | Contracts and `trialCoverOf` (with (c): the effective end) | Parked screens merged; items 1, 3, 6 to 8 |
| T2 | Migration 0029, the grant, the registers, the 0026 pin | T1; items 4, 5 |
| T3 | The staff tool: `--trial`, the default start, the extension bound, the void rule, the forward warning, the report | T2; items 9 to 11, 13 to 15 |
| T4 | The API: the reason read, the session fields, the messages | T3 |
| T5 | The portal: banner, Licence page, words | T4; item 12 |
| T6 | Documents: control B26.7, the residual, the runbook (operations checklist section 7.2), the decision row | T5; items 18 to 21 |

Production has no customers yet. Migrate, then start the new API, as phase 1 did: an API from before 0029 never reads the reason and still works. The portal change goes out grouped with the other portal-reading releases, with one reload note (shared decision 13, decided).

## 8. Left to other designs

- **Parked screens** (build order 1). Trials rely on it for "trial 5, buy 2". It adds "(the N screens added last are parked)" to the tool's over-limit warning; this design adds the warning before the day (3.8), unless parked screens builds that first.
- **The e-mail phase** (build order 3). An ended trial is locked, so the e-mail phase's notices and hold apply to it. It sends the trial's e-mails 3 days and 1 day before the end (shared decision 8), drafts the one banner table whose trial rows this build fills (shared decision 9), and brings the contact requirement for every path, both trial commands included (shared decision 6; 3.8). A trial granted before it ships needs a contact recorded then. With (c), it works its dates out from a trial's effective end.
- **Stripe** (build order 5). Its answer of 2026-12-17: this design fits it. It has no sign-up and no Stripe trial; nothing but staff writes a trial; a paid licence is a row with the reason `payment`, written by one `sec.*` function that inserts one row per paid invoice and never reads or changes another row. Its migration (0032) lists `trial` and `payment`. Its session gains `renewsAt`, which the trial's banner leaves alone. Under shared decision 1 (decided), its `licence-offer` sets an offer's first day to the day after a running trial by default (3.6). _Note, 2026-12-28: version S is built, not released. Its function also reads the organisation's other licences, to find the first day, and changes none. Its session gains `paidUntil` and `payInvoice`, not `renewsAt`, which waits for the full version. An offer written during a trial stores no day: the licence starts after the trial's last day as it stands when the payment comes._
- **An open sign-up (PR #199), if one is ever designed.** It would decide whether sign-up starts a trial, who writes the row, how its size comes from the server, one trial per customer, and whether a trial organisation started by a stranger may add alert e-mail addresses (PR #199 section 6.6, item 6). The database's trial caps and one-trial index hold for any writer.

## 9. What needs Michael's yes

The repository's rule: a migration, a closed-list change, a grant, an audit detail change, a residual, an `AGENTS.md` change and a decision-register row are the owner's to approve. Each item has a recommendation.

**Michael's answer, 2026-12-18.** Asked "For trials: approve option (b), the slim trial, and its items as recommended?", he answered: "Approve (b) and all". So item 1 is (b), and staff use `pilot` licences (a) until it is built; items 2 to 7, 9 to 12 and 18 to 21 are approved as recommended; item 8 is no, as (b) implies; item 18 is accepted as a residual, owner Michael, review 2027-03-12; for item 20 the decision row is drafted now (appendix A) and written into `docs/decisions-2026-11.md` only on his later word. Items 13 to 17 were already settled by the shared decisions.

**Michael's answers, 2026-12-20.** Asked "Take Fable's two recommendations for trials?", he answered: "Yes, both". The staff tool takes no lock, and the race between a trial and a licence granted at the same moment is a residual (RES-145, owner Michael, review 2027-03-12), with a runbook step after every grant; and the browser tests get a test-only helper (`tests/e2e/support/licence.ts`). Item 18's residual is RES-144.

**A. The first choice.**

| # | Item | Recommended | The other ways |
|---|---|---|---|
| 1 | How much to build (section 2): (a) pilot licences now, trials later, no code; (b) a slim trial; (c) the full trial, with the state-rule change | **(b). APPROVED by Michael, 2026-12-18 ("Approve (b) and all")**; staff use (a) until it is built | (a) for good; or (c) |

**B. If (b) or (c).** None of these is needed for (a).

| # | Item | Recommended | The other way |
|---|---|---|---|
| 2 | A trial is a row of `licence_grant` with the reason `trial`: a change to the closed list of reasons (3.1) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | A new `kind` column; or a separate table |
| 3 | Size: 7 or 30 days, nothing else; starts when granted; last day the 7th or 30th day after the first, in Sydney, counted in full; 1 to 5 screens, chosen by staff; a plan, as any licence (3.2, 3.3) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | Exactly 7 × 24 or 30 × 24 hours from the grant; or a fixed number of screens |
| 4 | Migration 0029 as in 4.1: the reason list, a trial gives at most 5 screens and lasts at most 32 days of 24 hours, and one trial per organisation that is not void (a unique index) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | The same without the index, held by the tool alone |
| 5 | Grant `tinnox_app` `SELECT (reason)` on `licence_grant`, so the API can tell a trial from a licence; the session still carries no reason (4.2, section 5) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes. The API process can already read every reason through `audit_event`) | A new column `kind` with its own `SELECT`, and the reason stays hidden |
| 6 | One trial per organisation, ever, and only while the organisation is in try-out (3.5) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | Also for a locked organisation; or more than one |
| 7 | When a trial ends the organisation is locked, not back in try-out (3.4) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | Back to try-out: its screens play for good, and the state function needs a special case |
| 8 | (c) only: a trial stops counting from the first moment any other licence starts, in the state function (4.3) | **No. APPROVED by Michael, 2026-12-18 ("Approve (b) and all")**, as (b) implies | Yes, with (c) |
| 9 | Staff may extend a trial with `licence-end --until`, up to 30 days after its first day, never further (3.3) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | No extension |
| 10 | `licence-grant --trial 7\|30` and `org-create --trial 7\|30` (a third form beside `--try-out` and the licence flags); `--reason trial` alone refused. No new command and no `AGENTS.md` change (3.8) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | A new `trial-grant` command, with its own allow-list entries and an `AGENTS.md` change |
| 11 | The audit detail of `org.licence_grant` accepts the reason `trial`; no new action, no new field (4.2). The `org.licence_*` prefix is DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 11; whether a trial needs its own action is still open | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | A new action `org.licence_trial_grant` |
| 12 | The session gains `trial` and each listed licence gains `kind`, so the portal can show the trial rows; the API's two messages of 3.7. The banner's trial rows are approved with the one banner table the e-mail-phase session drafts (shared decision 9), and the trial banner warns from 3 days before the end (shared decision 8), both DECIDED by Michael, 2026-12-18 ("Approve all") | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | Keep phase 1's licence words for trials too |

**C. The shared decisions, as they apply to trials.** Each is answered once for all the licence designs; these are their trial parts. All five are settled: shared decisions 1, 2, 3 and 6 were DECIDED by Michael, 2026-12-18 ("Approve all"), and the build order was decided the same day ("Yes, that order").

| # | Item | Recommended | The other way |
|---|---|---|---|
| 13 | Voiding (shared decision 2): only a licence that has not started may be voided; after it starts, staff end it with `--now`. A trial starts when granted, so it is never voided: a mistyped trial is ended with `--now`, its slot stays used, and staff give a `pilot` licence instead. Changes `licence-end --void` for every licence (3.5) | **DECIDED by Michael, 2026-12-18 ("Approve all")** | |
| 14 | Buying during a trial (shared decision 1): a licence granted while a trial counts starts the day after the trial's last day unless staff give `--from`; the Stripe design's offers default the same way (3.6) | **DECIDED by Michael, 2026-12-18 ("Approve all")** | |
| 15 | Fewer screens than connected (shared decision 3): the tool warns, after any grant or end, of each coming day on which the limit falls below the screens connected now, with how many will be parked; the trial's banner says it too (3.7, 3.8) | **DECIDED by Michael, 2026-12-18 ("Approve all")** | |
| 16 | Trials are built after parked screens, which stops "trial 5, buy 2" publishing to 5 (3.2) | **DECIDED by Michael, 2026-12-18** ("Yes, that order") | |
| 17 | Licence contact (shared decision 6): every path that creates a licence, a trial included, requires at least one licence contact, which then confirms by link; for a trial, on both commands, from the e-mail phase on, which brings the contacts and builds the requirement for every path (3.8) | **DECIDED by Michael, 2026-12-18 ("Approve all")**; reworded 2026-12-21 ("Take them all") | |

**D. Limits and records.**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 18 | A residual: a trial's screens keep playing their last content after it ends, at no charge: for ever until the e-mail phase ships (after the mail provider's review, RES-114, shared decision 16); after it, for at least 30 days after the "ended" e-mail is really sent, and for ever on a screen that stays offline or where no confirmed contact can be sent the e-mail (section 5). Bounded by 5 screens and one trial per organisation. Owner Michael; review 2027-03-12 (DECIDED by Michael, 2026-12-18 ("Approve all"), shared decision 15) | **Accepted as a residual. APPROVED by Michael, 2026-12-18 ("Approve (b) and all")**; owner Michael, review 2027-03-12 | Treat it as covered by DEC-26 and DEC-50 ("screens keep playing"), with no residual; or wait to build trials until the holding screen exists |
| 19 | Control part B26.7 for trials (the caps, one per organisation, the void rule, the default start) with tagged tests and mutations; B26.4 and B26.5 reworded for the reason grant | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | No control change: trials are tested but not registered |
| 20 | A decision-register row for trials, drafted in appendix A, written into `docs/decisions-2026-11.md` only on Michael's approval of its words. One pass over the register in build order is DECIDED by Michael, 2026-12-18 ("Approve all") (shared decision 12) | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")**: drafted now as appendix A; written into the register only on Michael's later word | No row: this document is the record |
| 21 | One trial per organisation, not per customer: no residual while staff create every organisation; the runbook says to look for an earlier organisation of the same customer before granting a trial | **APPROVED by Michael, 2026-12-18 ("Approve (b) and all")** (Yes) | Register it as a residual now |

**E. Not asked now.**

- How an open sign-up would start a trial (section 8): only if one is ever designed. The Stripe design has none.
- Whether a trial gives different features from a licence of its plan: no limit differs by plan in phase 1. When plans gain features, a trial gives its plan's, unless a later decision makes a trial profile (PR #199 section 6.6, item 4).

## Appendix A. The decision row, DRAFT (for option (b))

Drafted on Michael's approval of item 20 (2026-12-18, "Approve (b) and all"). It is written into `docs/decisions-2026-11.md` only on his later word, in build order, with the next free number then.

| ID | Decision | Source | Status | Affected docs |
|---|---|---|---|---|
| DEC-5x | **Licence trials: 7 or 30 days of full use, granted by TINNOX staff.** The number is the next free one when the row is written, in the build order Michael agreed on 2026-12-18. "Later on we can have a 7d 30d trial function"; "Try out will not end". A trial is a licence (DEC-50) with the reason `trial`: TINNOX staff grant it with the provisioning tool, with its audit row in the same transaction, and the running API can only read it. It gives 1 to 5 screens, starts when granted, and counts to the end of the 7th or the 30th day after the day it starts, in Sydney time; staff may extend it to 30 days, never further. An organisation has at most one trial, and only while it is in try-out; once started, a trial is ended early, never voided. A licence granted during a trial starts the day after it unless staff choose an earlier day, and then the two add up until the trial ends. When a trial ends with nothing after it, the organisation is locked (read-only), as when any licence ends, and the portal says the trial ended; the try-out is unchanged and still never ends. Trials are built after parked screens, so screens beyond a smaller licence that follows a trial are parked. A trial's screens keep playing after it ends until the e-mail phase's holding screen applies (RES-1xx); from the e-mail phase on, a trial needs at least one licence contact, which then confirms by link, and the banner and e-mails warn 3 days and 1 day before it ends. | Michael, 16 December 2026 (DEC-50's words) and 18 December 2026 (the build order); `docs/licence-trials-design.md` and Michael's answers to its section 9 | DECIDED by Michael, 2026-12-18 ("Approve (b) and all") | licence-trials-design, licence-phase-1-build-spec, control-matrix, operations-and-release-checklist |
