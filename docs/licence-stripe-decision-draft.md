# Licences, the payment phase: the decision-register changes

Date: 2026-12-28. Branch: `claude/licence-stripe-dd1572`. Written by slice P8 of `docs/licence-stripe-design.md` (section 14, item 32 of section 13).

**Status: APPROVED by Michael (section 1 on 2026-12-26 and 27, sections 2 and 3 on 2026-12-28, "Take all thirteen"), and applied. `docs/decisions-2026-11.md` is the record; this file says what changed there and why.** The build they describe is not released: there is no Stripe account, and nothing calls Stripe.

## 1. DEC-50 and DEC-13, as approved

For the record. Both texts were approved on 2026-12-26: asked "Do you approve both texts, on behalf of TINNOX and with the option for customers who refuse Stripe: "Approve both", or tell me what to change?", Michael answered "Approve both". They went into the register before the database work, as shared decision 12 asks. In each row one sentence gave way to the new text, and the Status cell gained his words and the date.

### 1.1 DEC-50, approved 2026-12-26 ("Approve both")

**Before:**

> TINNOX staff write it with the provisioning tool, with its audit row in the same transaction; the running API can only read it.

**After:**

> TINNOX staff write it with the provisioning tool, with its audit row in the same transaction; the running API can only read it, except that once the payment phase is built it may also write one for a paid Stripe invoice, audited the same way. It may do this only through one database function, `sec.licence_grant_paid`, and only after it has read the invoice back from Stripe and found it paid: at most one licence for each invoice, one period at a time, on the terms of an offer (plan, screens, price) that TINNOX staff wrote for that organisation and have not withdrawn. The API can never change or end a licence. The database cannot see Stripe, so it takes the API's word that an invoice is paid.

### 1.2 DEC-13, approved 2026-12-26 ("Approve both")

**Before:**

> All customer data and media stay in Australia.

**After:**

> All customer data and media stay in Australia. **Exception for billing, once Stripe is in use (CMS-100):** for a customer invoiced through Stripe, whether it pays by card or by bank transfer, Stripe may hold and process these outside Australia: business name, ABN, address, billing contact, card details, invoices and payments, and the CMS ids of the organisation and its offers. The CMS privacy statement must say so before any customer's details go to Stripe. A customer who cannot accept this is invoiced without Stripe, and staff write its licence by hand.

### 1.3 DEC-13, extended 2026-12-27 ("Take all nine")

Three things were added a day later: the purchase order number, what Stripe sees of whoever opens its pages, and what goes into the answer to a disputed card payment. This is the text in the register today.

> All customer data and media stay in Australia. **Exception for billing, once Stripe is in use (CMS-100):** for a customer invoiced through Stripe, whether it pays by card or by bank transfer, Stripe may hold and process these outside Australia: business name, ABN, address, billing contact, purchase order number, card details, invoices and payments, the network address, the device and browser details and the use of the page of whoever opens Stripe's invoice or payment page, and the CMS ids of the organisation and its offers. When a card payment is disputed, Stripe may also hold what staff send to answer it, and pass it, with what Stripe itself holds about that payment, to the card scheme and the customer's bank. Staff send only: the invoice, the offer, the parts of the e-mails that are about them, and the dates the licence ran. The CMS privacy statement must say so before any customer's details go to Stripe. A customer who cannot accept this is invoiced without Stripe, and staff write its licence by hand.

## 2. The new row

APPROVED by Michael, 2026-12-28 ("Take all thirteen"), and in `docs/decisions-2026-11.md` since that day as DEC-61, "Licences that a payment switches on". It is not repeated here.

## 3. Sentences of DEC-16, DEC-50, DEC-51 and DEC-52 that the built phase makes out of date

All are in the register since 28 December 2026: "or a payment" in DEC-51 accepted on 2026-12-27 ("Take all ten"), the others on 2026-12-28 ("Take all thirteen").

| Row | Before | After | Why |
|---|---|---|---|
| DEC-16 | "CMS data stays in Australia." | "CMS data stays in Australia, except as DEC-13 says." | DEC-13 has an exception for billing since 2026-12-26 |
| DEC-50 | "**Payment** is a later phase, "we allow both bank transfer and stripe, we open system on money arrival normally, but can make exception from staff control", and prices are agreed per customer ("will not be the same")." | "**Payment** is built since, in its smaller version, and not released (DEC-61): "we allow both bank transfer and stripe, we open system on money arrival normally, but can make exception from staff control". Prices are agreed per customer ("will not be the same")." | The phase is built |
| DEC-50, Status | "A licence that the API writes for a paid Stripe invoice: DECIDED by Michael, 2026-12-26 ("Approve both"), not built" | "A licence that the API writes for a paid Stripe invoice: DECIDED by Michael, 2026-12-26 ("Approve both"), built 2026-12-27, not released (DEC-61)" | "not built" was true on 26 December |
| DEC-51 | "A change staff make to take effect inside those 14 days gives less notice or none," | "A change staff make, or a payment, to take effect inside those 14 days gives less notice or none," (the rest of the sentence unchanged) | A smaller offer that is paid inside the 14 days starts a smaller licence with shorter warning, or none |
| DEC-52 | "the staff tool takes no lock over the licence rows, so a trial and a licence granted at the same moment for one try-out organisation can both commit, at most 5 extra screens for at most 30 days, and a licence granted without a first day while the trial's end is changed starts at the end that run read, up to 30 days late with the organisation locked until then, or the two adding up (RES-145; the runbook reads the licence list after every grant, and this is revisited before a second person or an unattended writer gets a licence command)" | "a change of the licence contacts that commits at the same moment as a licence can leave it with no contact, because the command that changes them takes no turn with the licence commands. It fails safe: no new notice goes, a hold already announced still starts on its day, and staff's daily list names the organisation (RES-145; the runbook reads the licence list after every grant, and this is revisited before a second person gets a licence command). Two licence commands, or a command and a payment, can no longer read the same trial or licence at the same moment: each takes the organisation's turn first (DEC-61, built, not released)" | The payment phase added the turn. The condition "revisited before an unattended writer gets a licence command" was met on 2026-12-26, when Michael decided that staff commands and payments take turns (item 35 of the design). The half about a second person stays |
| DEC-52, Status | "("Yes, both": no lock in the staff tool, with the race recorded as RES-145, and a test-only browser-test helper)" | "("Yes, both": no lock in the staff tool, with the race recorded as RES-145, and a test-only browser-test helper; the staff tool takes turns since the payment phase, 2026-12-26)" | The same |

## 4. What stays as it is

- **DEC-50's approved text** keeps "once the payment phase is built". It is what Michael approved, and it stays true.
- **DEC-13's Status** keeps "not in use yet" until the first customer is invoiced through Stripe.
- **DEC-27** ("no in-product invoicing") needs no change for version S, which has no billing page. The full version needs a sentence there before it is built (item 2 of the design).
- **DEC-54** needs no change. Its rule for the "renewed" e-mail is in the design of the e-mail phase, which has the new form.
- **Copied players** (DEC-60) was merged first, on 28 December 2026, and changed another clause of DEC-50's row. The row keeps both changes, and this phase's row is DEC-61.
- **Not decided, and not written here as decided:** Michael's approval of the data-location review (`docs/licence-stripe-data-location-review.md`), and the words of the privacy statement (a draft for the lawyer is `docs/licence-stripe-privacy-draft.md`).
