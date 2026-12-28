# Payments through Stripe: the privacy paragraphs (DRAFT)

**Draft for a lawyer's read before the first customer is invoiced through Stripe.** The text is not in force and not agreed with a lawyer. Its words are Michael's and the lawyer's to decide. It was written on 2026-12-28 with slice P8 of `docs/licence-stripe-design.md`, version S, which is built and not released: there is no Stripe account, and no customer's details are at Stripe.

The repository has no privacy statement yet (DEC-16 says the CMS gets its own), so this draft sits beside `docs/wayfinding-privacy-draft.md`. When the statement exists, the paragraphs of section 1 move into it. DEC-13 asks for that before any customer's details go to Stripe.

## 1. The paragraphs for the privacy statement

> **Invoices and payments through Stripe.** If TINNOX invoices your organisation through Stripe, a payment company, TINNOX's staff give Stripe your organisation's business name, ABN and address, the e-mail address that gets the invoices, and your purchase order number if you have one. Stripe also holds the invoices and payments, and the identifiers that TINNOX CMS uses for your organisation and for each offer it made you. This is so whether you pay by card or by bank transfer. Stripe may hold and use these details outside Australia.
>
> If you pay by card, you enter the card details on Stripe's own page. They go to Stripe and do not pass through TINNOX CMS.
>
> When you open an invoice or a payment page of Stripe, Stripe sees your network address, details of your device and browser, and how you use the page.
>
> If a card payment is disputed, TINNOX may send Stripe an answer: the invoice, what you agreed with TINNOX, the parts of e-mails that are about them, and the dates your licence ran. Stripe may pass it, with what Stripe itself holds about that payment, to the card scheme and to your bank.
>
> Of a payment, TINNOX CMS keeps only the invoice's number, Stripe's identifiers for the invoice and for your organisation, the amount, the currency, whether it was paid by card or by bank transfer, and the licence it paid for. It keeps no card or bank details and no name of the person who paid. Your content, the people in your organisation who use TINNOX CMS, and the records of what your screens showed are not sent to Stripe.
>
> If your organisation does not accept this, say so when TINNOX asks who should get the invoices. TINNOX asks before it enters anything at Stripe. Your organisation is then invoiced without Stripe, and none of its details go there.

> **If your e-mail address gets the invoices.** Your organisation chose your address from its licence contacts. TINNOX gives it to Stripe, which sends the invoices to it from then on. The address stands on each invoice. TINNOX can give Stripe another address for later invoices, but it cannot remove yours from an invoice that was already issued, and Stripe keeps issued invoices.

## 2. What each sentence rests on

| Statement | Where it is true |
|---|---|
| What TINNOX's staff give Stripe, and that Stripe may hold it outside Australia | The exception of DEC-13 (`docs/decisions-2026-11.md`), which names each item. Staff are told to enter nothing else ("What may go into Stripe", `docs/security/operations-and-release-checklist.md` section 7.8). It is a rule for people: nothing stops a wrong entry on Stripe's website. |
| Where Stripe holds it | Stripe's own pages, read on 2026-12-27 and listed in `docs/licence-stripe-data-location-review.md` section 4. No page promises a place. The data processing agreement names the United States. |
| Card details do not pass through TINNOX CMS | The customer enters them on Stripe's page. The API has no page that takes them, and what it uses of an invoice is a closed list of fields (`InvoiceSchema` in `apps/api/src/billing/stripe.ts`), with nothing of a card in it: only how each payment was made. |
| What Stripe sees of whoever opens its pages | Stripe's privacy policy and its page on evidence in a dispute (pages 3 and 12 of the review's section 4). What Stripe records of somebody who only opens an invoice is to be tried in its test area. |
| A disputed payment | The exception of DEC-13, and the steps for staff in section 7.8 of the runbook ("A card payment is disputed"): only these four things, with every name blacked out but that of the person who wrote to TINNOX. |
| What TINNOX CMS keeps of a payment | The payment migration (the invoice's id on the licence, the customer's id in `billing_account`) and the closed detail of the activity-log entry (`LicencePaidAuditDetailSchema` in `packages/contracts/src/licence-payment.ts`). `tests/integration/stripe-webhook.test.ts` ("what a payer told Stripe") puts marked personal details into the texts that Stripe sends, and finds none of them in the log, the activity log, an e-mail or an answer. |
| Content, people and play records are not sent | The API asks Stripe for one thing, an invoice by the id that Stripe sent it (`readInvoice` in `apps/api/src/billing/stripe.ts`), and sends nothing else about a customer. |
| Without Stripe on request | DEC-13, and "A customer who refuses Stripe" in section 7.8 of the runbook. |
| The address that gets the invoices | Staff ask the customer in writing which confirmed licence contact it is (section 7.8, "A new customer", step 3). That an issued invoice keeps the address: Stripe's page on the invoice (page 10 of the review's section 4). |

## 3. For the lawyer, and for whoever owns the rest

- **The licence contact did not agree to this.** The confirmation e-mail says: "The organisation above named this address to receive TINNOX CMS licence notices. To agree, open this link" (`licenceContactConfirmEmail` in `apps/api/src/licence-notice-texts.ts`). It names neither invoices nor Stripe. Michael decided that staff ask the customer in writing and tell it where the address goes (2026-12-27). Is that enough together with this statement, or must the person agree first?
- **The line on licence contacts.** `docs/licence-email-phase-design.md` section 9.4 has a line for the same statement: the address is kept "to send you notices about that organisation's licence". It does not name Stripe. The two texts belong in one update of the statement, and must agree.
- **Personal information sent abroad (APP 8).** The assessment has not been made. The facts for it are in `docs/licence-stripe-data-location-review.md`. Its section 5 also lists what to ask about Stripe's contract and data processing terms.
- **The answer to a dispute.** May the four things go to the card scheme and the customer's bank?
- **Whoever opens Stripe's pages.** Do the words cover what Stripe records of a person who only opens an invoice? Does Stripe record that its invoice e-mails were opened, or which links were clicked? No page we read says so of these e-mails. If it does, the exception of DEC-13 and the paragraph both need the word.
- **What the card tells staff.** What Stripe's website shows TINNOX of a card that was used is still to be looked at in Stripe's test area. The paragraph says only that card details do not pass through TINNOX CMS.
- **How long.** TINNOX CMS has no end date yet for what it keeps of a payment; TINNOX has to set one. As a rule Stripe keeps what it gets from a business for five years or more after that business stops using Stripe, or after its last transaction, whichever is later. The paragraphs name no period.
- **A customer who leaves.** What can TINNOX promise to remove? The invoices stay at Stripe, with the name, the address and the e-mail address on them.
- **Staff e-mails.** When a payment switches no licence on, TINNOX's staff get an e-mail with the organisation's name, the invoice's number and Stripe's identifiers, and no amount. It goes through TINNOX's mail provider, whose review is still open (RES-114).
- **Not covered.** The full version of payment (paying by card inside the portal, renewal by itself, Stripe's page for cards and invoice copies) sends more to Stripe and needs this text read again.
