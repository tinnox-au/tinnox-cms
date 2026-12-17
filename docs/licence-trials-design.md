# Licence trials (7 and 30 days): design

Date: 2026-12-17. Branch: `claude/licence-trials-b2525e`, from `origin/main` at `24e2171` (licence phase 1, PR #206). Status: **PROPOSED.** Nothing is built. Every item of section 9 waits for Michael's yes.

**How to read this.** Section 0 is the whole thing in plain words. Section 1 is what Michael said. Section 2 answers the six questions the design had to answer, each with a recommendation. Sections 3 to 7 are for the engineers and the reviewer. Section 8 is what this design leaves to the Stripe session and the other licence sessions. Section 9 lists everything that needs Michael's yes, numbered, each with a recommendation. Appendix A is the drafted decision row.

**How to read the evidence.** A path such as `packages/domain/src/licence.ts:102` is a file and line at commit `24e2171`. "Phase 1" is `docs/licence-phase-1-build-spec.md` and DEC-50 of `docs/decisions-2026-11.md`. "PR #199" is the draft self-serve design `docs/self-serve-signup-and-billing-design.md` on branch `claude/subscription-org-join-flow-f2acc5` (PROPOSED, not merged); its section numbers are its own.

## 0. Summary

1. **A trial is a licence that TINNOX staff grant for 7 or 30 days.** For that time the organisation is active: it can upload, connect screens, publish and change everything, as with any licence.
2. **It is a row of the licence table, with the reason `trial`.** It has a licence number, a plan, a number of screens, a first day and a last day, like every licence. No new table.
3. **A trial gives 1 to 5 screens.** Staff choose the number when they grant it.
4. **A trial starts when it is granted.** Its last day is the 7th or the 30th day after the day it starts, in Sydney time. Granted on 17 December 2026, a 7-day trial's last day is 24 December, and a 30-day trial's last day is 16 January 2027.
5. **When a trial ends, the organisation is locked**, read-only, as when any licence ends. It does not go back to try-out. Screens keep playing. The banner says "Your trial ended on ...", not "Your licence ended".
6. **One trial per organisation, ever, and only for an organisation in try-out.** A trial that staff voided by mistake does not count.
7. **A trial stops counting the moment a real licence starts.** So a customer who buys during a trial moves onto the licence on its first day, the trial's screens never add to the licence's, and nobody has to end the trial by hand.
8. **Staff grant one with the commands they already have:** `licence-grant ... --trial 30`, or `org-create ... --trial 30` for a new organisation. No new command.
9. **The existing try-out does not change.** It stays read-only and never ends ("Try out will not end").
10. **Payment and sign-up are not touched.** The Stripe session's design (PROPOSED) has no sign-up and no Stripe trial: staff create every organisation and grant every trial. A paid licence stops a trial like any other licence. If an open sign-up is ever designed (PR #199), it can start the same trial through the same table (section 8).

## 1. What Michael said

| Topic | Michael's words | Where |
|---|---|---|
| The try-out now | "We make it read only for now" | Phase 1, section 1; DEC-50 |
| Trials later | "Later on we can have a 7d 30d trial function" | The same |
| The try-out stays | "Try out will not end" | The same |
| Trial size, in the sign-up discussion | "30 days for N screens" (as PR #199 section 6.6 quotes him) | PR #199, option B |

So a trial is something new beside the try-out, not a change to it: a fixed number of days of full use. It does not replace the read-only try-out, which stays the way to look around before anything is agreed.

## 2. The six questions

### 2.1 A licence row, or a separate record?

**Recommended: a licence row with the reason `trial`.** A trial says exactly what a licence says: a plan, a number of screens, a first day and a last day. Everything phase 1 built for a licence then works for a trial unchanged: the screen limit at the pairing claim, the read-only gate, the session summary, the licence number, the audit rows, voiding a mistake, and the rule that only the staff tool writes a licence.

What makes a trial different is held in three places:

- **the database**: the closed list of reasons gains `trial`; a trial gives at most 5 screens and lasts at most 32 days of 24 hours (room for 30 days, the rest of the first day and a clock change); and one organisation has at most one trial that is not void (section 3.1);
- **the state function**: a trial stops counting when any other licence starts (section 3.3);
- **the staff tool**: a trial is 7 or 30 days, starts now, and is granted only to an organisation in try-out (section 3.5).

**The other ways.**

- *A separate `trial` table.* It would repeat every column, bound, policy, grant, audit action and command of `licence_grant`, and the state function would read two tables. Nothing is gained.
- *A new column `kind` (`licence` or `trial`) instead of a reason.* It keeps the reason column hidden from the API (item 3 below), at the cost of one more column and a reason for a trial that means nothing (one of the five, chosen arbitrarily). See section 9, item 3.
- *A plan `trial`.* The plan is the product tier being tried, and later it decides features (PR #199's limits profiles). A trial of Professional should still say Professional.

This is also what PR #199 assumed: "a trial is a grant with the reason `trial`" (its section 6.6), and phase 1's spec says changing a closed list later "is a small migration" (section 10, item 11).

### 2.2 How many screens?

**Recommended: staff choose 1 to 5 screens; the database refuses more.** Five is enough to try a menu board, a reception screen and a meeting-room sign, and it caps what a free trial can cost (PR #199 section 6.6, item 9: "the screen count caps it"). A larger evaluation, such as a tender pilot of 20 screens, is a normal licence with the reason `pilot`, as today.

The trial gives the screens to the same pool as any licence. "3 of 3 in use" shows on the Screens page, and the 4th claim is refused with the trial's own words (section 3.4).

No one but staff grants a trial: the Stripe session's design has no sign-up (section 8). If an open sign-up is ever designed, its trial's size must come from the server, never from the request (PR #199 section 6.6, item 1).

### 2.3 How long, and when exactly does it end?

**Recommended: 7 or 30 days, nothing else. It starts when it is granted. Its last day is the 7th or the 30th day after the day it starts, in Sydney, and it counts to the end of that day.**

- This matches how phase 1 shows every licence: by its last day, in full, in Sydney time (phase 1 section 4.4). The customer reads "Your trial ends on 24 December" and has all of the 24th.
- The customer always gets at least the full number of days: the rest of the first day is extra.
- No `--from`: a trial that starts later is a trial granted later.

**Extending a trial.** Recommended: staff may move a trial's last day later with `licence-end --until`, up to the 30th day after its first day, and no further. So a 7-day trial can become up to 30 days ("can I have another week?"), but a trial is never longer than 30 days. More than that is a licence. Ending it early (`--now`) and voiding it (`--void`) work as for any licence.

### 2.4 What happens at the end?

**Recommended: the organisation is locked (read-only), exactly as when any licence ends, with words that say it was a trial.**

| | Back to try-out | Locked (recommended) |
|---|---|---|
| What the customer can do | Look and remove | Look and remove: the same |
| The state function | Must learn to ignore an ended trial: a special case | Unchanged: a licence has counted and none counts now |
| Screens paired during the trial | Play their last content for ever: try-out never ends and is never held | Play their last content, then follow the lapse rule of the e-mail phase (the holding screen after warning e-mails), like every other organisation whose licence ended |
| PR #199 | | The same: "When the trial ends with no payment the organisation is `locked`" (section 6.6, item 5) |

Going back to try-out would let a customer get five screens of free signage for good: take a trial, pair five screens, publish, and let the trial end. Locked keeps one rule for every organisation whose cover has ended.

In phase 1 the difference is only in words, because try-out and locked are both read-only and screens keep playing in both. It matters when the e-mail phase builds the holding screen.

### 2.5 More than one trial?

**Recommended: one trial per organisation, ever, and only while the organisation is in try-out** (no licence has counted yet).

- A trial voided by staff never counted, so it does not use up the organisation's one trial. A trial ended early with `--now` did count, so it does.
- A trial for an organisation whose licence has ended (to win a customer back) is a normal licence with the reason `pilot` or `staff_exception`. Under the rule of section 2.6 a trial would not count there anyway.
- An organisation in try-out with a licence that starts later may have a trial until that licence starts. This is useful: "the contract starts on 1 February, set up the screens now".
- The database holds "one per organisation" with a unique index. The staff tool holds "only in try-out" and says why when it refuses.
- **Not held: one trial per customer.** Staff can create a second organisation for the same customer, and it could have its own trial. While staff create every organisation, staff judge this. If an open sign-up is ever designed, it must answer this (PR #199's one-address-one-account rule, its decision 39, is the start of that answer).

### 2.6 A trial and a licence at the same time

**Recommended: a trial stops counting from the first moment any other licence starts.** This rule lives in the pure state function (section 3.3), so it holds whoever writes the licence: staff today, and the Stripe session's paid licences (reason `payment`) later.

- A customer who pays on day 10 of a 30-day trial is on the licence from the licence's first day. Its screens are the licence's, not the licence's plus the trial's.
- A paid licence starts when it is paid, or at its offer's first day if that is later (the Stripe design's `not_before`). So staff who want the customer to keep the rest of the trial set the offer's first day to the day after the trial's last day; otherwise paying ends the trial at once.
- Nobody has to end the trial by hand, and the payment flow never writes to the trial's row: the Stripe design's one write inserts one `payment` row per paid invoice and never reads or changes another row (its answer of 2026-12-17). PR #199 section 6.2 proposed the same rule for the same reason: "So the sync never has to end a trial row, and the one-writer rule stays true".
- A licence granted ahead of time, starting after the trial ends, changes nothing: the trial runs to its last day, then the licence starts. If the licence starts the day after, the cover is unbroken and the organisation never locks.
- The portal shows the trial's last day as the day before the licence started, and its status as ended, because that is when it stopped counting (section 3.4). The staff tool prints both the stored end and the effective one.

### 2.7 What the customer sees

| Where | During a trial | After a trial (locked) |
|---|---|---|
| Banner title | Trial | Trial ended |
| Banner line, everyone | "This is a trial. It ends on 16 January 2027. After that, screens keep playing, but nothing can be changed until a licence starts." | "Your trial ended on 16 January 2027. Screens keep playing. Nothing can be changed until a licence starts." |
| Banner, an Owner or an Admin | "Ask TINNOX for a licence to keep going." | "Ask TINNOX for a licence." |
| Banner, an Editor | "An Owner or an Admin of this organisation can ask TINNOX for a licence." | The same |
| Banner, a Viewer | The line alone | The line alone |
| A licence already on file | In place of the ask: "A licence starts on 17 January 2027." | In place of the ask: "The next licence starts on ..." |
| Banner tone | Information, for the whole trial | Warning |
| Licence page, state | "Trial", and "A trial counts now. It ends on 16 January 2027." | "Trial ended", and "The trial ended on 16 January 2027. The organisation is read-only." |
| Licence page, the list | The trial's row says "Trial" in a new Kind column ("Licence" or "Trial") | The same |
| Screens page | "2 of 3 in use", as for any licence | "2 of 0 in use", as for any locked organisation |
| A refused write (API message) | Not refused | "This organisation's trial has ended. It is read-only. Ask TINNOX for a licence." |
| The 4th screen of a 3-screen trial | "This trial's 3 screens are in use. Ask TINNOX for a licence, or disconnect a screen." | Not reached: refused as read-only first |

- The trial's banner shows for the whole trial, in place of phase 1's "Licence ending soon" banner, which would otherwise show from the first day (a trial is always within 60 days of its end) with words about renewing.
- Every line follows phase 1's rules for the banner: the words that differ by role are Guided entries read by the role's keys (`apps/portal/src/lib/guidance.ts:272-330`), and the dates are Sydney days.
- The words are a draft. Michael may change any of them (section 9, item 11).

### 2.8 How staff start one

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
- After every change the tool prints the organisation's licences, as today, with a trial marked "trial" and, when a licence has started since, the day it stopped counting.
- No new command, no new allow-list entry and no change to `AGENTS.md`: both commands are already "provisioning's licence commands" there (section 1).

## 3. The model, for the engineers

### 3.1 Migration 0027

The number is the next free one at merge. The Stripe design also names 0027 and reserves nothing; the e-mail and parked-screens sessions may add migrations too. Whoever builds first takes 0027 and the other renumbers (a new file is "numbered above `origin/main`'s", `npm run check:migrations`). **Both this migration and the Stripe design's replace `licence_grant_reason_known`:** whichever merges second must list both `trial` and `payment`. The Stripe design's other changes to the table (`offer_id`, `stripe_invoice_id`, and a check that the reason is `payment` exactly when both are set) let a `trial` row through unchanged: both are null on a trial.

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

-- One trial per organisation that is not void. A voided trial (ends_at = starts_at) never counted,
-- so it leaves room for a new one. No clock in the predicate: it is immutable.
CREATE UNIQUE INDEX licence_grant_one_trial
  ON public.licence_grant (org_id) WHERE reason = 'trial' AND ends_at > starts_at;

-- The API reads the reason, so the state function can tell a trial from a licence (item 3).
GRANT SELECT (reason) ON public.licence_grant TO tinnox_app;
```

- No existing row changes, so the `db/upgrade-tests.json` entry names a test that the existing rows still pass and the new checks and the index hold (`packages/db/test/migration-0027.integration.test.ts`).
- The 0026 test pins 0026's reason list against the `LicenceReason` type (`packages/db/test/migration-0026.integration.test.ts:46-55`). That pin becomes `Exclude<LicenceReason, 'trial'>`, because 0026 is unchanged; the 0027 test pins the new list.
- The registers move: the grants snapshot (`packages/db/test/catalogue/grants.json`, one column more for `tinnox_app`), the constraint twins (`tests/integration/twins-registers.ts`) and the contracts' twins (`LICENCE_REASONS`, two new constants `LICENCE_TRIAL_SCREENS_MAX = 5` and `LICENCE_TRIAL_DAYS = [7, 30]`).
- No `sec.*` function, no new lock name and no change for `tinnox_definer`.

### 3.2 Contracts (`packages/contracts/src/licence.ts`)

- `LICENCE_REASONS` gains `trial`. So the closed detail of `org.licence_grant` accepts it (item 10). No new audit action and no new detail field: the reason and the two instants say it all.
- `LicenceSummaryItemSchema` gains `kind: 'licence' | 'trial'`. Not the reason: the summary still carries no reason (phase 1 section 6.4), only whether the row is a trial, which the banner says anyway.
- `LicenceSummarySchema` gains `trial: boolean`: while active, the cover now is a trial; while locked, the only licence that ever counted was a trial; in try-out, false.
- Both schemas are strict, so an open portal tab from before the release fails to read the new session until it reloads. Phase 1's release note already says to reload open tabs.

### 3.3 The state function (`packages/domain/src/licence.ts`)

`LicenceGrant` gains `trial: boolean`. One new pure step runs first, inside `licenceStateOf` and `licenceStatusOf`:

> **The effective end of a trial** is the earlier of its own end and the start of the first other licence that is not void. When that is at or before the trial's start, the trial never counted, and it is treated as void.

Then every rule of phase 1 runs unchanged on the result. So:

- the screen limit is the trial's screens while only the trial counts, and the licence's alone once a licence has started;
- `activeUntil` walks through a trial into a licence that starts the moment the trial ends;
- `lockedSince` after a trial is the trial's effective end;
- the step depends on the rows only, not the clock, so the session, the gate and the claim judge a trial the same way at every moment.

`LicenceStateResult` gains `trial` (the meaning of section 3.2). `licenceStatusOf` takes the organisation's other licences, so a trial that stopped when a licence started reads `ended`, and its summary item carries the effective end.

The read-only gate, the claim's limit and the upload, publish and push refusals need no change: they ask whether the state is `active` and what the limit is, and the function answers.

### 3.4 The API

- `apps/api/src/licence.ts` reads `reason` with the other columns and maps it to `trial` (`reason === 'trial'`); the reason itself goes no further.
- `LICENCE_REQUIRED_MESSAGES` (`apps/api/src/auth/permissions.ts:600-604`) gains the after-trial line of section 2.7, chosen when the state is locked and `trial` is true. The publish rejection (`apps/api/src/publishing.ts:1168`) uses the same table.
- `screenLimitMessage` (`apps/api/src/licence.ts`) gains the trial's line of section 2.7.
- No route, permission, lock or audit row changes. The cross-organisation test needs no new case: no route is added.

### 3.5 The staff tool (`scripts/lib/provision.ts`)

- Parsing: `--trial` takes `7` or `30`, and refuses `--until`, `--from` and `--reason` beside it; `--reason trial` without `--trial` is refused; `--screens` above 5 is refused for a trial.
- The period: starts at the database's now; ends at `endOfSydneyDay` of the day that is 7 or 30 days after the Sydney day of the start (`packages/domain/src/licence.ts:221`).
- Before the insert, inside the organisation: refuse unless the state is try-out, and refuse when a trial that is not void exists. The unique index is the backstop against two runs at once; a conflict there is reported as "already has a trial", not as a fault.
- `licence-end --until` on a trial: refused when the new last day is more than 30 days after the trial's first day.
- The report prints "trial" and, for a trial that stopped when a licence started, its effective end.
- The usage text names `--trial`.

### 3.6 The portal

- `licenceBanner` (`apps/portal/src/lib/licence.ts:79-104`) gains two kinds, `trial` and `trial-ended`, read from `state` and `trial`. The trial's kind takes the place of `ending`.
- `licenceBannerWords` (`apps/portal/src/lib/guidance.ts:303`) gains their words.
- The Licence page: the state pill reads "Trial" or "Trial ended" when `trial` is true; `licenceStateLine` gains the two lines; the list gains a Kind column.
- `inUseLicenceNote` says "A licence lets it change the rest." after a trial, as for a try-out.

### 3.7 What does not change

- **The try-out.** Read-only, never ends, no banner change.
- **Playback.** No player route reads a licence. A trial's screens play during and after it, as every screen does in phase 1 (DEC-26, DEC-50).
- **The read-only rule.** A trial organisation is active; an ended trial is locked; "look and remove" is the same.
- **Who writes a licence.** Only the staff tool. `tinnox_app` gains one column to read and nothing to write.
- **Audit.** `org.licence_grant` and `org.licence_end`, as today, with the reason `trial`.

## 4. Security

What holds, each something a test or a reviewer can check:

1. A trial is a licence: only the staff tool writes it, under row-level security, with its audit row in the same transaction (phase 1 section 3.5, items 3 to 5).
2. The database refuses a trial over 5 screens, over 32 days, or a second one that is not void, whoever writes it.
3. A trial never adds to a licence's screens: the state function stops it when a licence starts.
4. The API can read whether a licence is a trial, and still cannot write, lengthen or end one.
5. The reason reaches no Editor or Viewer as a reason: the session carries `kind` and `trial` only.

What it does not protect against:

- **A trial's screens keep playing after it ends**, at no charge, until the e-mail phase's holding screen applies to them, and for ever on a screen that stays offline. Bounded by 5 screens and one trial per organisation. Proposed as a residual (item 12).
- **One trial per organisation, not per customer.** While staff create every organisation, staff judge. Recorded here and in the runbook, not as a residual (item 15). An open sign-up, if one is ever designed, must answer it.
- **The reason grant.** Phase 1 kept the reason from `tinnox_app` so that "a hijacked API process then cannot read them for any organisation" (0026 header). That process can already read every licence's reason through `audit_event` (control B26.5 says so), so reading the column adds nothing it could not read before. Control B26.4 and B26.5 are reworded (item 13).
- **RES-136 does not grow.** A trial ends by the clock, not by a staff write, so there is no write to race; the read-only gate judges the clock inside the write's own transaction, as for any licence that reaches its last day.

## 5. Tests

- **Unit, `packages/domain`:** the effective end (a licence starting during a trial, before it, after it, on its last instant, voided later; two trials; no trial); the state, limit, `activeUntil`, `lockedSince` and `trial` across each; the status of a trial that stopped.
- **Unit, the tool:** parsing of `--trial`, its refusals, the period at each side of a Sydney clock change, the 30-day bound of an extension.
- **Integration, private database** (never the shared `tinnox_test`): the 0027 checks and index; the grants snapshot; `licence-grant --trial` and `org-create --trial` with their audit rows and refusals; two runs at once; the session's `trial` and `kind`; a trial organisation writes, claims up to its screens and is refused the next; after the trial, the gate refuses with the trial's message; a licence granted during the trial takes over the limit on its first day.
- **Portal component tests:** the banner and the Licence page for each case of section 2.7, for each role.
- **Controls:** B26 gains a part for trials with tagged tests and mutations, for example `trial-counts-beside-a-licence`, `second-trial-allowed` and `trial-screens-unbounded` (item 13).

## 6. Build order

Each slice is built, tested and reviewed alone, after Michael's yes to section 9.

| Slice | What | Needs first |
|---|---|---|
| T1 | Contracts and the state function's effective end | Items 1, 4 to 7 |
| T2 | Migration 0027, the grant, the registers, the 0026 pin | T1; items 2, 3, 5 |
| T3 | The staff tool: `--trial`, the extension bound, the report | T2; items 8 to 10; not while the Stripe session builds its commands in the same file |
| T4 | The API: the reason read, the session fields, the messages | T3 |
| T5 | The portal: banner, Licence page, words | T4; item 11 |
| T6 | Documents: control B26, residual, runbook (operations checklist section 7.2), decision row | T5; items 12 to 14 |

## 7. Rollout

Production has no customers yet. Migrate, then start the new API, as phase 1 did: an API from before 0027 never reads the reason and still works. Reload open portal tabs after the release.

## 8. Left to other sessions

- **Payment (the Stripe session, `docs/licence-stripe-design.md` on branch `claude/licence-stripe-dd1572`, PROPOSED).** Its answer of 2026-12-17: this design fits it as written. There is no sign-up: staff create every organisation (DEC-50), and payment is a staff-written offer that the Owner pays. No Stripe trial and no `trialing` status is ever used. Nothing but staff writes a trial. A paid licence is a `licence_grant` row with the reason `payment`, written by one new `sec.*` function that inserts one row per paid invoice and never reads or changes another row. So the effective-end rule of 2.6 needs nothing from it. Its session summary gains `renewsAt` (read from its own renewal table, not from reasons), which the trial's banner leaves alone: a trial has no renewal. Three overlaps to manage: (1) both migrations replace the reason check (3.1); (2) both take the next migration number; (3) both add to `scripts/lib/provision.ts` (its `licence-offer` and `licence-offer-withdraw`; here `--trial`), so slice T3 is not built while its command slice is.
- **An open sign-up (PR #199), if one is ever designed.** It would decide whether sign-up starts a trial, who writes the row, how its size comes from the server, one trial per customer, and whether a trial organisation started by a stranger may add alert e-mail addresses (PR #199 section 6.6, item 6). The database's trial bounds and one-trial index hold for any writer, so such a flow could start the same trial.
- **The e-mail phase.** A warning e-mail before a trial ends, and the holding screen after it. An ended trial is locked, so the e-mail phase's lapse rules apply to it unless that design says otherwise.
- **Parked screens.** A 5-screen trial followed by a 2-screen licence is over its limit on the licence's first day. Until parked screens are built, RES-138 applies: it can publish to all 5 and cannot connect a 6th.

## 9. What needs Michael's yes

The repository's rule: a migration, a closed-list change, a grant, an audit detail change, a residual, an `AGENTS.md` change and a decision-register row are the owner's to approve. Each item has a recommendation.

**A. The model.**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 1 | A trial is a row of `licence_grant` with the reason `trial`: a change to the closed list of reasons (2.1) | Yes | A new `kind` column (item 3's other way); or a separate table |
| 2 | Migration 0027 as in 3.1: the reason list, a trial gives at most 5 screens and lasts at most 32 days of 24 hours, and one trial per organisation that is not void (a unique index) | Yes | The same without the index, held by the tool alone |
| 3 | Grant `tinnox_app` `SELECT (reason)` on `licence_grant`, so the API can tell a trial from a licence; the session still carries no reason (3.2, section 4) | Yes. The API process can already read every reason through `audit_event` | A new column `kind` with its own `SELECT`, and the reason stays hidden: one more column, and a trial's reason means nothing |
| 4 | Size: 7 or 30 days, nothing else; starts when granted; last day the 7th or 30th day after the first, in Sydney, counted in full; 1 to 5 screens, chosen by staff; a plan, as any licence (2.2, 2.3) | Yes | Exactly 7 × 24 or 30 × 24 hours from the grant; or a fixed number of screens |
| 5 | One trial per organisation, ever (a voided one does not count), and only while the organisation is in try-out (2.5) | Yes | Also for a locked organisation; or more than one |
| 6 | A trial stops counting from the first moment any other licence starts, in the state function (2.6, 3.3) | Yes | The staff tool ends the trial when it grants a licence: every later writer (a payment, a code) must do the same |
| 7 | When a trial ends the organisation is locked, not back in try-out (2.4) | Yes | Back to try-out: its screens play for good, and the state function needs a special case |
| 8 | Staff may extend a trial with `licence-end --until`, up to 30 days after its first day, never further (2.3) | Yes | No extension: a trial ends when it ends |

**B. Commands, audit and words.**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 9 | `licence-grant --trial 7\|30` and `org-create --trial 7\|30` (a third form beside `--try-out` and the licence flags); `--reason trial` alone refused. No new command and no `AGENTS.md` change (2.8) | Yes | A new `trial-grant` command: its own allow-list entries, and `AGENTS.md` section 1 would need to name it |
| 10 | The audit detail of `org.licence_grant` accepts the reason `trial`; no new action, no new field (3.2) | Yes | A new action `org.trial_grant` |
| 11 | The session gains `trial` and each listed licence gains `kind`; the words of 2.7 for the banner, the Licence page and the API's two messages | Yes, with any wording Michael changes | Keep phase 1's licence words for trials too |

**C. Limits and records.**

| # | Item | Recommended | The other way |
|---|---|---|---|
| 12 | A residual: a trial's screens keep playing their last content after it ends, at no charge, until the e-mail phase's holding screen applies to them (section 4). Owner Michael; review 2027-03-12, with RES-136 to RES-138 | Accept, as a residual | Treat it as covered by DEC-26 and DEC-50 ("screens keep playing"), with no residual; or wait to build trials until the holding screen exists |
| 13 | Control B26 gains a part for trials (the bounds, one per organisation, the effective end) with tagged tests and mutations, and B26.4 and B26.5 are reworded for the reason grant | Yes | No control change: the trial is tested but not registered |
| 14 | A decision-register row for trials, drafted in appendix A, written into `docs/decisions-2026-11.md` only on Michael's approval of its words | Draft as appendix A; apply after approval | No row: this document is the record |
| 15 | One trial per organisation, not per customer: no residual while staff create every organisation; the runbook says to check for an earlier organisation of the same customer before granting a trial; an open sign-up, if ever designed, must answer it | Yes | Register it as a residual now |

**D. Not asked now.**

- How an open sign-up would start a trial (section 8): only if one is ever designed. The Stripe design has none.
- Whether a trial gives different features from a licence of its plan: no limit differs by plan in phase 1; when plans gain features, a trial gives its plan's, unless a later decision makes a trial profile (PR #199 section 6.6, item 4).

## Appendix A. The decision row, DRAFT

| ID | Decision | Source | Status | Affected docs |
|---|---|---|---|---|
| DEC-5x | **Licence trials: 7 or 30 days of full use, granted by TINNOX staff.** The number is assigned at merge. "Later on we can have a 7d 30d trial function"; "Try out will not end". A trial is a licence (DEC-50) with the reason `trial`: TINNOX staff grant it with the provisioning tool, with its audit row in the same transaction, and the running API can only read it. It gives 1 to 5 screens, starts when granted, and counts to the end of the 7th or the 30th day after the day it starts, in Sydney time; staff may extend it to 30 days, never further. An organisation has at most one trial that is not void, and only while it is in try-out. A trial stops counting from the first moment any other licence starts, so a customer who buys during a trial moves onto the licence and its screens never add to the licence's. When a trial ends with nothing after it, the organisation is locked (read-only), as when any licence ends, and the portal says the trial ended; the try-out is unchanged and still never ends. Screens keep playing after a trial, until the e-mail phase's holding screen applies (RES-1xx). A paid licence ends a trial the moment it starts, like any licence; no trial is ever held in Stripe. | Michael, 16 December 2026 (DEC-50's words); `docs/licence-trials-design.md` and Michael's answers to its section 9 | On approval: DECIDED by Michael, with the date and his words | licence-trials-design, licence-phase-1-build-spec, control-matrix, operations-and-release-checklist |
