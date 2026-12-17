# Licence phase 1: the decision-register row, DRAFT

Date: 2026-12-17. Branch: `claude/licence-key-pathway-ee917f`. Board card CMS-105 (and CMS-20). Written by slice S11 of `docs/licence-phase-1-build-spec.md` (section 11).

**Status: APPROVED by Michael, 2026-12-17 ("Approve"), as approval 14 of the spec's section 10, and applied: the row as DEC-50 in `docs/decisions-2026-11.md`, with the sentence for DEC-26's row; section 2 to `docs/acceptance-tests.md` section 13; section 3 to `docs/implementation-backlog.md`; section 4 to `docs/tinnox-mvp-spec.md` section 20. `docs/decisions-2026-11.md` DEC-50 is now the record.** The rest of this file is kept as written, as the record of what was approved; its "Not applied" notes describe the text before approval.

**How to read Michael's words.** Words in quotation marks are Michael's, as the spec quotes them (its section 1, and the record at the start of its section 10). They were said in this branch's session on 16 and 17 December 2026. Everything else in the row is the design that follows from them, as built in slices S1 to S9 and registered in slice S11 (control B26, threat T23, residuals RES-136 to RES-138).

**What Michael is asked.** Approve the row as written, or say what to change. The number is assigned at merge: DEC-50 is the next free number today; if another decision lands first, the row takes the next free one.

## 1. The row

In the register's columns (ID, Decision, Source, Status, Affected docs):

| ID | Decision | Source | Status | Affected docs |
|---|---|---|---|---|
| DEC-50 | **Licences, phase 1: a record TINNOX staff write, never a key (CMS-105).** Added 2026-12-17; the number is assigned at merge. A licence belongs to one customer organisation and says its plan, its number of screens, its first day and its last day, in Sydney time. TINNOX staff write it with the provisioning tool, with its audit row in the same transaction; the running API can only read it. The goal: "Make it easy to manage, activate, and very secure". **No key.** Nobody types a licence key or an activation code (asked after the trade-off was laid out: "Keep no key for now"); the licence number, such as `TNX-7K3M-9QWZ`, is a reference for support and invoices that authorises nothing. A redeemable code gets its own design only when a sales channel needs one (a reseller, hardware sold with months included, or a tender that asks for it). **Per screen, from a pool.** "we charge per screen, but not sure if per screen key will be too many keys... not practical for big customers having >100 screens": pairing a screen uses one licence from the organisation's licences, which add up, and the pairing claim refuses a screen too many. A new player for a screen that already uses a licence is free, over the limit too ("Yes, allow it"), and over the limit the refusal names both numbers ("Yes, name both"). More screens are a new licence, "they can request it, this needs to be approved and reviewed for now, we dont need to automate this at this moment (can expand to automated later on)". **Three states**, worked out from the licences and the server's clock and never stored: try-out (no licence has counted yet), active (one counts now) and locked (one has counted, none counts now). Staff create every organisation and its first Owner ("this is good"), a try-out only on request ("Yes, approved first"), for a customer who wants "to try out the dashboard/workflow w/o subscription": "We make it read only for now. Later on we can have a 7d 30d trial function"; "Try out will not end". **Read-only means look and remove**, in try-out and locked alike: nothing can be added, changed, uploaded, paired or published; looking, removing, signing a member out and sending or clearing an emergency message still work. A member's role or name stays read-only too ("No, keep it read-only"), and the portal explains why what is in use cannot be removed until a licence lets it be changed ("Explain it in the portal"). **Screens keep playing** in every state: phase 1 changes nothing a screen shows, so DEC-26's "a lapse locks publishing, never playback" holds; the holding screen after a lapse comes with the e-mail phase and its own decision. An organisation's Owners and Admins see the request reference, staff id and reason in the licence audit rows ("Yes, show them"). **Payment** is a later phase, "we allow both bank transfer and stripe, we open system on money arrival normally, but can make exception from staff control", and prices are agreed per customer ("will not be the same"). **Accepted limits**, each with Michael as owner and a review date: a write that read the licence just before a staff end may commit just after it (RES-136, "Yes, record it", given for the read-only gate and the pairing claim; upload, publish and push read it the same way and await Michael's confirmation); a copied player uses no second licence and is not detected (RES-137); until parked screens are built, an organisation over its limit still publishes to every connected screen (RES-138). Parked screens are deferred to a later phase with their own design and approvals ("Ok defer it"). The seed's licence under clock drift is a documented caveat ("Accept as a caveat"). Who holds the migrator's sign-in, runs the licence commands and checks licences against orders each month (approval 19): "For now, Michael will do it"; two named operators once a second person joins. | Michael, 16 and 17 December 2026, in this branch's session: `licence-phase-1-build-spec.md` section 1 and the record at the start of its section 10 ("Yes to all" to every recommendation of section 10, and the answers since); the spec's section 3 (the licence-key research of 16 December 2026) | On approval: DECIDED by Michael, 2026-12-16 ("Yes to all") and 2026-12-17 (the answers quoted). Built in phase 1 (slices S1 to S9); parked screens (S10) deferred to a later phase by Michael, 2026-12-17 ("Ok defer it") | licence-phase-1-build-spec, mvp-spec, backlog, acceptance-tests, threat-model, control-matrix |

**DEC-26 beside it.** DEC-26 (PROPOSED) lists the states demo, included, active, grace, suspended and expired, per display. Phase 1 replaces them, for an organisation, by try-out, active and locked; `demo`, `pilot`, `hardware_included`, `contract` and `staff_exception` are reasons a licence was written, not states of a screen, and there is no grace state. Its rule "a lapse locks publishing, never playback" holds in phase 1. Proposed for DEC-26's own row, when this row is approved: add "Phase 1 of the licences (DEC-50) has three states per organisation (try-out, active, locked) and no grace state; the holding slate after a lapse is decided with the e-mail phase."

## 2. Proposed wording for `docs/acceptance-tests.md` section 13

Not applied. From spec section 9's table: ENT-01 and ENT-03 change, ENT-02, ENT-04 and ENT-05 keep their text with a note.

**The section's opening paragraph**, replaced by:

> These tests cover spec section 20 (PROPOSED, `research/round2/R6-commercial-model.md`) and the licences of DEC-50 (`licence-phase-1-build-spec.md`). Phase 1 has licences that TINNOX staff write, three states per organisation (try-out, active, locked), the screen limit at pairing and a read-only portal while no licence counts; no self-serve sign-up, payment or in-product invoicing. The governing rule: a lapse locks publishing, never playback.

**ENT-01**, its Title and Expected replaced by:

> Title: Locked: the portal is read-only, playback continues, nothing on the public screen.
>
> Level SIM+HW. Preconditions: one TINNOX player display and one Huidu card playing, the organisation active with one licence; simulated clock. Steps: 1. Move past the licence's last day (Sydney time). 2. As Owner and Editor, try to publish, push, upload, pair a screen, invite a user and change a screen; then remove a screen and a media item that is not in use. 3. Take periodic screenshots throughout. 4. Grant a new licence.
>
> Expected: 1. The organisation is locked: a banner in the portal only ("Your licence ended on …"), never on a screen. 2. Every change is refused in the UI and the API with a clear message: a publish with 422 `publication_rejected` and the one issue `licence_required`; a push with each screen with content answered `rejected` with the issue `licence_required` (a screen with nothing assigned is `skipped`); every other change, upload and pairing included, with 409 `licence_required`. Upload and pairing each write a denied audit row, and each publish or push of a screen a `publication.create` failure row; the other refusals write none. Nothing is stored or published; the removals work. 3. Both screens keep playing the last publication and its schedule; no overlay, watermark, flashing image or blank frame at any point. 4. The organisation is active again and every change works. Phase 1 has no grace state; the expired step and the holding slate are tested with the e-mail phase, which rewrites this test. REFERENCE: Yodeck flashes a red image on screens after 5 days of failed payment (VERIFIED_FULL_PAGE, R6), which TINNOX does not do.

**ENT-02**, a note added at the end of Expected:

> Not in phase 1 of the licences (DEC-50): the plan is a label and no feature differs by plan.

**ENT-03**, replaced by:

> Title: The screen limit refuses extra screens.
>
> Level SIM+HW. Preconditions: an organisation with two licences, of 2 screens and of 1 screen (3 in all), and 2 screens connected. Steps: 1. Claim a third screen by pairing code and leave it uncollected (its player off the network); try to connect a fourth. 2. Let the third player collect its credential; try the fourth again. 3. Replace the player behind an existing screen. 4. End the 2-screen licence now, so that 3 screens are connected and 1 is licensed; replace a player again; try the fourth screen again. 5. Grant a licence of 3 more screens (4 in all, above the 3 connected) and retry the fourth screen.
>
> Expected: 1. The fourth screen is refused with 409 `licence_limit_reached` and "All 3 screen licences are in use": the claim no player has collected counts. 2. The same refusal. 3. The replacement connects and uses no licence. 4. The replacement connects, over the limit too; the fourth screen is refused with a message naming both numbers ("3 screens are connected and this organisation has 1 screen licence"). 5. The fourth screen connects. Every refusal writes a `pairing.claim` denied row, uses no wrong-code attempt, leaves the code claimable and creates nothing. Changed from the first version: `demo` is a reason for an organisation's licence, not a state of one screen; the pre-provisioned claim token and Huidu commissioning are not built, and each counts against the licence the same way when it is.

**ENT-04**, a note added at the end of Expected:

> Not in phase 1 of the licences (DEC-50): no billing export yet.

**ENT-05**: unchanged.

## 3. Proposed wording for `docs/implementation-backlog.md`

Not applied.

**B3**, its last clause "registration beyond licensed seats refused (N3)" replaced by:

> a registration beyond the organisation's screen licences refused (N3; done for the pairing code in phase 1 of the licences, DEC-50)

**Epic N's opening paragraph**, replaced by:

> Implements spec section 20 (PROPOSED, `research/round2/R6-commercial-model.md` R3) and DEC-50. Phase 1 of the licences (`licence-phase-1-build-spec.md`) is built: licences written by TINNOX staff with the provisioning tool, three states per organisation (try-out, active, locked), the read-only portal, and the screen limit at the pairing claim. No self-serve sign-up and no in-product invoicing in release 1.

**N1**, a sentence added:

> Phase 1: the plan (`essential`, `professional`, `custom`) is a label on each licence, and no feature differs by plan yet.

**N2**, replaced by:

> Licence states per organisation, worked out from its licences and the server's clock: `try-out` (no licence has counted), `active` and `locked`; try-out and locked are read-only (look and remove). Publishing locked, playback continues. Nothing is shown on the public screen because of a licence state. Done in phase 1. Later, with the e-mail phase: warning e-mails before a lapse and a holding screen after one (its own decision); with the Stripe phase: a licence written on a confirmed payment.

**N3**, a sentence added:

> Phase 1: the screen limit at the pairing claim is done, counted under a lock with claims no player has collected; parked screens, for an organisation whose limit drops below its connected screens, are deferred to a later phase with their own design and approvals (Michael, 2026-12-17, "Ok defer it").

**N4**: unchanged (not in phase 1).

**Epic L, the row "Self-serve sign-up, card payments and in-product invoicing"**, its note replaced by:

> Licences, their states and the screen limit are in release 1 (Epic N, DEC-50); the billing export is N4

## 4. Proposed wording for `docs/tinnox-mvp-spec.md` section 20

Not applied. The row's Affected docs name the MVP spec, whose section 20 (PROPOSED) still describes per-display states and seats.

**20.4 Licence states**, a paragraph added after the table:

> Phase 1 of the licences (DEC-50, `licence-phase-1-build-spec.md`) replaces these per-display states, for release 1, by three states per organisation, worked out from licences TINNOX staff write and the server's clock and never stored: try-out (no licence has counted yet), active (one counts now) and locked (one has counted, none counts now). Try-out and locked are read-only ("look and remove"): every change is refused, publishing, uploads, pairing and new users included; looking, removing, signing a member out and sending or clearing an emergency message still work. There is no grace state in phase 1, and `demo` is a reason a licence was written, not a state of a display. The rule below holds: a lapse locks publishing, never playback. Warning e-mails, a grace period and the holding slate after a lapse come with the e-mail phase and its own decision, which rewrites this section.

**20.6 Quotas**, its first clause "Licensed display seats (a registration beyond seats is refused with a clear message)" replaced by:

> Screen licences per organisation (DEC-50): licences add up, pairing a screen uses one, a claim no player has collected counts, a new player for a screen that already uses a licence is free, and a new screen beyond the licences is refused with a message naming the screens connected and the licences owned
