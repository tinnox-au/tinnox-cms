# Data-location review: Stripe, for payment version S

**27 December 2026. Not approved, and not legal advice.** Nothing is live: there is no Stripe account and no key, no call to Stripe has been made, and the code is not finished.

_Note, 2026-12-28: the code of version S is finished and not released. Its tests check what section 3 says is kept and dropped, against a stand-in and not against Stripe._

Our server, which runs TINNOX CMS, may call another company only after a review like this one. The automatic check of our code says so (`eslint.config.js`), because of DEC-13 and DEC-15 (`docs/decisions-2026-11.md`). This review covers version S of `docs/licence-stripe-design.md`, "the design" below: TINNOX's staff write each invoice on Stripe's website (the Dashboard), and our server only reads invoices.

## 1. The result

- **Customers' billing details will leave Australia.** Staff type them into the Dashboard, and a customer who pays by card types the card details on Stripe's payment page. No public Stripe page we read promises to keep them here. Michael, the owner, approved this on 26 December 2026 ("Approve both": this exception, and a change to the decision on licences, DEC-50) and added three things to it on 27 December ("Take all nine"). It is an exception, with a fixed list, to our rule that all customer data stays in Australia (DEC-13).
- **Our server tells Stripe nothing new about a customer.** It reads one invoice at a time, by an id that Stripe sent first. We found nothing against the one file that will make this call (`apps/api/src/billing/stripe.ts`). It can be built and tested without a Stripe account. A live key, one for real money, must wait for section 6.
- **Five points came up,** marked A to E in section 2. Michael decided all five on 27 December 2026. The lawyer still advises on B, D and E (section 5).
- **Not approved.** Michael approved where the data may be, not this review; he decides on the review after Stripe and the lawyer have answered. The review approves no contract, key or real customer. It does not cover the full version of payment, the script that sets up TINNOX's Stripe account, or the trials in Stripe's test area. The trials need a yes of their own, and use invented customers only.

## 2. What goes to Stripe, and who sends it

The exception is for a customer invoiced through Stripe, whether it pays by card or by bank transfer: "Stripe may hold and process these outside Australia: business name, ABN, address, billing contact, purchase order number, card details, invoices and payments, the network address, the device and browser details and the use of the page of whoever opens Stripe's invoice or payment page, and the CMS ids of the organisation and its offers. When a card payment is disputed, Stripe may also hold what staff send to answer it, and pass it, with what Stripe itself holds about that payment, to the card scheme and the customer's bank. Staff send only: the invoice, the offer, the parts of the e-mails that are about them, and the dates the licence ran." What these words do not name is outside the exception, however small. The full text is item 3 in section 13 of the design. An offer is what staff agreed with the customer: plan, screens and price.

| What | Sent by | Inside the exception? |
|---|---|---|
| An invoice's id | Our server | Yes, as part of the invoice |
| Things of our own: the server's network address (Stripe logs it, page 11 in section 4), its key, three version numbers (and, on a developer's machine, the name of an AI coding tool) and its short answers to Stripe's messages; details of TINNOX and its staff | Our server and staff | **A, decided:** needs no words. The rule that customer data stays in Australia covers customers' data, not TINNOX's own |
| Business name, ABN, address, the CMS ids of the organisation and its offers, invoices, and the mark that an invoice was paid by bank transfer | Staff | Yes |
| The billing e-mail, to which Stripe sends the invoices: a licence contact's address | Staff | Yes, as the billing contact. This person agreed only to licence notices from us. **B, decided:** staff ask the customer in writing which address gets the invoices, and say that Stripe, a company outside Australia, sends them and that the address on an issued invoice cannot be removed later. They keep the answer. An accounts mailbox is first recorded and confirmed as a licence contact, and then also gets the licence notices |
| The customer's purchase order number | Staff | Yes. **C, decided:** added on 27 December 2026; on the invoice since 18 December |
| Evidence in a card dispute, such as e-mails (page 12). Stripe passes it on, with what it holds about the payment itself, to the card scheme and the customer's bank | Staff | Yes, a short list. **D, decided:** only the invoice, the offer, the parts of the e-mails about them and the dates the licence ran; names in the e-mails blacked out but for the person who wrote to TINNOX; no logs, no content, no names of members. Stripe's automatic answers stay off |
| Card details, when it pays by card | The customer | Yes |
| The network address of whoever pays on Stripe's page (page 12), and details of the device and browser (page 3). Probably also of whoever only opens the invoice there: a trial has to show it | The customer | Yes. **E, decided:** added on 27 December 2026. They go straight to Stripe, not through our server |
| A refund: a credit note on the invoice, or, for a payment that is on no invoice, a refund of that payment | Staff | Yes: we read it as part of "invoices and payments". It holds nothing the invoice does not |

Content, media, sites, members and play records must not go to Stripe. Our server's code will send none of them, and its key will only read invoices. For staff it is only a rule (section 6): nothing stops a wrong entry in the Dashboard. Our network would not stop a mistake by the server either: it allows https connections to any address. The list of what our server sends comes from reading Stripe's library (version 23.4.0), because no real request has been made.

## 3. What comes back, what the CMS keeps and what it drops

This is the design. Before a release, tests must show that the code does the same.

When an invoice is paid, Stripe sends our server a message, and our server then reads the invoice. Both bring the whole invoice, with the customer's name, address, e-mail address and ABN.

- **Kept in the CMS, with no end date yet (the owner still has to set one):** the invoice's id, number, amount and currency, "card" or "bank transfer", and Stripe's id of the customer. The customer's Owners and Admins can read most of it.
- **Kept in our server's log, for 30 days by default:** ids and a short reason, when something fails.
- **Sent to staff by e-mail, when a payment is refused:** ids, the invoice number, the organisation's name and the reason. If no organisation has that Stripe customer, staff get only the ids and the number. A paid invoice that names no offer also sends staff an e-mail, with the same ids and the organisation's name (decided 27 December 2026). The mail provider's own review is still open (RES-114).
- **Dropped:** everything else. The name, address, e-mail address and ABN from Stripe are not stored or logged. Card numbers never reach our server.

## 4. What Stripe says on its public pages

In our words, from the pages listed below, all read on 27 December 2026.

- **Where.** TINNOX's contract would be with Stripe's Australian company (1). For personal data, companies of Stripe in Ireland are responsible too (1, 4, 6). The data may go to Stripe, LLC in the United States, and Stripe may move it "on a global basis as necessary to provide the Services" (2). The privacy policy names the United States and India (3).
- **Who else.** The companies that host our customers' data are in the United States; one in India hosts data about the businesses that use Stripe, such as TINNOX. The list does not say where the machines with our data are (4). Outside firms in eight countries, India and Colombia among them, answer support questions and see what a question contains (4; 5 is a newer list). Banks and card companies get what a payment needs (3).
- **Uses that Stripe decides alone.** Stopping fraud, legal checks and improving its products (2).
- **How long.** As long as Stripe serves TINNOX, and after that as long as law, tax, accounting or fraud prevention need it (3). As a rule, and in most countries, Stripe keeps what it gets from a business for five years or more after that business stops using Stripe or makes its last transaction, whichever is later (6).
- **How it is removed.** Deleting a customer's record removes its cards for good, but the record can still be read (7). A tool in public preview, which a business must ask for, can blank out the record and its payments, most of them only 90 days after they were made (8). It does not cover invoices (9). An issued invoice keeps its name, address and e-mail address (10). When the contract ends, Stripe deletes or returns the data, as TINNOX chooses, except what the law or its own rights need (2).

Pages, with the date shown, if any: **1** [services agreement](https://stripe.com/au/legal/ssa) (28 September 2026), **2** [data processing agreement](https://stripe.com/au/legal/dpa) (28 September 2026), **3** [privacy policy](https://stripe.com/au/privacy) (20 November 2026), **4** [service providers](https://stripe.com/au/legal/service-providers) (27 September 2026), **5** [their newer list](https://stripe.com/au/legal/preview/service-providers) (9 December 2026), **6** [privacy centre](https://stripe.com/legal/privacy-center), **7** [deleting a customer](https://docs.stripe.com/api/customers/delete), **8** [blanking out data](https://docs.stripe.com/privacy/redaction), **9** [deletion requests](https://docs.stripe.com/privacy/deletion-requests), **10** [the invoice](https://docs.stripe.com/api/invoices/object), **11** [the log of calls](https://docs.stripe.com/workbench/overview), **12** [evidence in a dispute](https://docs.stripe.com/disputes/best-practices), **13** [transfer terms](https://stripe.com/au/legal/dta) (18 November 2025).

## 5. What this could not settle, and who can

- **Stripe, in writing. The owner asks.** From which countries can its staff open our customers' records? How long does it keep its log of our calls? Do the five years in section 4 cover our customers' details? No page we read says. Do its invoice e-mails record that they were opened, or which links were clicked? Its privacy policy says that some of its e-mails do (3); if these do, the exception needs that word too. How soon must it tell us of a leak? It promises to do so without needless delay, and gives a limit in hours only for European data (2). No page promises a region either, but we need no such promise: the exception allows these details outside Australia.
- **The lawyer, on three questions.**
  - The contract and its data processing terms. Nothing is agreed yet, but they apply from TINNOX's first use of Stripe (1), in practice from the day the account is opened. The owner decides whether the lawyer reads them before that day. They ask TINNOX to tell the people concerned, and to get every consent that is needed (2).
  - The APP 8 assessment, on disclosing personal information overseas. It has not been made. Stripe's transfer terms do not name Australia (13).
  - A customer who leaves. What can TINNOX promise to remove? Invoices stay, with the licence contact's e-mail address on them.
- **The lawyer, on what the owner decided for B, D and E.** Is it enough that staff ask the customer and the privacy statement says it, or must the licence contact agree first (B)? May the short list go to the card scheme and the bank (D)? Do the words cover what Stripe records of whoever opens its pages (E)?
- **A trial in Stripe's test area.** What Stripe records of someone who only opens the invoice, and what it adds to the answer to a dispute by itself.
- **When the account is opened.** What Stripe asks of the owner to prove their identity (their own data, not a customer's). That Stripe's automatic answers to disputes are off, and that its page never offers to save a card.

## 6. Before the first real customer goes into Stripe

These are the conditions for the data only. A release has more (section 14 of the design). In brackets: who does it.

1. The CMS privacy statement says what the exception says, the page details and disputes included, and that a licence contact's e-mail address may go to Stripe. No statement exists today. (The owner, with the lawyer.)
2. The lawyer has answered the three questions of section 5 and advised on B, D and E. Stripe has answered too, or the owner accepts each answer that is missing. (The owner asks both.)
3. The owner has approved this review. (Points A to E: decided 27 December 2026.)
4. The data-location inventory (`docs/security/operations-and-release-checklist.md`, section 4) has a row for Stripe that points here. (The builders.)
5. Staff know two rules. A customer who refuses Stripe is invoiced without it. Nothing outside the exception, as it then stands, goes into a customer's record at Stripe, an invoice, a support question or a dispute. (The builders write both into the staff instructions, and the owner tells staff.)
6. A second person gets a copy of Stripe's two e-mails with a time limit, on disputes and on new service providers, and reaches the owner at once. The owner stays the only person in the Stripe account; the owner's mailbox forwards both, and the forward is tried once in Stripe's test area. The e-mail about new service providers: It comes 30 days ahead, and only to a business that subscribes to it (2). This review is read again when one of them matters, and before the full version of payment is built. (The owner names the person; not named yet.)
