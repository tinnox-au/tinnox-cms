# Opening TINNOX CMS: self sign-up, subscriptions and Stripe (design)

Date: 2026-12-16. Third round the same day: after Michael's first answers, a review of that round by two reviewers, and then Michael's further answers. Card: CMS-20; the board cards for the build will sit under it. Status: **PROPOSED**, except the answers marked **DECIDED by Michael** (decisions 1, 2, 5, 36 and 39, and the timing part of decision 38, in section 12) and the recommendations marked **Accepted for now** (most of the rest of section 12). Nothing in this note is built or provisioned, and it changes no code, no template and no other document. Every tier, price and policy below is a proposal unless it carries one of those marks. The decisions are Michael's (section 12).

**This is one of two pathways, and Michael has not chosen between them.** Later on 2026-12-16 he raised a second one: TINNOX grants a licence key after a customer asks for one and has paid, with Stripe kept for payment and renewal, and no open subscription by the public. His reasons: a licence key is easier for TINNOX to manage, and most customers are large organisations from TINNOX's own network. His words: "we are still deciding between the two pathways". That pathway is being discussed in a separate session, on its own branch, and has no document yet. Until he chooses, this note is not merged ("don't merge this pull request yet") and nothing in it is a plan to build. The two overlap: phases 1 to 3 of this note (section 11) hold no public sign-up, and the licence model of section 6 already has grants written by staff and licence codes.

It is written now for two reasons. Michael wants the closed product opened: a customer signs up, pays and invites staff without TINNOX. And production deployment (CMS-37) is about to create the production sign-in pool, where three choices can never be changed afterwards (section 4.3).

**How to read this.**

- The summary and section 1 are the whole story in plain words. Read those first.
- Sections 2 to 10 say how each part works and why. They are for the engineers and the reviewer.
- Section 11 is the build order. Section 12 is what Michael has decided and what he must still decide. Section 13 is what must be tested first. Section 14 lists review findings that were not applied, and why.

**How to read the evidence.** A path such as `apps/api/src/routes/auth.ts:283` is a file and line in this repository at commit `cc2aa6f`. The third round read the sign-in code again at commit `697d54f`, and the lines it names are the same there. A web address is a vendor's own page, read on 16 December 2026. **Unverified** marks something no page says and nobody has tried. Each one the design leans on is a trial in section 13.

**How to read "DECIDED".** A point marked **DECIDED by Michael, 2026-12-16** carries his own words in quotation marks. Everything next to it that he did not say stays a proposal. This note records his answers. It does not change the decision register (`docs/decisions-2026-11.md`), the spec or the acceptance tests: their owner amends those.

**How to read "Accepted for now".** On 2026-12-16 Michael was asked about the recommendations he had not answered one by one. He said: "I accept other decisions for now". He was told they would be marked as accepted for now and not final, and he did not object. So a recommendation with that mark is what the build may plan on, and it can still change. It is not a decision. Sections 1 to 11 still say PROPOSED next to many of these points. Read that as "accepted for now, not final" wherever section 12 gives the point that mark. Section 12 is the one place that says where each decision stands, and which answers must be made final before which phase.

**Words used.**

| Word | Meaning |
|---|---|
| Selling site | The public website with product pages and prices. Nobody signs in there. |
| The app | The CMS that customers sign in to: today's portal and its API. |
| Sign-in service | Amazon Cognito. It keeps e-mail addresses and passwords and checks the second step. The app keeps none of these. |
| Authenticator app | A phone app that shows a new 6-digit code every 30 seconds. It is the second step at sign-in today. |
| Passkey | A sign-in key kept on the person's own phone or computer. The device unlocks it with a face, a fingerprint or its PIN. It is used in place of the password and the 6-digit code together. Not in the first version (decisions 2 and 38). |
| Social sign-in | Signing in with an account the person already has at Google, Apple or Microsoft. The first version has Google only (decision 36). |
| First version | What is live on the day the product opens to the public: phases 1 to 5 of section 11. |
| Stripe | The payment company. *Checkout* is Stripe's payment page. The *Customer Portal* is Stripe's page for cards, invoices, changing and cancelling. |
| Organisation | One customer's private space in the app. |
| Owner | The person in charge of an organisation. |
| Screen licence | The right to have one screen connected. The customer buys a number of them. |
| Grant | One record that says "this organisation may run N screens on plan P", who gave it (Stripe, TINNOX staff, or a licence code) and until when. |
| Licence code | A code TINNOX prints with hardware. The customer types it in and gets the included months. |
| Parked screen | A screen with no licence behind it. It keeps playing what it has. It receives nothing new. Accepted for now, not final (decision 6): after a set time (30 days), and after a warning e-mail, it shows the holding screen. |
| Holding screen | A calm, plain picture that says "Screen paused". A screen shows it when its organisation has been locked for a set time (proposed: 30 days). It has no word about money. Paying takes it away. |
| Webhook | A message Stripe sends to our server when something happens: a payment, a failed payment, a cancellation. |
| `sec.*` function | A small database function that may work before the app knows which organisation a request belongs to. Each one is listed and reviewed. |
| Residual | A known, written-down risk that TINNOX accepts, with an owner and a date. |

---

## 0. Summary

1. **Three places, three jobs.** The selling site (`www.tinnox-one.com.au`) shows and explains. It is being built now, in its own repository (section 3.1). The app (`app.tinnox-one.com.au`) does everything a signed-in person does, and sign-up and billing start there. Stripe's own pages take the card. Nobody ever types a card number on a TINNOX page.
2. **A person makes their own sign-in account** on the sign-in service's pages: e-mail address, a code sent to that address, and the second step. Or they use a Google account they already have (item 11). The app gets no new power over accounts. **DECIDED by Michael, 2026-12-16:** the sign-in service is Amazon Cognito ("confirm"), the sign-in name is the e-mail address ("email is fine"), and the second step is required for everyone ("2FA required, we should support both authenticator and passkey if feasible"). **Also DECIDED by Michael, 2026-12-16: at launch the second step is the authenticator app only.** He asked: "are you suggesting auth app for 2FA only? if so, okay." The answer given to him was yes. So passkeys are not in the first version. A passkey beside the authenticator app is feasible by AWS's own pages, and his first answer stands as the aim. But several things about it are not proven yet. The most serious: as far as AWS's pages show, nobody could delete a passkey, so someone who broke into an account once could keep a way in. Passkeys wait for trial T6 and its conditions (section 4.6, decision 38).
3. **The organisation is created at the first sign-in**, by one narrow database function. The app's own database user still cannot create an organisation or a member with its own statements.
4. **The customer buys a number of screen licences.** Connecting a screen uses one. Connecting a screen never adds a charge. The app always shows "3 of 5 in use".
5. **One small licence model holds every kind of customer.** A paid subscription is a grant written from Stripe. Hardware with months included is a grant from a licence code. A custom deal or a pilot is a grant written by staff. A trial later is one more grant.
6. **Stripe is the record for money. Our database is the record for what a customer may do.** One piece of code copies Stripe's state into our database. The webhook, the "back from paying" page and a daily check all run that same code.
7. **A bill never shows on a screen, and never blanks one.** If payment fails or a plan ends, the app stops new publishing, and screens keep playing what they have. If nothing is paid a fixed time after that (proposed: 30 days), each screen shows a calm holding screen with no word about money (proposed words: "Screen paused"). The organisation's contact address is told by e-mail first. One warning is guaranteed, because no screen is held until that e-mail has been sent. Two reminders are sent after it. Paying brings every screen back within minutes, with nothing to pair again. **DECIDED by Michael, 2026-12-16: option b** ("b is good", section 12, decision 5). **Accepted for now by Michael, 2026-12-16, and not final:** 30 days, the words on the screen, and "no notice, no hold" (decision 37). This changes the repo's own proposed rule, DEC-26, which says a lapse never stops playback (`docs/decisions-2026-11.md:41`), and its test ENT-01 (section 10.2).
8. **Invited staff finish their own invitation** through an e-mailed link that works only for the invited address. The daily TINNOX queue goes away.
9. **A self-serve customer still needs a player for each screen.** The supported player is TINNOX's own (DEC-36, `docs/decisions-2026-11.md:51`). How a stranger gets one is decision 27, and it gates the day the product opens.
10. **The smallest step that takes money safely** is card payment for organisations that TINNOX staff set up, before any public sign-up exists (section 11, phase 3). It is not the first step. The first is phase 1, licences set by staff and enforced, because it needs nothing from outside and is what a payment switches on (section 11.4).
11. **Google sign-in is in the first version. Apple and Microsoft sign-in are not. DECIDED by Michael, 2026-12-16:** "launch the first version with Google support only". This goes against the recommendation, which was no social sign-in at launch. What follows, said plainly: the sign-in service asks a person who signs in with Google for no second step, and no proof of one reaches the app. So "the second step is required" holds only for people who sign in with e-mail and password. Michael was told this twice. He has not yet accepted it in his own words. It is a new residual (20) and a new open decision (40), needed before the phase that ships Google sign-in goes live (section 4.7).
12. **A TINNOX address for the sign-in pages adds nothing to the monthly bill.** It costs about a day of work once. Changing the address later costs far more: Google sign-in is registered against the address, and every passkey would have to be made again. **Accepted for now by Michael, 2026-12-16, and not final:** a TINNOX address, `auth.tinnox-one.com.au`, from the start (decision 3, section 4.8). It must be final before Google sign-in is set up in phase 4.
13. **One e-mail address, one way to sign in.** With two ways to sign in, one address could end up with two accounts. Michael asked whether they can be found and merged. The answer given: detect and block, do not merge. The first way a person uses for an address, password or Google, is the way for that address. **DECIDED by Michael, 2026-12-16** ("Yes, do all three", decision 39). How the block is built is open (decision 41, section 4.9).

**Recommended launch offer (accepted for now, not final; the prices are still Michael's to set).** One self-serve plan, Essential, at about A$15 per screen per month plus GST on yearly billing and A$18 on monthly billing, and a Custom plan by quote. A second self-serve plan, Professional, goes on sale when it has enough built features to be worth its price.

**What is new in total.** Four tables. Seven new `sec.*` functions, and a new version of one that exists. Two public routes (one for browsers, one for Stripe). Four signed-in billing routes. Three daily jobs in the API. One staff tool. Two secrets. One new outside service the API calls (Stripe). One changed database guard and one new one, one changed catalogue check, and three amended sentences of `AGENTS.md`. Columns are added to three existing tables. Amazon SES (e-mail) and AWS WAF (a rate limiter for the sign-in pages) are switched on in TINNOX's own AWS account in Sydney.

**Added by the second round, and counted in the totals above.** For the holding screen: one new branch in each of two player routes (manifest and heartbeat), one new screen status in the app, the fourth table (a small record of notices sent), the third daily job (it sends the notices), the seventh function (the list of organisations that job needs, section 10.1) and one new audit action (`entitlement.notice_sent`). That job was always needed for the reminders the first round promised; it was not counted then. No new table of holds, no player release and no new manifest version. For a TINNOX sign-in address (decision 3, accepted for now): one free certificate and two DNS records. For passkeys, after trial T6 and not in the first version: four pool settings, one client setting, one API setting, and one switch on each person's account. AWS's pages do not say who turns that switch on (section 4.6).

**Added by the third round, and not counted in the totals above.** For Google sign-in: one sign-in provider on the pool, with a client id and a client secret from a Google Cloud project that TINNOX owns (the secret stays with the pool's set-up and is never given to the API); one more thing the API reads from the sign-in token (which provider signed the person in); the second-step check made a rule per provider; a wider invitation rule; and one new command for the staff tool, which moves a membership to another identity. For "one e-mail address, one way to sign in": either the project's first function inside the sign-in service, or one stored fingerprint for each membership with a wider job for two of the new `sec.*` functions (decision 41). Either way there is no new table, no new route and no new daily job. With the fingerprint there is one more secret, its key.

**What changed after four reviews.** The reviews (security, Stripe, customer, simplicity) changed the first draft in these ways. A lowered licence count no longer locks the whole organisation: extra screens are parked. Nobody is invited straight in as Admin. The ABN is asked for at payment, because Stripe prints "Tax Invoice" only then. A hardware customer who adds a card early is not charged until the included months end. Invoice payment is a way to pay, not a tier. One self-serve plan at launch, not two. The e-mail service gets its own early phase. The player question, the launch gates the repo already has, and the new subscription law of 1 July 2027 are now in the plan.

**What changed on 16 December, after Michael's first answers.** Michael read the summary and answered five points. Four checks were then made, one for each open point.

- **Recorded as decided:** Cognito is the production sign-in service. The sign-in name is the e-mail address. The second step is required for everyone, with an authenticator app and a passkey both supported if feasible. An unpaid organisation's screens switch to a holding screen a fixed time after the lock (decisions 1, 2 and 5).
- **The lapse rule is rewritten.** The first round said "a bill never touches a screen". That is no longer the rule. Every place that said it now says the same new thing: summary item 7, sections 1.0, 1(b), 2.2, 6.2, 6.4, 6.5, 7.8, 9, 10.2, 10.4, 11, 12 and 13.2. The kind parts stay: no red flash, no sudden blank, warnings first, and paying brings screens back with nothing to pair again.
- **How the holding screen is built** is new (sections 6.2 and 6.5). The app answers a held screen with a small ready-made page of text. Every player from release 0.3.0 on can already draw it, and trial T18 checks the devices in the field.
- **Passkeys** have a section of their own, with the exact settings and a 15-step test (section 4.6, trial T6). A passkey replaces the password and the code together. It is never "password, then passkey".
- **Social sign-in** is new (section 4.7, decision 36). Michael asked whether it can be done. It is put to him with four options.
- **The sign-in address** has its cost (section 4.8). The recommendation for decision 3 changed from "Amazon's address to start" to "a TINNOX address from the start".
- **New decisions** are 36 to 38, at the end of section 12. Decision 30 (one contact e-mail address per organisation) is now needed earlier, because the holding screen must not appear without a warning e-mail.
- **New trials** are T17 to T19, and T6 is much longer (section 13).

**What changed after the review of the second round (16 December).** Two reviewers read the edit above: one against the repo's rules, one against the vendors' pages. They made 21 findings. Each was checked again in the code or on the vendor's page, and all 21 held. Section 14.2 lists the ones applied with a change. The main changes:

- **A passkey that nobody can take away.** Cognito gives staff no way to delete a person's passkey, and as far as AWS's pages show the person cannot delete it either. Someone who breaks into an account once and adds a passkey keeps a way in, even after a password change, an authenticator reset and "Sign out everywhere". This is now said plainly (section 4.4), is a new residual (19), and a working way to take a passkey away is a condition of switching passkeys on (decision 38).
- **One more passkey setting.** AWS has a switch on each person's account that lets that person's passkey count as the second step. No AWS page says who turns it on. It is a new step of trial T6, and a new question inside decision 38.
- **"Everyone keeps the authenticator app" is a hope, not a setting.** Trial T6, step 5, now has a pass mark, and decision 38 says what happens if it fails.
- **The wider sign-in check is for the pool's own accounts only.** Accepting a passkey's method values must not let an outside sign-in provider through later (section 4.6).
- **The notice record is tied to one lapse, is written only after the mail server took the message, and is audited.** A second lapse gets its own warning and its own 30 days (sections 6.1, 6.2 and 6.5).
- **Parked screens:** the day is counted for each screen by itself, from that screen's own notice. The single column on the grant is withdrawn (section 6.5). It stays a proposal (decision 6).
- **The warning promise is worded as what is guaranteed:** one e-mail before any screen changes, and two reminders. An organisation that cannot be warned is never held, and staff see it in a list.
- **Social sign-in is put honestly:** without it, sign-up at launch is slower than a Google button (section 4.7, decision 36).
- **The sign-in address:** Amazon's address comes off the production pool once the test shows that is safe, and passkeys work on the TINNOX address only (section 4.8).
- **Counts corrected:** four tables, seven functions, three daily jobs.

**What changed in the third round (16 December), after Michael's further answers.** Michael answered six more points. This round records them. No second reader has reviewed it yet.

- **Google sign-in is in the first version. Apple and Microsoft are not** (decision 36, decided). This overrides the recommendation, which was none at launch. For a person who signs in with Google, we ask for no second step and see no proof of one. Michael has not yet accepted that in his own words: it is residual 20 and the new open decision 40.
- **One e-mail address, one way to sign in** (new decision 39, decided; new section 4.9). A second account on the same address is blocked, never merged. How the block is built is the new open decision 41. It has two options, and a trial for each (T20 and T21).
- **The authenticator app only at launch** (decisions 2 and 38). Passkeys are not in the first version. They wait for trial T6 and its conditions.
- **Everything else is "accepted for now".** Michael's words: "I accept other decisions for now". That covers a TINNOX sign-in address from the start (decision 3), the holding-screen details (decision 37) and the other recommendations of section 12. None of it is final. Section 12 ends with a list of what must be made final, and which phase waits for it.
- **The selling site is being built** in another session, in its own repository (decision 22; section 3.1). Stage 1 now. Stage 2 at opening.
- **The first building step is phase 1.** Section 11.4 says why, and proposes which model builds which piece.
- **Moved between phases:** Google sign-in comes into phase 4. Passkeys leave phase 4 for phase 6.
- **Trials:** T19 (a real Google token through Cognito) and T17 (the TINNOX sign-in address) are now required. T20 and T21 are new. T6 no longer holds up the first version.
- **New residuals** are 20 to 22 (section 10.4). **New decisions** are 39 to 41 (section 12, group I).

---

## 1. The whole workflow in plain words

### 1.0 Before and after

| Step | Today (closed) | Proposed (open) |
|---|---|---|
| Getting a sign-in account | TINNOX staff create it by hand and send a temporary password | The person creates it on the sign-in service's page, or uses a Google account they already have |
| Getting an organisation | Staff run a command from a controlled computer | Created when the person first signs in |
| Getting screens | No limit and no licence in the software | The customer buys a number of screen licences |
| Paying | An invoice outside the software, if at all | A card on Stripe's page, or an invoice from TINNOX |
| Adding staff | The request waits for TINNOX | An e-mailed link. The person joins in a few minutes |
| Forgotten password | Staff reset it | The person resets it with a code sent by e-mail |
| Connecting a screen | A pairing code | The same pairing code. Unchanged |
| Not paying | Nothing is built | Publishing stops. Screens keep playing for a fixed time (proposed: 30 days), with e-mail warnings. Then they show a neutral holding screen. Paying brings them back |

### 1.1 The places and the hand-offs

```
 SELLING SITE                 THE APP                        SIGN-IN SERVICE         STRIPE
 www.tinnox-one.com.au        app.tinnox-one.com.au          (Amazon Cognito)        (payments)

 prices, "Get started" ---->  sign-up form:
                              organisation name  --------->  make an account
                                                             code sent by e-mail
                                                             second step
                                                             (or: Continue with Google)
                              organisation ready  <--------
                              Billing page:
                              plan, number of screens  --------------------------->  Checkout:
                                                                                     ABN, card
                              licences switched on  <------------------------------  "paid" message
                              connect screens, publish
                                      |
                                      v
                              player.tinnox-one.com.au (the player on each screen)
```

### 1(a) A new customer, from first visit to a screen playing

| # | What happens | Which site or system | What the customer sees |
|---|---|---|---|
| 1 | **Visit.** They read about the product, the supported players and the prices. | Selling site | A price table. Each price is shown with GST and without. A small calculator: number of screens, monthly or yearly. |
| 2 | **Start.** They click **Get started**. | Selling site, which links to the app | The browser moves to the app's sign-up page. The link carries only the choice made (screens, monthly or yearly). Nothing personal. |
| 3 | **Name the organisation.** One short form. | The app | "You need three things: your work e-mail, a phone with an authenticator app, and later a card." A person who will use "Continue with Google" needs only the Google account, and later a card. Then: organisation name, time zone (filled in), a tick box for the terms, a line on how TINNOX uses the details. A clear warning: "Your phone is your way back in. Set up the authenticator on a second device, or keep the set-up key safe." A link for people who were invited: "Invited by someone? Do not create an organisation. Open the link in their e-mail." Nothing is created yet. |
| 4 | **Create a sign-in account.** E-mail address and a password of 12 characters or more. | Sign-in service | A page in TINNOX colours, on the sign-in pages' address. That is a TINNOX address, accepted for now (decision 3). |
| 5 | **Verify.** The sign-in service e-mails a 6-digit code. They type it in. | Sign-in service. The e-mail goes through Amazon's mail service in Sydney | "We sent a code to j***@example.com.au." |
| 6 | **Set up the second step.** They scan a square code with the phone and type the 6 digits it shows. Done once. | Sign-in service | A QR code and one box. Passkeys are not in the first version (section 4.6). |
| 4 to 6, the Google way | **Continue with Google.** In place of steps 4 to 6, the person picks a Google account. | Sign-in service, then Google's own page, then back | Google's account chooser. It shows the TINNOX name only after Google has checked the sign-in address and the public site (section 4.7). No password, no e-mailed code and no QR code from us. **We ask this person for no second step** (residual 20). If the address already has a password account, they read: "This address already has an account. Sign in the way you first did." (section 4.9) |
| 7 | **The organisation is created.** The browser returns to the app. In one step the app creates the organisation, a first site and this person as Owner, and signs them in. | The app | "Harbour Cafe is ready. Next: choose a plan." The sign-in service may ask for the password and the 6 digits once more here (trial T1). The app handles that by itself. |
| 8 | **Look around (optional).** Without paying they can open every page and build a playlist from sample media that TINNOX supplies, and preview it in the browser. They cannot upload, connect a screen or invite anyone yet. | The app | A banner: "No screen licences yet. Choose a plan to connect your first screen." |
| 9 | **Choose the number of screens.** | The app, Billing page | The choice from step 1 is filled in. The price before GST, the GST and the total. A box "Have a licence code?" for hardware buyers. The terms, with "By continuing you accept these terms". Button **Continue to payment**. |
| 10 | **Pay.** Business name, ABN, e-mail for receipts, billing address, phone and card. | Stripe Checkout | Stripe's page with the TINNOX name on it. |
| 11 | **Licences turn on.** Stripe tells the app. The app reads the subscription from Stripe and records it. | Stripe, then the app | Back on the Billing page: "Payment received. You have 3 screen licences, 0 in use." Usually a few seconds. A tax invoice arrives by e-mail from Stripe. |
| 12 | **Get a player.** Each screen needs a TINNOX player, a small box that plugs into the screen. They order players from TINNOX, or already have them (decision 27). | Selling site and TINNOX | An order page. The player arrives ready to use. Until it arrives, the "preview player" in any Chrome browser shows what the screen will play. It is for trying out, not for a public screen. |
| 13 | **Connect a screen.** As today: name the screen in the app, plug in the player, read the code it shows, type the code into the app. | The app and the player (`player.tinnox-one.com.au`) | "Screen connected. 1 of 3 licences in use." At the limit: "All 3 licences are in use. Add a licence to connect this screen." |
| 14 | **Publish.** Upload a picture or video, make a playlist, publish. As today. | The app | The screen plays it. |
| 15 | **Invite staff.** Name, work e-mail, role (Editor or Viewer). | The app (Users page), then the sign-in service | "Invitation sent." The person gets an e-mail at once, makes their own sign-in account (steps 4 to 6), or uses Google if the invited address is their Google address, and lands in the organisation. No TINNOX step. |

Steps 3 to 6 are all the typing before the customer is inside the product. Yodeck asks for a name, an e-mail and a password, and no second step (https://help.yodeck.com/en/articles/456277). From a person who signs up with e-mail and password we ask for one more thing, the second step, because these accounts control public screens and can send emergency messages. Michael has decided that it stays required, and that a passkey (a fingerprint or face check on the person's own device) should be supported beside the authenticator app if feasible (decision 2). At launch it is the authenticator app only: passkeys are not in the first version, and they are switched on only after trial T6 has passed with its conditions (decision 38). The aim for that day is that everyone still sets up the authenticator app, and the passkey is a faster way in afterwards. Whether the sign-in service can be made to work that way is part of the trial (section 4.6). Yodeck also lets people sign up with a Google account. Michael has decided that TINNOX does too, in the first version, and with Google only (decision 36, section 4.7). A person who takes that way is asked for no second step by us. That gap is residual 20, and Michael's acceptance of it is still open (decision 40).

If the customer closes the browser between step 4 and step 7, nothing is lost. They sign in later, the app says "You have no organisation yet", shows the same short form, and step 7 happens.

**Hardware buyers.** A customer who bought TINNOX screens with months included follows steps 1 to 9, types the licence code from their paperwork at step 9, and skips steps 10 and 11. They pay nothing by card until the included months end.

### 1(b) Life after that

| Event | What the customer does | Which site or system | What happens |
|---|---|---|---|
| **Add screens** | Billing page, **Manage subscription**, raise the number. | The app, then Stripe's Customer Portal | Stripe shows the charge for the rest of the paid period and takes it now. The new licences are there within seconds. If that charge fails, the number does not go up. |
| **Remove screens** | Disconnect a screen in the app. To pay less, lower the number in the portal. | The app; Stripe's portal | Disconnecting frees the licence at once. It does not lower the bill, and the Billing page says so. The lower number starts at the next renewal, with no refund for the current period. Until then the customer can undo it in the portal. |
| **Lowered below what is in use** | Nothing, or chooses which screen to disconnect. | The app | From the day the lower number is booked, a banner says: "From 3 March you will have 2 licences and 3 screens connected. The screen connected last (Front window) will be parked: it keeps playing, but gets nothing new. After 30 days parked it shows a holding screen. Disconnect a different screen if you prefer." The other screens carry on as normal. The 30 days for a parked screen, and the e-mail that warns of it, are a proposal (decision 6). |
| **Monthly or yearly renewal** | Nothing. For yearly, Stripe e-mails a reminder first, and the app shows "Renews on 3 March 2028" from 30 days before. | Stripe | The card is charged. A tax invoice is e-mailed. |
| **Monthly to yearly, or back** | Billing page, **Manage subscription**. | Stripe's portal | Both take effect at the next renewal date. Neither needs a refund. |
| **A payment fails** | Gets an e-mail from Stripe with a link. Owners see a banner: "A payment failed. Pay the overdue invoice by 24 March." Admins see "Ask an Owner to pay." | Stripe, the app | **Screens are not touched. Everything keeps working.** Stripe tries the card again several times over 3 weeks (decision 16). |
| **Still not paid after that** | Sees a banner on every page: "Your subscription has ended. Your screens keep playing until 23 April. After that they show a holding screen until you choose a plan." The organisation's contact address gets the same words by e-mail that day, again a week before the date, and again the day before. | The app | The organisation is *locked*: no publishing, uploads, new screens or invitations. Reading everything still works. A message already on the screens can always be cleared. Screens keep playing the last thing published for a fixed time (proposed: 30 days). |
| **Still not paid when that time is up** | Gets an e-mail: "Your screens now show a holding screen. Choose a plan and they come back within minutes." The banner says the same. | The app and each player | **Each screen shows the holding screen**: the words "Screen paused" on a calm dark-blue background. No word about money, no flashing, and no organisation name. It is dark outside the screen's working hours, as the customer's content was. No screen is unpaired and nothing is deleted. A screen that is offline that day keeps playing what it has until it is next online. An emergency message still shows above the holding screen, and can always be cleared. |
| **Cancel** | Billing page, **Manage subscription**, **Cancel**. The customer does it themselves, at any time. | Stripe's portal | The plan runs to the end of the paid period. Until then **Resume** undoes it. After that the organisation is locked, as above, and the holding screen follows the same fixed time later. Nothing is deleted. |
| **Come back** | Signs in, opens Billing, chooses a plan, pays. | The app, Stripe Checkout | Everything is as they left it: media, playlists, schedules, screens, users. A screen that shows the holding screen fetches the customer's last publication again by itself, usually within minutes. Nobody pairs anything again and nobody has to publish again. |
| **Long silence** | Nothing. | The app and TINNOX staff | After 90 days locked, the account contact gets an e-mail with a date. The data is kept at least 90 more days. Deletion is done by two staff, on the record. |
| **Update card, see invoices, change ABN or address** | Billing page, **Manage subscription**. | Stripe's portal | Stripe's page. Invoices download as PDF. |
| **Forgot password** | Clicks "Forgot your password?" on the sign-in page. | Sign-in service | A code by e-mail, then a new password. The second step is still asked for at sign-in. A person who signs in with Google has no password with us: Google's own recovery applies. |
| **Lost phone** | Asks TINNOX support. | TINNOX staff | Staff call back the phone number given at payment, tell the organisation's other Owners and Admins, and wait three days before the reset (section 4.4). It is slow on purpose. |
| **Lost the Google account** (a person who signs in with Google) | Asks TINNOX support. | TINNOX staff | We cannot reset a Google account. After the same checks, staff move the person's membership to a new sign-in. The command for that does not exist yet (sections 4.4 and 4.9). |
| **Wants to change from password to Google, or back** | Asks TINNOX support. | TINNOX staff | One e-mail address has one way to sign in (section 4.9). Staff switch it on request, after the same checks. |

**The money, on one line.** Sign-up is free. The first payment happens at step 10 and covers the first month or year. Stripe charges again at each renewal. A failed charge starts a 3-week window with a banner and Stripe's e-mails. After the window Stripe cancels and the app locks. A fixed time after the lock (proposed: 30 days), and never before the first warning e-mail has been sent, the screens show the holding screen. 90 days after the lock the deletion notice goes out. Deletion is never earlier than 90 days after that notice. So with these proposed numbers, a customer whose card fails has about seven weeks before any screen changes.

### 1(c) What TINNOX staff still do

| Job | When | How | What the customer sees |
|---|---|---|---|
| **Custom plan** | A customer clicks **Talk to us**: more than 50 screens, a managed service, single sign-on, or data that must not go to Stripe. | Sales agree the price. The customer signs up the normal way, which costs nothing. Staff then write a grant with one command: plan, screens, end date. TINNOX invoices the customer its usual way. | The same Billing page as everyone: "Custom plan, 60 screens, until 30 June 2028. Billed by invoice." |
| **Pay by invoice** | A school or council on the ordinary plan that needs a purchase order. PROPOSED: yearly, 5 screens or more, at the same price per screen. | As above: a staff grant, and TINNOX's own invoice with the customer's PO number on it. Staff match the bank payment by hand. Adding a screen goes through staff. | "Essential, 12 screens, until 30 June 2028. Billed by invoice." |
| **Hardware sold with months included** | TINNOX sells screens with 12 months of the Essential plan (PROPOSED in DEC-25). | Staff print licence codes in batches. One goes with each order. The customer or the installer types it in on the Billing page. No staff step on installation day. | "5 screens included with your hardware until 30 June 2027." From 60 days before the end: "Add a card. You will first be charged on 30 June." |
| **Customers set up by hand** | Any organisation staff created with today's command, before or after launch. | The command that creates the organisation also writes its first grant. Production has no customers today, so there is nothing to convert. Organisations in the test environment stay test data. | Their Billing page shows the grant. |
| **Players** | A self-serve customer orders players. | Sales and shipping, as for any hardware order (decision 27). | An order confirmation and a parcel. |
| **Support** | Any time. | Reset a lost authenticator under the rule of section 4.4. Restore an organisation whose only Owner has left. Refunds and card disputes, in Stripe's dashboard. Delete an organisation on request (two people). Approve web pages on screens. Watch for sign-up abuse. Free a person who is tied to an old organisation (decision 25). Switch a person between password sign-in and Google sign-in, and move the membership of a person who lost their Google account (section 4.9). Push back a holding-screen date for a customer who is waiting on a purchase order, by writing a short staff grant (section 6.5). | An answer from a person. |
| **Watching the money** | Weekly. | Stripe's dashboard shows failed payments, disputes, unverified ABNs and any webhook that did not arrive. A staff command lists every organisation with its plan, state, screens in use, parked screens, any risk flag, and any holding-screen date in the next 7 days, so staff can phone a customer who matters before a screen changes. | Nothing. |

Staff stop doing these: creating sign-in accounts, running the organisation command for ordinary customers, working the daily invitation queue, sending temporary passwords, resetting forgotten passwords.

One honest cost. The licence tool runs from a controlled computer with the database owner's rights, like today's tools (`AGENTS.md` section 1, Hosts). Only a few people hold those rights. The licence code keeps them out of the daily path, but custom deals and invoice customers still need one of them. Michael must name who (section 12, inputs).

---

## 2. Tiers

Everything in this section is PROPOSED. The recommendations it leads to (decisions 8 and 13 to 19) were accepted for now by Michael on 2026-12-16 and are not final (section 12). It builds on the tiers the repo already proposes (Essential, Professional, Managed: `docs/tinnox-mvp-spec.md:419-451`), which are themselves still proposals (DEC-25, `docs/decisions-2026-11.md:40`).

### 2.1 Recommended tier table

The third tier is called **Custom**, which is Michael's word. It carries what the repo's "Managed" tier offered. "Built" means in the code today. "Planned" means in the repo's documents but not built.

| | **Essential** | **Professional** | **Custom** (talk to us) |
|---|---|---|---|
| On sale | At launch | **Later**, when at least three of its extras are built | At launch |
| For | A shop, a clinic, a cafe, one office | Several sites, a school, a council office | More than 50 screens; a service level agreement; TINNOX does the content; no data at Stripe |
| How to buy | Card, in the app. Invoice for yearly orders of 5 screens or more | Card, in the app | Quote, then TINNOX's invoice |
| Images, video, PDF, playlists, layouts (4 zones), schedules, publish (built) | yes | yes | yes |
| Clock, date, countdown, ticker, QR and text apps (built) | yes | yes | yes |
| Offline alert e-mails, emergency messages (built) | yes | yes | yes, and TINNOX can watch the alerts |
| Users and the four roles (built) | unlimited | unlimited | unlimited |
| Audit log (built; DEC-18 says it is not a sales tier) | 24 months | 24 months | 24 months |
| Storage (built: 5 GB for every organisation, `packages/contracts/src/limits.ts:66`) | 5 GB | more, after the usage trial T15 | by agreement |
| Playback report (built: 93 days for everyone, DEC-42) | 93 days | 13 months when built | 25 months when built |
| Web pages on screens (built, behind a switch per organisation that staff set, DEC-49) | no | yes, after TINNOX's approval step | yes, after the approval step |
| Users limited to their own sites; read-only API; regular screenshots; brightness and on/off for LED controllers; PowerPoint (all planned) | no | yes, as each ships | yes |
| Single sign-on with the customer's own identity system (planned, CMS-70) | no | no | yes |
| Content changes by TINNOX, service level agreement, quarterly review (a service) | no | no | yes |
| 3 and 5 year prepaid terms; finance | no | no | yes |
| Support | business hours | priority, next business day | agreed in the contract |

Notes.

- **Why one self-serve plan at launch.** Professional has two real extras today: web pages and more storage. Web pages still need a staff approval for each organisation whatever the plan, and the storage figures are not proven until trial T15. At A$25 it would cost the same as Yodeck's Enterprise plan, which has single sign-on, workspaces and custom roles (https://www.yodeck.com/pricing/). Selling a plan on features that do not exist is also a risk under consumer law. A second plan costs real work too: two more Stripe prices, a plan switch in Stripe's portal, a rule for grants on different plans, and "not in your plan" checks. The model carries a `plan` on every grant from day one, so adding Professional later is two prices and one catalogue entry. Decision 8.
- **No user cap.** The repo's proposal caps Essential at 5 users (`docs/tinnox-mvp-spec.md:438`). Drop it. Yodeck gives unlimited users on every plan, the code has no cap, and every vendor we read prices per screen, never per user.
- **Storage stays as built** until real use is measured. The repo has three different storage proposals. Sending media to screens, not storing it, is the real cost (`docs/open-questions.md:51`).
- **Playback report on Essential.** The repo's proposal says 31 days. The code keeps 93 days for everyone. Promising less than what is built would mean writing code to take something away.
- **One plan per organisation.** Yodeck has the same rule. It keeps the bill simple.
- **Web pages** stay a staff switch on written request, as DEC-49 decided. They are planned as a Professional feature. A customer who gets them before Professional exists should be told that.

### 2.2 Compared with Yodeck

| | Yodeck (https://www.yodeck.com/pricing/, read 16 December 2026) | This proposal |
|---|---|---|
| Free for ever | 1 screen | None at launch (decision 29) |
| Entry | Basic AU$13 | **Essential about A$15** |
| Middle | Premium AU$18.50 | Professional about A$25, later |
| Top self-serve | Enterprise AU$25 | None. The top is "talk to us" |
| Custom | Enterprise+, by quote | Custom, by quote |
| Player | A free player with each yearly plan, or a discount without one | A TINNOX player bought from TINNOX (decision 27) |
| Trial | 30 days, 5 screens, no card | Deferred. A 30-day money-back promise instead (decision 18) |
| Sign-in | Password; Google or Microsoft | E-mail, password and a required second step: an authenticator app at launch, and a passkey later, once tested. Or Google sign-in, in the first version by Michael's decision 36. For a person who uses it the second step is whatever their Google account has, and we cannot see it (residual 20). No Apple or Microsoft sign-in |
| Failed payment | Red flashes on the screens from day 5. Screens switched off at 2 weeks (https://help.yodeck.com/en/articles/456134-what-happens-if-a-charge-for-my-subscription-fails) | A banner in the app only, for about seven weeks in all, with warning e-mails near the end. Then a calm holding screen with no word about money. Never a flash, never a bill on a screen (the numbers are proposals) |
| Inviting staff | An e-mailed link, valid 30 days, with a reminder | An e-mailed link, valid 14 days, no reminder at launch |
| Paying by invoice | Yearly plans, through sales | Yearly plans of 5 screens or more, through TINNOX |
| Tax invoice | Not stated for Australia | An Australian tax invoice with both ABNs |

Better than Yodeck on purpose: a bill never shows on a public screen, and a customer gets weeks and a warning by e-mail before any screen changes, where Yodeck flashes red from day 5; connecting a screen never adds a charge; prices are shown with GST; an Australian tax invoice; content stays in Australia.

Yodeck is ahead, and Michael should know the cost. It has a free plan, a no-card trial, a player in the yearly price, sign-in with Microsoft as well as Google, and a much longer feature list. A no-card trial is the norm in this market (Yodeck, ScreenCloud, Xibo). Until TINNOX has one, expect fewer visitors to become customers. Yodeck's A$13 also includes a player on yearly plans, so the real price gap is wider than A$2.

### 2.3 How the screen count works

- The customer **buys a number** of screen licences. Minimum 1. Above 50 the page says "Talk to us", as Yodeck does.
- A licence is **used when a screen is connected to a player**: the moment the operator types the pairing code (section 6.4). A screen that exists in the app but has no player uses none. So a customer can set up 10 screens in advance and connect them as licences allow.
- **Replacing a broken player** on the same screen uses no extra licence.
- **Disconnecting or deleting** a screen frees its licence at once. It does not lower the bill.
- Connecting a screen **never adds a charge**. At the limit the app refuses and offers **Add a licence**.

This is the OptiSigns model: a purchased count, used up by paired screens (https://support.optisigns.com/hc/en-us/articles/1500000493782-Billing-How-Do-I-Change-my-Subscription-Plan). It maps straight onto Stripe: one subscription line with a quantity (https://docs.stripe.com/billing/subscriptions/quantities).

Rejected: *count connected screens and bill for them automatically* (ScreenCloud). The bill moves without the customer deciding, and ScreenCloud needs a help article on avoiding unexpected charges for exactly this (https://help.screencloud.com/en/articles/14702229-how-to-manage-screencloud-licenses-and-avoid-unexpected-charges). Rejected: *count a screen record as a licence*. A record costs nothing and shows nothing.

### 2.4 Monthly and yearly

- Two prices per plan: per screen per month billed monthly, and per screen per year billed once a year.
- Yearly is the headline price. Stripe's own pricing guide advises this for business products (https://stripe.com/guides/atlas/saas-pricing).
- Monthly costs about 20% more (decision 14). The repo proposed 15% (`docs/tinnox-mvp-spec.md:430`). OptiSigns charges about 10% more.

### 2.5 Prices: a recommendation with its reasons. Michael decides.

| Plan | Yearly billing, per screen per month, before GST | Monthly billing, before GST | With GST (yearly / monthly) | Sensible range (yearly) |
|---|---|---|---|---|
| Essential | **A$15** (A$180 a year per screen) | A$18 | A$16.50 / A$19.80 | A$13 to A$19 |
| Professional (later) | A$25 (A$300 a year per screen) | A$30 | A$27.50 / A$33.00 | A$22 to A$32 |
| Custom | Quote. The repo's Managed band is A$49 to A$79 (`docs/tinnox-mvp-spec.md:426`) | | | |

Reasons.

- **Our cost per screen depends on the whole fleet, not on one customer's size.** On the single-server set-up, hosting is about A$10 a screen a month when TINNOX serves 25 screens in total, A$3.50 at 100 and A$1.60 at 1,000 (`docs/deployment-cost-comparison-2026-11-15.md:20`; the division is ours). On the high-availability set-up it is about A$25 at 25 screens, A$7.20 to A$7.90 at 100 and A$2.20 to A$2.90 at 1,000 (`docs/deployment-cost-comparison-2026-11-15.md:31-34`; `docs/yodeck-baseline-usage-limits-and-costs-2026-11-15.md:100`). So at A$15, hosting is covered once the whole fleet is about 20 screens on the simple set-up and about 50 on the high-availability one. Staff cost, not hosting, decides when the software pays for itself: about 1,800 to 2,300 paid screens (`docs/research/round2/R6-commercial-model.md:231`).
- **Stripe's cut.** 1.65% plus A$0.30 for each charge on an Australian card, plus 0.7% for Stripe Billing (https://stripe.com/au/pricing; https://stripe.com/au/billing/pricing). The A$0.30 is per charge, so small monthly bills cost most to collect. One Essential screen paid monthly (A$19.80): about A$0.77, or 3.9%. Two screens paid monthly (A$39.60): about A$1.23, or 3.1%. One screen paid yearly (A$198): about A$4.95, or 2.5%.
- **The market.** Yodeck in AUD is 13 / 18.50 / 25, with a player in the yearly price. OptiSigns is AU$12.75 to AU$14 for its first tier (https://www.optisigns.com/pricing). The wider band is A$7 to A$45.
- **Why A$15 and not A$13.** It is the bottom of the repo's own band and equals the A$180 value already put on the included year with hardware (`docs/tinnox-mvp-spec.md:423`). The case for being above Yodeck is Australian hosting, Australian invoices, local support and screens that are never flashed red or switched off at short notice. The case against is in section 2.2: no trial, no free plan and no player in the price. If Michael wants to match Yodeck, A$13 is the figure.
- The real media use per screen is not measured yet (trial T15). The price should be checked against it before it is published.

**Decide prices before the Stripe price objects are made.** Whether a Stripe price includes GST cannot be changed afterwards (https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior).

### 2.6 The custom tier, and paying by invoice

- Custom is sold by a person, never by checkout. Every vendor does this.
- **Invoice payment is a way to pay, not a tier.** A school with 12 screens is an ordinary Essential customer. The pricing page says: "Yearly plans of 5 screens or more can be paid by invoice at the same price. Talk to us." The floor is PROPOSED (decision 19).
- At launch every invoice customer, Custom or not, is a **staff grant** with an end date. TINNOX sends its own invoice with the customer's PO number. Nothing about that customer goes to Stripe. This is also the answer for a customer who cannot accept billing data at Stripe (section 7.11).
- Rejected for launch: *a Stripe subscription paid by invoice, linked to the organisation.* Stripe starts such a subscription as active before any money arrives, its retry settings do not apply to it, the customer cannot change it in Stripe's portal, and Stripe offers no AUD bank transfer for an Australian account (https://docs.stripe.com/billing/subscriptions/overview; https://docs.stripe.com/payments/bank-transfers). It needs its own design. It is listed in phase 6.
- What happens when an invoice is overdue is a staff choice: the grant's end date. Staff put any days of grace into that date (decision 19).

### 2.7 GST

- At launch, sell to **Australian businesses only**, in AUD (decision 15). Every sale then has 10% GST.
- The selling site and the app show **both** numbers with equal weight: "A$16.50 a month inc GST (A$15 + GST)". A price a consumer can see must show the total (ACCC, https://www.accc.gov.au/consumers/pricing/price-displays). Whether that wording is prominent enough is on the lawyer's list (section 11.3).
- Stripe prices are created **before GST**. One fixed 10% GST rate is added to every subscription.
- **The ABN is asked for at payment (decision 15).** Stripe prints "Tax Invoice" at the top only when three things are true: TINNOX's own ABN is set on the Stripe account, a tax rate is on the subscription, and the customer has an ABN and an address on file (https://support.stripe.com/questions/issue-invoices-to-australia-and-new-zealand-customers). Requiring the ABN also holds the "businesses only" line. What a customer with no ABN would receive is trial T8.
- Rejected for launch: *Stripe Tax* (automatic tax). It costs 0.5% more. A fixed rate is simpler and free. How Stripe Tax treats an Australian seller billing an Australian business that gives an ABN is **unverified**: one Stripe table says no tax is applied when that ID is given "in line with the relevant laws", and Stripe's Australia page says GST is calculated when seller and buyer are both in Australia (https://docs.stripe.com/tax/checkout/tax-ids; https://docs.stripe.com/tax/supported-countries/asia-pacific/australia). Trial T8 compares the two.
- **A gap with the fixed rate.** Nothing in Checkout stops an overseas business from paying, and it would be charged GST it should not pay. The sync reads the billing country and flags any that is not Australia for staff (section 7.5). The terms say "Australia only".
- Tax invoices come from Stripe, by e-mail and in the portal. The app makes none.

---

## 3. Sites and domains

### 3.1 What lives where

| Address | What it is | Who serves it | Holds customer data? |
|---|---|---|---|
| `tinnox-one.com.au` and `www.tinnox-one.com.au` | **The selling site**, on both names. Product name "Tinnox One". **Stage 1, being built now:** product pages and "Talk to us". No prices and no "Get started" button. The legal pages stay unpublished until the lawyer's text is in. **Stage 2, at opening:** pricing with the calculator, supported players and how to order one, "Get started" linking to the app's sign-up, terms, privacy statement, refund policy, help pages. | A small static site in its own new repository, kept and deployed apart from the app | No. No sign-in, no cookies, no outside scripts, no forms that post to the app |
| `app.tinnox-one.com.au` | **The app and its API.** The sign-up form, the invitation page, sign-in, the CMS, the Billing page. | Today's server (`infra/deploy/Caddyfile:57-71`) | Yes |
| The sign-in pages' address. Either Amazon's (like `<name>.auth.ap-southeast-2.amazoncognito.com`) or TINNOX's (`auth.tinnox-one.com.au`). Decision 3: the TINNOX one, accepted for now by Michael and not final (section 4.8) | **Sign-in pages.** Create account, e-mail code, second step, forgot password. TINNOX colours and logo. | Amazon Cognito, Sydney. With a TINNOX address the pages pass through a front that AWS runs (CloudFront) | E-mail, password, second step |
| `checkout.stripe.com`, `billing.stripe.com` | **Payment page and Customer Portal.** | Stripe | Billing details and card |
| `player.tinnox-one.com.au` | **The player** on screens. Unchanged. It must never move: moving it means pairing every screen again (`docs/deployment-plan-2026-11-24.md:289-290`). | Today's server | Device credential |
| `mail.tinnox-one.com.au` | Not a website. The name our e-mails are sent from. | Amazon SES, Sydney | No |
| `app.test.`, `player.test.` | The test copies, used with a Stripe sandbox. | The CMS | Test data only |

Where the three things Michael asked about live:

- **Pricing**: the selling site. It is a page, not software.
- **Sign-up**: the app. The selling site only links to it.
- **Billing**: a page inside the app that shows our own record (plan, licences, state) and has buttons that open Stripe's pages. The card form and the invoices are Stripe's.

This is the split every vendor we read uses: selling site on the bare name or `www`, product on `app.`. Yodeck is split this way, with sign-up and billing on the app host. The repo already decided that the bare domain is "a product page later" and that "the portal does not go on the bare domain" (`docs/deployment-plan-2026-11-24.md:298-301`). On the live check of 16 December 2026 the bare domain showed what looked like a registrar's parking page. Stripe asks for a real business website before it activates an account, so a public site is needed before phase 3.

**The selling site is being built now (decision 22).** Michael, 2026-12-16: "website is building in other session". What is recorded here is what this design needs to know about it. The site has its own repository and its own session, and this note does not design it.

| Point | As it is being built |
|---|---|
| Where | In its own new repository, apart from the CMS |
| What kind | A static site. No cookies and no outside scripts. These are the rules of section 3.2, item 5 |
| Address | `https://tinnox-one.com.au/` and `www`. Which of the two names forwards to the other is the site's own setting. This note writes `www` where it needs one name |
| Product name | "Tinnox One" |
| Look | Styled after TINNOX's company site, https://tinnox.com.au/ |
| Structure | Yodeck's site is the model for the structure only. Not for its words and not for its images |
| Stage 1, now | Product pages and "Talk to us". No prices. No "Get started" button. The legal pages are unpublished until the lawyer's text is in |
| Stage 2, at opening | Pricing, the calculator, and "Get started", which links to the app's sign-up page |

What this design leans on from the site.

- **Stripe's "real business website"** is stage 1.
- **Real money in phase 3 needs more than stage 1.** The terms, the refund policy and a privacy statement that names Stripe must be public before a customer pays. Those are the site's legal pages, and they wait for the lawyer's text. So the lawyer's text is on the path to phase 3, not only to phase 5.
- **Google's check of our name** needs a public home page and a privacy policy on the domain (section 4.7). Stage 1 gives the home page. The privacy policy is one of the pages that wait.
- **The sign-in address** needs the bare name to keep its address record (section 4.8). A site that answers on the bare name keeps it there. The site's repository should say that the record must stay.
- **Stage 2 is phase 5** of section 11: prices and "Get started" appear on the day the app's sign-up page is open.
- **One name.** The site says "Tinnox One". This note, the app's pages and its e-mails say "TINNOX CMS" today. Which name the app, its e-mails, Google's sign-in screen and the card statement show is not settled here. They should agree before stage 2. It is on the list of things only Michael can supply (section 12).

Options rejected.

- *A sign-up form on the selling site that posts to the app.* The app refuses any change that does not come from its own address (`apps/api/src/auth/session.ts:118-155`), and it allows no cross-site calls to its API at all (control B9, `docs/security/control-matrix.md:33`). Those rules are worth keeping.
- *The app on the bare domain and the selling site on a subdomain.* It breaks the repo's rule and would spread the app's strict transport header to every subdomain (`apps/api/src/app.ts:87`).
- *Stripe's embedded payment form inside the app.* It needs Stripe's scripts on our pages. The app's page rules allow scripts from the app only (`apps/portal/index.html:12-13`). Stripe's hosted page keeps those rules untouched and keeps cards wholly off our pages, which is the lightest card-security duty, "SAQ A" (https://stripe.com/guides/pci-compliance).
- *No longer rejected: our own address for the sign-in pages from day one.* The first round set it aside because it needs a certificate in a US AWS region and a CloudFront distribution, "which the project does not use" (`infra/aws/identity.yml:106-108`). The cost check of 16 December found no extra monthly cost and about a day of work, and the project already holds a certificate of that kind for the player's release files (`infra/aws/README.md:192-202`). A passkey is tied to the address it was made on, and anyone can create a look-alike name under Amazon's shared address and copy the branding. It is now the recommendation of decision 3, and Michael accepted it for now on 2026-12-16 (section 4.8).

### 3.2 What the cookie and origin rules mean for this split

"Origin" means the exact address of a site: scheme, name and port. `www.` and `app.` are different origins, but the same *site* to a browser.

1. **The sign-in cookie belongs to `app.` only.** Its name starts with `__Host-`, which makes the browser keep it to that one host (`apps/api/src/auth/session.ts:31-56`). The selling site can never read it. Its buttons are plain links.
2. **The app accepts changes only from its own origin.** A form on `www` that posts to `app` is refused. Nothing on the selling site can act as a signed-in user.
3. **The new public route for browsers applies that rule itself.** The origin check lives in the signed-in path today. The route that starts a sign-up or an invitation is not signed in, so it runs the same check on its own, and a refusal is recorded like today's cross-site refusals (section 10.5).
4. **That route is called by the app's own page code, and answers with an address.** The page then moves there. It is not a form post that redirects. The page rule `form-action 'self'` stays as it is. Chromium may apply that rule to a redirect after a form post (**unverified**, trial T1), which is the reason for this shape.
5. **The selling site must stay "clean".** A cookie set there for the whole domain would be sent to `app.` too, and to `auth.` if the sign-in pages move to a TINNOX address. AWS warns that large cookies from other names can then break sign-in (section 4.8). Rules for the selling site: no cookies; no scripts from third parties; visitor counting only of the cookie-free kind; no customer data. The "Talk to us" and player order forms go to TINNOX's existing sales tools (DEC-16 already says the back office may hold data outside Australia), never to the CMS. The site now being built follows these rules (section 3.1).
6. **The plan choice survives sign-up without the server.** The app's sign-up page keeps the screens and interval in the browser tab's own short-term storage. Nothing personal is in a link.
7. **Going to the sign-in service or to Stripe and back is a normal page move.** The cookie rule (`SameSite=Lax`) allows it. The Cognito return already works this way. With Google sign-in, the sign-in service sends the browser on to Google and takes it back itself; the app's own hop does not change. The Stripe return is to be confirmed in real browsers (trial T14).
8. **No Stripe script runs in the app.** The page rule stays `script-src 'self'`.
9. **The Stripe webhook is a new kind of caller.** It is a server, not a browser. It has no cookie and no `Origin`. It proves itself with a signature (section 7.5). No route like this exists today.
10. **The selling site cannot be shown on a screen as a web page.** The app refuses web pages under TINNOX's own domain (`apps/api/src/config.ts:473-480`). This is fine. It is noted so nobody is surprised.
11. **E-mail names.** The domain has no SPF or DMARC record today. Phase 2 adds the records for `mail.`, and also a DMARC record with policy "reject" on the bare domain, so nobody can forge account e-mails from names that send nothing.

---

## 4. Sign-up and identity

### 4.1 How a person gets a sign-in account without staff

**Switch on the sign-in service's own self-registration.** Cognito then creates the account, e-mails the code and sets up the second step, on its own pages.

- Today the pool refuses it: "People do not register themselves: TINNOX creates each account" (`infra/aws/identity.yml:81-83`). It is one setting, and it can be changed on an existing pool.
- Cognito has a sign-up page the app can link to directly, with the same parameters as a normal sign-in (https://docs.aws.amazon.com/cognito/latest/developerguide/managed-login-endpoints.html).
- When the second step is required, Cognito's pages show the QR code and check the set-up themselves (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-mfa-totp.html).
- **One thing AWS says that the design must survive.** "The first time that a new user signs in to your app, Amazon Cognito issues OAuth 2.0 tokens, even if your user pool requires MFA" (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-mfa.html). The API refuses any sign-in that does not prove the second step (`apps/api/src/routes/auth.ts:283-298`). So the very first sign-in after sign-up may be refused. The design handles it: when a sign-up or an invitation sign-in arrives without that proof, the API sends the browser back to the sign-in service once, asking for a fresh sign-in. The API already does exactly this in another case (`apps/api/src/routes/auth.ts:417-446`). The second pass asks for the password and the 6 digits and carries the proof. Trial T1 finds out whether the extra pass happens at all.
- **A person who uses Google never sees these pages.** Cognito makes a profile for them at their first Google sign-in, whether self-registration is on or off (`docs/sso-design.md` section 9.1). No code is e-mailed and no QR code is shown. Section 4.7 has what that means.

Rejected: *the API creates accounts at Cognito.* The API would hold administrator rights over the pool. The roles record names the risk: "A stolen secret can take over accounts" (`docs/portal-v2/stage-c-roles-decision.md:288`). The API has no AWS access today and refuses to start with provisioning credentials (`apps/api/src/config.ts:246-265`). With self-registration it needs none. "Not at launch" in the first round: *sign in with Google, Apple or Microsoft*, as Yodeck offers. **Michael has since decided that Google sign-in is in the first version, and that Apple and Microsoft are not** (decision 36). A sign-in passed through from Google carries no proof of a second step from Cognito, and today the API requires that proof. The check of 16 December confirmed this. So the API's check must become a rule per provider, and the gap that leaves is residual 20. Section 4.7 has the whole answer.

### 4.2 The pool's settings

| Setting | Today (`infra/aws/identity.yml`) | Proposed | Can it change after the pool exists? |
|---|---|---|---|
| Sign-in name | E-mail address (`:69-71`) | Same. **DECIDED by Michael, 2026-12-16:** "email is fine" (decision 1) | **No. Fixed for ever** |
| Region | Sydney (`:42-49`) | Same (DEC-13) | **No** |
| Required attributes | E-mail is not required (DEC-44) | Same | **No** |
| Self-registration | Off (`:81-83`) | **On**, from phase 4 | Yes |
| E-mail verification | On | Same. It becomes the gate for every new account | Yes |
| Second step | Authenticator app, required for everyone (`:84-86`) | Required for everyone who signs in with e-mail and password. **DECIDED by Michael, 2026-12-16:** "2FA required, we should support both authenticator and passkey if feasible" (decision 2). At launch the authenticator app only: "are you suggesting auth app for 2FA only? if so, okay." A passkey beside it later, once trial T6 passes (section 4.6). The pool asks a person who signs in with Google for no second step (section 4.7) | Yes, by AWS's API. Loosening it is a security decision, not a setting |
| Passkeys | Off | Off in the first version (decisions 2 and 38). Later: four pool settings, one client setting and one switch on each person's account, written out in section 4.6. PROPOSED | Yes. But the address a passkey is tied to must not change once people have passkeys |
| Sign-in pages' address | Amazon's (`:106-116`) | `auth.tinnox-one.com.au`. Decision 3, accepted for now by Michael and not final (section 4.8) | Yes. Free while nobody depends on it. Google sign-in depends on it from phase 4; passkeys and single sign-on later |
| Sign-in with Google, Apple or Microsoft | None: local accounts only (`:127`) | **Google only, from phase 4. DECIDED by Michael, 2026-12-16:** "launch the first version with Google support only" (decision 36, section 4.7). Apple and Microsoft: none | Yes |
| Forgotten password | Staff only (`:87-91`) | **Self-service, by a code to the verified e-mail address**, from phase 2 | Yes |
| Lost authenticator | Staff only | Staff only, under a stricter rule (4.4) | n/a |
| E-mail sender | Cognito's shared sender, "at most 50 a day" (`:102-104`) | **TINNOX's own Amazon SES sender in Sydney** | Yes |
| Password | 12 characters or more | Same | Yes |
| Rate limit on the sign-in pages | None | **AWS WAF, a limit per internet address** | Yes |
| What the app is told about the person | Only "e-mail verified: yes or no" (`:161-163`) | **Also the e-mail address**, read when an organisation is created and when an invitation is accepted (sections 5 and 8). From phase 4, also which provider signed the person in: the pool itself, or Google (section 4.7) | Yes |
| TINNOX staff accounts | Same pool | Same pool. Staff have no special powers inside the app | n/a |

Facts behind the table, from AWS's pages.

- The shared e-mail sender is below what production needs. AWS says to use SES. The SES account must first leave its "sandbox", a limit on new accounts (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html).
- Password reset by e-mail is allowed when the second step is an authenticator app. Cognito only forbids using the same channel for both (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-mfa.html).
- A WAF rule that shows a CAPTCHA breaks the authenticator set-up page unless two background calls are left out of it (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-waf.html). So start with a plain rate limit. Add a CAPTCHA only if robots appear.
- **A passkey can count as the second step.** AWS: "passkeys with user verification can satisfy MFA requirements as first-factor when you set `FactorConfiguration` to `MULTI_FACTOR_WITH_USER_VERIFICATION`", even in a pool where MFA is required (same MFA page). A passkey kept in Apple's or Google's password manager survives a lost phone and needs no QR code. The check of 16 December read further. AWS's own table reports a passkey sign-in to the app as `swk` or `hwk`, not as `mfa`, and the API accepts only `mfa` today. So the API would probably refuse every passkey sign-in until one setting is changed. Whether Cognito adds `mfa` as well is **unverified** (trial T6). The review of this round found one more thing on the same AWS page: a person who already has an authenticator app can use a passkey only when a switch on their own account is on, and no page says who turns it on. Section 4.6 has the settings and the test.

### 4.3 What must be right before the production pool is created. Two answers are in; the third is accepted for now.

The production pool does not exist yet. A new pool gives every person a new identity, so the pool is made once and kept (`infra/aws/identity.yml:52-64`). Production deployment (CMS-37) is in progress, so these come first.

1. **The sign-in name (decision 1). DECIDED by Michael, 2026-12-16: "email is fine".** With e-mail as the sign-in name, Cognito's sign-up says so when an address already has an account. AWS: "The `SignUp` operation always returns `UsernameExistsException` when a username is already taken." The setting that hides such answers covers sign-in and password reset, not sign-up. The only way round is a pool created with a separate username and the e-mail as an "alias", which cannot be added later (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pool-managing-errors.html). So the message is accepted with the decision. It reveals that an address has *an* account. It never reveals which organisation. Nearly every service on the web says the same. It becomes a written residual (section 10.4, residual 1).
2. **That Cognito is the production sign-in service. DECIDED by Michael, 2026-12-16: "confirm".** The backlog item "A3" is still open on paper (`docs/implementation-backlog.md:30`), and its owner can now close it. The roles record says: "Do not onboard real customers before A3 is decided: changing the identity provider changes every `sub`" (`docs/portal-v2/stage-c-roles-decision.md:337`). Self sign-up makes this final.
3. **The sign-in pages' address (decision 3). Accepted for now by Michael, 2026-12-16: a TINNOX address from the start. Not final.** Michael asked: "if we make it tinnox one now, does it introduce extra cost? how much?" The answer is in section 4.8: nothing extra each month, and about a day of work once. Asked then whether he accepted a TINNOX address from the start, he said of it and the other open recommendations: "I accept other decisions for now". Customers will see the address. Cognito does not fix it, and a TINNOX address can be added to a pool that already exists. But each single sign-on client will be set up against it (`docs/sso-design.md` section 1), a passkey is tied to the address it was made on (and once a TINNOX address exists, AWS requires it as the passkey address), and Google and Apple sign-in are registered against it. So the address must be final before Google sign-in is set up in phase 4, and before the first passkey and the first single sign-on customer. The cheapest day to do it is before the production pool has any users.
4. **The second step stays required (decision 2). DECIDED by Michael, 2026-12-16: "2FA required, we should support both authenticator and passkey if feasible".** The authenticator app is required from the first day, and at launch it is the only second step: "are you suggesting auth app for 2FA only? if so, okay." The passkey is feasible by AWS's pages and is added after the first version, when its test passes (section 4.6). The rule covers people who sign in with e-mail and password. A person who signs in with Google is outside it (section 4.7).

Everything else in the table can be switched on later. So with decisions 1 and 2 answered, the production pool can be created now with self-registration off. Decision 3 does not block the pool. It must be final before Google sign-in is registered against the address in phase 4, and before any passkey.

### 4.4 Recovery

- **Forgotten password:** self-service, from phase 2. This closes a gap the Yodeck comparison lists as High (`docs/yodeck-gap-analysis-2026-11-28.md:530`).
- **Lost authenticator:** Cognito has no self-service for this. An administrator removes the old set-up, and the person sets up a new one at the next sign-in. It stays with staff, using today's tool (`provision-member mfa-reset`).
- **The rule for that reset is written here, not left to a runbook (decision 11).** The first draft let staff check "the billing contact and the last invoice number". A review showed that both arrive in the same mailbox as the new password-reset code. For a cafe, the billing e-mail and the Owner's sign-in e-mail are usually one address. So one stolen mailbox would have been the whole account, with the power to put a false "Evacuate" on every screen. The rule instead:
  1. If the organisation has another Owner or Admin, staff confirm with that person through the app's own channel: the request is shown to them as a banner, and one of them must agree.
  2. For a sole Owner, staff **call back the phone number given at payment** (Checkout asks for one, and it is kept at Stripe), or the number on TINNOX's own sales record for a hardware customer. A request that arrives only by e-mail is never enough.
  3. Every reset waits **three days**. During that time the organisation shows a banner to anyone who signs in, and the account contact and the verified alert addresses get an e-mail.
  4. An organisation that has never had a licence has nothing to protect. Staff may reset it on a request from the mailbox alone.
- The sign-up page tells people the phone is the way back in (section 1(a), step 3). The app says "Add a second Owner" once a second person has joined.
- **A person who signs in with Google (section 4.7).** They have no password and no authenticator app with us, so none of the resets above applies to them. If they lose the Google account, Google's own recovery is the only self-service. Failing that, staff move their membership to a new sign-in. PROPOSED: after the same checks as an authenticator reset, which are that another Owner or Admin agrees, or the phone call-back, and the three-day wait. The command that moves a membership does not exist yet (section 4.9). A take-over of the Google account is a take-over of the CMS account. We cannot see it happen, and we may not be able to make that person sign in afresh (residuals 20 and 21).
- **Passkeys are not in the first version (decisions 2 and 38).** The points below about passkeys apply from the day they are switched on. They are also the reason for waiting.
- **What a passkey changes for recovery (section 4.6).** A passkey kept in Apple's or Google's password manager comes back on a new phone when the person signs in to that account, so a lost phone is a much rarer problem. A passkey on a security key is lost with the key. A stolen device is not a way in by itself: the device must be unlocked before it will use the passkey.
- **As far as AWS's pages show, nobody can delete a person's passkey.** Cognito's list of actions has `ListWebAuthnCredentials` and `DeleteWebAuthnCredential`, and no administrator form of either (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_Operations.html). Both work only with the person's own access token, and that token must carry the scope `aws.cognito.signin.user.admin` (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DeleteWebAuthnCredential.html). The app's client grants `openid` only, its own comment says no user can use that scope, and the API keeps no access token (`infra/aws/identity.yml:130`, `:144`, `:165-166`). So staff cannot delete a passkey, and the app cannot. The person could do it only on a page of Cognito's own. AWS describes a page for adding a passkey and none for removing one (https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-authentication-flow-methods.html). Whether a removal page exists is **unverified** (trial T6, step 9).
- **What staff can do.** They can see that a person has a passkey: `AdminGetUserAuthFactors` lists `WEB_AUTHN` (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminGetUserAuthFactors.html). They can switch off "a passkey counts as the second step" for that one person: `AdminSetUserMFAPreference`, field `WebAuthnMfaSettings` (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminSetUserMFAPreference.html). By AWS's table that should stop the passkey from signing in while the second step is required. Whether it does in our pool is **unverified** (trial T6, step 14). They can disable the account (`AdminDisableUser`). They can remove a lost authenticator, as today. Staff do these in AWS with their own AWS role, as they do the authenticator reset today. The first two calls are new to the staff procedure.
- **Why this matters more than a lost phone: a take-over.** Someone who gets into an account once (a phished password and code, or an unlocked browser) can add a passkey of their own. A person may hold 20. After that, a password change, `provision-member mfa-reset`, "Sign out everywhere" and the incident scripts do not put them out. All of those work by setting a cut-off and asking for a newer sign-in (control B1, `docs/security/control-matrix.md:25`). The passkey gives exactly that: a fresh sign-in with a new `auth_time`. Said plainly: **if someone gets into an account once and adds a passkey, TINNOX cannot delete it.** These are the accounts that can put "Evacuate" on every screen. The first wording of this round treated the point as a lost-phone nuisance. It is a hole in incident response.
- **The staff steps for a suspected take-over, with passkeys on (PROPOSED; to go into the runbook by its owner).** (1) Disable the account in Cognito at once, and end its sessions with the incident script. (2) Read the person's sign-in methods. If a passkey is listed, turn that person's passkey switch off. (3) Confirm the real person by the call-back rule above. (4) Reset the password and the authenticator, then enable the account. (5) If trial T6 shows that a passkey still signs in with the switch off, the account must stay disabled. The only way left is then to delete the account and make a new one. That gives the person a new identity, and it needs a tool that moves a membership to the new identity. **That tool does not exist.**
- **So a working way to take a passkey away is a condition of switching passkeys on** (section 4.6; decision 38; residual 19).
- **One more risk to settle first.** If a person could have a passkey and no authenticator app, then a stolen mailbox might be enough: reset the password by e-mail, then be asked to set up a new authenticator. Whether Cognito allows that is **unverified** (trial T6, step 5). "Nobody is told they may drop the authenticator app" is advice, not a control. So step 5 has a pass mark, and section 4.6 says what follows if it fails.
- Later, not now: let the API reset an authenticator at an Owner's request. That needs one narrow AWS right in the API and its own review.

### 4.5 Abuse controls, in the order an attacker meets them

| Step | Control | Where |
|---|---|---|
| Starting a sign-up | A rate limit per internet address; the same-origin check | The app |
| Creating an account | A rate limit per address (WAF). The e-mail must be verified by code. A Google sign-in brings an address that Google has checked, and no code from us. **Control of a mailbox is the only real barrier.** The second step does not stop a robot: an authenticator code is arithmetic on a secret the robot is handed | Cognito, WAF |
| Blocking someone else's address | With e-mail as the sign-in name, anyone can start a sign-up for an address they do not own. The account then sits unconfirmed, and the real owner may be unable to sign up, sign in or reset (a reset is sent only to a verified contact, https://docs.aws.amazon.com/cognito/latest/developerguide/signing-up-users-in-your-app.html). Whether Cognito ever removes such accounts by itself is **unverified** (trial T2). Expected fix: a small scheduled job in TINNOX's AWS account, outside the API, that deletes accounts still unconfirmed after 24 hours, which is how long the code is valid | AWS, outside the API |
| A second account on the same address | One e-mail address, one way to sign in: the second way is refused (section 4.9) | Cognito or the database (decision 41) |
| Creating an organisation | Only inside a real sign-in with a verified e-mail, and with the second step for a password account. A Google sign-in carries none (section 4.7). One organisation per person, held by the database (`db/migrations/0001_schema.sql:58-61`). A short list of throw-away mail domains is refused. **A ceiling on new organisations per day, enforced inside the database function** (section 5.2), so a faulty or hijacked API cannot pass it. Past it, sign-up says "try again tomorrow, or contact us" and staff are told. Staff can raise the number | The app, the database |
| An organisation that has not paid | No uploads, no screens, no publishing, **no invitations and no alert e-mail addresses**, so our mail service cannot be used to write to strangers | The app |
| Paying | Checkout can be reached only by a signed-in Owner. Stripe advises exactly this against card testing (https://docs.stripe.com/disputes/prevention/card-testing). Stripe's hosted page has its own robot checks. Checkout, portal and sync requests are counted per organisation in the database, as emergency messages are today, because Stripe's own limit is for TINNOX's whole account | The app, Stripe |
| Nothing valuable is free | No free plan and no card-free trial at launch | |
| Unpaid organisations that are never used | Listed for staff. Deleted after a set time, with an e-mail to the account contact (decision 32) | Staff |

Two honest limits. The daily ceiling fails closed: an attacker with many real mailboxes could use up a day's sign-ups. That is why it sits behind the per-address limits and raises an alert. And the app's own rate limits are held in memory on one server (`apps/api/src/app.ts:92-97`). The deployment plan asks for those limits to be shared, "or the per-copy limits accepted in writing" (`docs/deployment-plan-2026-11-24.md:253`). Decision 33 is that acceptance.

### 4.6 A passkey beside the authenticator app

**DECIDED by Michael, 2026-12-16:** "2FA required, we should support both authenticator and passkey if feasible". A check was made after his answer. By AWS's own pages it is feasible on the pool as it is. Several things are not proven, so the passkey is switched on only after trial T6 with its pass marks, and it is not promised to customers before. Everything below the decision itself is PROPOSED.

**Also DECIDED by Michael, 2026-12-16, in the third round: passkeys are not in the first version.** He asked: "are you suggesting auth app for 2FA only? if so, okay." The answer given to him was yes: the authenticator app only at launch, and passkeys later, once the test shows a working way to remove one. So this section describes something that is switched on after the product opens. His first answer stands as the aim.

**What a passkey is here.**

- **It replaces the password and the code together.** It is never "password, then passkey": AWS says a passkey cannot be the second step after a password (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-mfa.html). It counts as two steps in one because the person holds the device, and the device checks the person with a face, a fingerprint or its PIN. AWS calls that check "user verification".
- **AWS has a pool setting for exactly this.** With `MULTI_FACTOR_WITH_USER_VERIFICATION`, a passkey that checks the person meets the "second step required" rule by itself, in a pool where the second step is required (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_WebAuthnConfigurationType.html). No dated AWS note says when this setting was released (**unverified**). It is in today's API, CloudFormation and developer pages.
- **It also needs a switch on each person's account.** AWS's table of who can sign in how has two rows for a pool like ours (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-mfa.html). Row "Required", "Configured": a person with an authenticator app set up cannot sign in with a passkey. Row "Required (with passkey MFA enabled)", "Passkey MFA configured": that person can. The difference is "passkey MFA" for that person. It is the field `WebAuthnMfaSettings`, set by `SetUserMFAPreference` or `AdminSetUserMFAPreference`: when it is on, "passkey sign-in is available when MFA is required" (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_SetUserMFAPreference.html). The first wording of this round missed it.
- **The authenticator app keeps working next to it.** That is what the same row of the table says: after a password, the person is still asked for a second step. `AdminGetUserAuthFactors` can list a passkey and an authenticator for one person. It is not tried on our pool (trial T6, step 4).
- **It needs nothing the pool lacks.** Passkeys need the Essentials plan and the current sign-in pages. The pool has both (`infra/aws/identity.yml:65-68`, `:113-116`). There is no extra charge (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-sign-in-feature-plans.html).
- **How it looks.** The sign-in page asks for the e-mail address first, sees that the person has a passkey, and offers it. A person can hold up to 20 passkeys (https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-authentication-flow-methods.html).
- **Who gets asked to make one.** A person who signs up by themselves is asked at sign-up. A person TINNOX created, or who signed up before passkeys were on, is not asked. For them the app shows an "Add a passkey" link to a Cognito page that only a signed-in person may open (same page).
- **Devices.** Chrome on Android, iPhone, Mac, Windows and Linux are listed by Google (https://developers.google.com/identity/passkeys/supported-environments). Safari and Firefox are expected to work and were not checked (**unverified**). On a shared office computer the person uses their phone, or the authenticator app.

**The settings (PROPOSED; none is applied).** All of them can be changed on a pool that already exists, with no interruption (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-cognito-userpool.html).

```yaml
# infra/aws/identity.yml, as it would read
UserPool:
  UserPoolTier: ESSENTIALS                  # unchanged
  MfaConfiguration: 'ON'                    # unchanged: the second step stays required
  EnabledMfas: [SOFTWARE_TOKEN_MFA]         # unchanged: the authenticator app stays
  Policies:
    SignInPolicy:
      AllowedFirstAuthFactors: [PASSWORD, WEB_AUTHN]
  WebAuthnFactorConfiguration: MULTI_FACTOR_WITH_USER_VERIFICATION
  WebAuthnUserVerification: required        # the default is "preferred"
  WebAuthnRelyingPartyID: <the final sign-in host, written out>
ApiClient:
  ExplicitAuthFlows: [ALLOW_REFRESH_TOKEN_AUTH, ALLOW_USER_AUTH]
```

And one setting of the API: `OIDC_MFA_AMR_VALUES=mfa,swk,hwk`.

And one switch on each person's account, which is not in the template: `WebAuthnMfaSettings: { Enabled: true }`.

What each one means, and what a reviewer should look at.

| Setting | Why | To judge |
|---|---|---|
| `WebAuthnFactorConfiguration` | Makes a passkey count as the whole second step | Without it a pool with a required second step refuses passkeys |
| `WebAuthnUserVerification: required` | Only a device that checks the person can make or use a passkey. A plain security key with no PIN is refused | The default, `preferred`, lets a person make and use a passkey on a device that does not check them (AWS's passkey page). Whether such a passkey would then count as the second step is not documented (**unverified**), so `required` avoids the question |
| `WebAuthnRelyingPartyID` | The address a passkey is tied to. Written out, so nobody has to guess which address is in force | AWS advises setting it before the product is public: if it changes, every person must make their passkey again. **Once the pool has a TINNOX address, AWS requires that address here**, whether or not Amazon's address is kept as well: the passkey address "must be the fully-qualified domain name of your custom domain" (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_WebAuthnConfigurationType.html; the CloudFormation page says the same). So writing out Amazon's address would not survive adding a TINNOX one, as the first wording of this round claimed. Another AWS page says Amazon's address can still be entered as a "Third-party domain" (https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-authentication-flow-methods.html). The pages disagree (**unverified**). Either way a browser refuses a passkey on a page whose address does not match. So the TINNOX address must come first, and a passkey works on one address only. This is the link to decision 3 |
| `AllowedFirstAuthFactors`, `ALLOW_USER_AUTH` | Cognito's "choice" sign-in, which passkeys need | `ALLOW_USER_AUTH` also lets the client sign people in through Cognito's API, not only through the pages. Today's template says the API never does that (`infra/aws/identity.yml:140`). The client has a secret that only the API holds, so the widening is small. It is the reviewer's call |
| `WebAuthnMfaSettings`, on each person | Lets that person's passkey count as the second step. Without it, AWS's table says a person with an authenticator app cannot sign in with a passkey | **Does Cognito's page turn it on by itself when a person makes a passkey? No AWS page says (unverified; trial T6, step 13).** If it does not, nobody in this design can. The person's own call needs an access token with a scope the client does not grant (`infra/aws/identity.yml:130`, `:165-166`). The administrator call needs AWS rights, and the API has none and should have none. The choice is then a staff step for each person who wants a passkey, or one narrow AWS right for the API with its own review. That choice goes to Michael (decision 38). The same switch, turned off by staff, is the proposed way to stop a passkey (section 4.4) |
| `OIDC_MFA_AMR_VALUES=mfa,swk,hwk` | The API then accepts a passkey sign-in. No code changes while the pool's own accounts are the only ones: the check passes when any listed value is present (`apps/api/src/auth/oidc.ts:76-90`) | **The token does not say whether the device checked the person.** So accepting `swk` and `hwk` trusts the two pool settings above and the switch on the person. Both pool settings are added to `infra/aws/verify-identity.sh`, which reads the pool already, and the trust is written as a residual (section 10.4, residual 16). **The wider list is for the pool's own accounts only** (see below). Do not accept by level (`acr`) instead: the level a passkey reaches is the same level as "password and a code by SMS or e-mail" |

**The wider list is for local sign-ins only.** `OIDC_MFA_AMR_VALUES` is one list for every sign-in. The two pool settings govern only Cognito's own passkeys. For a person who signs in through an outside provider, Cognito copies that provider's own method values into the token and does not check them: it "passes through the ACR and AMR values of the OIDC IdP" and "doesn't validate which challenges the IdP actually performed" (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-oidc-idp.html). Google's own values include `swk` and `hwk`. So on the day any provider is added (single sign-on for a Custom customer, or decision 36), a provider that reports `swk` or `hwk` for a one-step sign-in would pass the API's second-step check. It cannot happen today: the client allows the pool's own accounts only (`infra/aws/identity.yml:127`). `infra/aws/verify-identity.sh` should check that too, so that "today" stays a checked fact while the wider list is set. The rule: **`swk` and `hwk` may be accepted for local sign-ins only. Before any provider is added, the API must read which provider signed the person in (the rules of `docs/sso-design.md` section 4) and keep `mfa` alone for everyone else.** A note for the owner of `docs/sso-design.md`: its `claims` rule in section 5 uses this same list, so it inherits the wider values unless that is done. **Third round:** Google is added in phase 4, before any passkey. So the API reads the provider from phase 4 on (section 4.7), and this rule is in place before `swk` and `hwk` ever join the list. The order now helps: the provider rule first, passkeys after. From phase 4 the check in `infra/aws/verify-identity.sh` is "the pool's own accounts and Google, and nothing else".

**What is not proven. Trial T6 settles each one on the test pool.**

1. **What the token says.** AWS's table reports a passkey as `swk` (phone or laptop) or `hwk` (security key). It says `mfa` is added when a person completes two or more different steps (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-step-up-authentication.html). Whether a passkey under the setting above also gets `mfa` is not written anywhere. The API accepts only `mfa` today (`infra/aws/README.md:402`). So without the API setting above, every passkey sign-in would probably be refused.
2. **The switch on each person's account.** Does Cognito's page turn it on when a person makes a passkey? If not, who does (the settings table above)? And with the switch on, does the authenticator app still work for that person? AWS's MFA page also says that in a pool with a required second step "users can't enable or disable any MFA methods", which may or may not cover this switch.
3. **A person with a passkey and no authenticator app.** "Everyone keeps the authenticator app, and the passkey is an extra" is the aim. **Nothing in this design makes it so.** By AWS's pages the opposite happens by default. A new person is asked to make a passkey at sign-up, and is asked for an authenticator only from the second sign-in. The forced second pass of section 4.1 might then be answered with the passkey. If such a person never sets up the app, what happens when someone later signs in with the password alone? If Cognito then says "set up an authenticator" and lets them in, the chain is: steal the mailbox, reset the password by e-mail (self-service from phase 2), set up a new authenticator, and you are in. For that person the second step would really be the mailbox. **This is the finding that could delay passkeys.** So step 5 of trial T6 has a pass mark. It passes if either (i) Cognito makes a new person set up the authenticator app before a passkey can be their only way in, or (ii) a password-only sign-in by a passkey-only person cannot end in a new authenticator. If it fails, the honest choices are: passkeys stay off while self-registration and password reset by e-mail are both on; or password reset stays with staff; or Michael accepts the risk in writing as a residual against control B1. Offering the passkey only to a person who already has the app would be the tidy fix, and Cognito's own sign-up prompt may not allow it. Each of those goes back to Michael (decision 38).
4. **Taking a passkey away.** Section 4.4 has the facts: as far as AWS's pages show, nobody can delete one. T6 must find a working way (steps 9 and 14): a removal page the person can reach with the client's real scopes, or the staff switch. If there is none, passkeys are not switched on, or Michael accepts residual 19 in writing.
5. **Whether the production pool reports sign-in methods at all.** AWS announced the fields the API reads in their present form on 17 November 2026, and that post says they "are available in all AWS Regions where Amazon Cognito is offered" (https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-cognito-acr-amr-token/). The developer guide carries no date and says the feature "is rolling out gradually" and "might not yet be available to your user pool" (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-step-up-authentication.html). The two AWS pages disagree. So the Sydney production pool must be checked by itself (T6, last step).
6. **A forced fresh sign-in with a passkey.** The API sometimes sends a person back to sign in again and checks that the sign-in is new (`apps/api/src/routes/auth.ts:417-446`). Nothing says a passkey behaves differently. It is not tested.

**When it is switched on (decision 38). DECIDED by Michael, 2026-12-16: not in the first version.** The product opens with the authenticator app alone. After that, passkeys are switched on when three things are true. These conditions are accepted for now, not final. First, trial T6 has passed on the test pool, and "passed" has marks: a person with a passkey and no authenticator app cannot be reached through the mailbox (step 5); there is a working way to take a passkey away from an account (steps 9 and 14); and someone can turn on the switch on each person's account (step 13). Second, the same token check has passed on the production pool. Third, the sign-in address is final (decision 3). The second round's wording let passkeys in "from the first day" if all three were true before phase 4. Michael's answer replaces that: they come after the first version in any case. Nothing is lost by waiting, because every setting can be changed on the pool that exists.

**Does this force decision 3?** No. It forces an order: **the address first, then passkeys.** A passkey made on Amazon's address belongs to that exact Amazon name and cannot be carried to a TINNOX name. And once a TINNOX address is on the pool, AWS requires it as the passkey address (the settings table above). If the address changed after passkeys were on, nobody would be locked out if everyone still had the password and the authenticator app, which is not certain until trial T6 (item 3 above). But every person would have to make a new passkey.

### 4.7 Signing up with a Google, Apple or Microsoft account

Michael asked on 2026-12-16: "can we let them use their social account such as google, apple id etc to do the sign up?" The first answer to him recommended no social sign-in at launch. It is kept below, from "The answer in short" on, as the record of what he was told.

**DECIDED by Michael, 2026-12-16:** "launch the first version with Google support only". So Google sign-in is in the first version. Apple and Microsoft sign-in are not. This overrides the recommendation. It is decision 36.

**What follows from the decision, said plainly.**

1. **A person who signs in with Google is asked for no second step by us, and no proof of one reaches the app.** That is how Cognito and Google work (see "Why it clashes" below). So "the second step is required" is true only for people who sign in with e-mail and password. For the others, a Google account with only a password is enough to change every screen and, for an Owner or Admin, to send an emergency message.
2. **Michael was told this twice, and has not accepted it in his own words.** He was asked directly: "Do you accept that Google users will have no second step from us at launch?" He did not answer that question in words. He went on with Google at launch, and asked how to avoid two accounts on one address (section 4.9). So this note does not say that he accepted it. The gap is residual 20 (section 10.4). His acceptance, in his own words, is decision 40. It is needed before phase 4 goes live, because phase 4 ships Google sign-in.
3. **It is option B of the table below, with Google alone.** No Microsoft and no Apple.
4. **A second step for everyone can come back later.** That is option D: Google or Apple sign-in, followed by a passkey step that the app itself asks for (section 11, phase 6).

**What must be built or done for Google sign-in.** All of it is in phase 4 unless marked. None of it exists.

| # | What | Where it is today | What changes |
|---|---|---|---|
| 1 | **Google as a provider on the pool** | The client allows the pool's own accounts only: `SupportedIdentityProviders: [COGNITO]` (`infra/aws/identity.yml:127`) | A Google provider on the pool, added to that list. `email` and `email_verified` are mapped from Google, and nothing else. The client's read list gains `email`, which section 8.3 already planned. The client id and secret come from a Google Cloud project that TINNOX owns. The secret is kept like the other secrets: never in the repository, never given to the API. From that day any Google account can get a profile in the pool, with self-registration on or off (`docs/sso-design.md` section 9.1). A profile with no membership and no invitation reaches nothing |
| 2 | **The API learns which provider signed the person in** | It reads `sub`, `acr`, `amr` and `auth_time` from the token and nothing else (`apps/api/src/auth/oidc.ts:182-191`). `VerifiedIdentity` has no field for a provider (`apps/api/src/auth/oidc.ts:15-29`) | It also reads the token's `identities` and `cognito:username`, by the strict rules already written in `docs/sso-design.md` section 4, and returns "local" or the provider's name. Whether those two fields arrive with the client's read list is **unverified** (trial T19) |
| 3 | **The second-step check becomes a rule per provider** | `mfaSatisfied` takes one pair of lists for every sign-in, and passes when any listed `amr` value is in the token (`apps/api/src/auth/oidc.ts:76-90`). The callback calls it before any member is looked up. On a miss it writes `auth.login` with result `denied` and reason `mfa_evidence_missing`, and sends the browser to `mfa_required` (`apps/api/src/routes/auth.ts:283-298`). The one list is `OIDC_MFA_AMR_VALUES` (`apps/api/src/config.ts:160-161`). It is `mfa` in the test environment (`infra/aws/README.md:402`). Production refuses to start with no list (`apps/api/src/config.ts:720-722`). A Google sign-in is expected to carry `amr` `["fed"]` (**unverified**, trial T19), so today it is refused | Local sign-in: the list, as today. Google: let through with no proof of a second step, by a new, reviewed setting that names the excused providers, which is Google and nothing else. Any other provider: refused. **Do not add `fed` to `OIDC_MFA_AMR_VALUES`.** That one-line change would let Google in, and with it every outside provider added later, a customer's single sign-on included. Production must still refuse to start without the list for local sign-ins. The check stays where it is, before any lookup. The `auth.login` row should name the provider (its name, never the address): a new field of a closed detail type, and the reviewer's call |
| 4 | **The invitation rule widens** | "Local and verified" (section 8.2) | "Local and verified, or Google with `email_verified` true." Nothing wider: not Apple, not Microsoft, not a customer's own identity system. One caution from the second round stands. Google's own page names Google as the authority for an address in two cases only: a Gmail address, or a Google Workspace address (`hd` set) (risk 3 below). A Google account made on any other address also says `email_verified` true, because Google once sent a code there. Whether the rule is "`email_verified` true" as written, or only those two cases (which needs `hd` mapped and read), is settled in the phase 4 build spec with its reviewer, after trial T19 has read real tokens |
| 5 | **Sign-up with Google** (phase 5) | `sec.signup_org_create` does not exist yet (section 5.2) | The same rule for the address it stores as the organisation's contact: local and verified, or Google with `email_verified` true. A Google person meets no extra pass at the first sign-in (section 4.1), because no proof is asked of them |
| 6 | **One e-mail address, one way to sign in** | Nothing stops a second account: Cognito makes a separate person for a Google sign-in with the address of a password account (`docs/sso-design.md` section 9.1) | Section 4.9. Michael's decision 39. How it is built is decision 41 |
| 7 | **Trial T19 is required, not optional** | It was "only if decision 36 is not (A)" | It reads a real Google token through Cognito. It must pass before the phase 4 build spec is final (section 13.1) |
| 8 | **Google's check of our name** | Google shows an app's name and logo only after it has checked that the app's domain belongs to its owner, and it wants a public home page and a privacy policy on that domain (https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification) | The sign-in pages must be on a TINNOX address (decision 3; trial T17), because TINNOX cannot prove it owns Amazon's. The home page is stage 1 of the selling site. The privacy policy is one of that site's legal pages, which wait for the lawyer's text (section 3.1). Until Google's check has passed, its screen shows the sign-in domain and not our name. How long the check takes is **unverified** |
| 9 | **"Sign out everywhere" and the forced fresh sign-in** | After a member's sessions are ended, the API sends the browser back once with `prompt=login` and wants a newer `auth_time`. A provider that does not sign the person in again ends at `reauth_failed` (`apps/api/src/routes/auth.ts:8-12`, `:417-446`) | Google does not offer a forced fresh sign-in (risk 6 below). For a Google person one of two things happens, and nobody has tried which (**unverified**, trial T19). Either Cognito reports a newer sign-in without Google asking anything, and whoever sits at a browser that is signed in to Google is back in with one click. Or the person ends at `reauth_failed` and cannot get in until staff help. Residual 21. The fresh sign-in before Owner actions (SCR-24, section 10.3) leans on the same thing |
| 10 | **A staff command that moves a membership to another identity** | It does not exist. `docs/sso-design.md` section 6 sketches it as a new `provision-member` command | Needed for a lost Google account and for switching a person's way to sign in (section 4.9) |
| 11 | **The papers** | Control B1, the threat model, DEC-35 and DEC-44's wording, `docs/sso-design.md` section 5, the privacy statement | Amended by their owners (sections 10.2 and 10.3). The privacy statement says that a person who uses Google sign-in is sent to Google's page, and that their address comes into our pool from Google (section 11.3) |

**What does not change.** TINNOX staff and every person with a password account keep the password and the authenticator app. One address has one way to sign in, so nobody drifts from one to the other by clicking the wrong button. The API still handles no passwords and no codes (`apps/api/src/auth/oidc.ts:5-6`). Apple and Microsoft sign-in are not built.

**The answer in short, as first given.** Yes, it can be built. No, it does not fit "the second step is required for everyone" as the app stands. Michael decided that the second step is required, and asked whether social sign-in is possible. So one of the two has to give, or TINNOX has to build a second step of its own. With Google in the first version it is the rule that gives, for people who sign in with Google, until a second step of our own is built.

**What is feasible.**

- Cognito can put "Continue with Google" and "Continue with Apple" on its sign-in pages. Microsoft has no button of its own and is added as a general provider (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-social-idp.html; https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-oidc-idp.html). AWS's own page lists Microsoft Entra ID with the shared sign-in names `common`, `organizations` and `consumers` (the second page above), so the shared sign-in is documented. Whether Cognito's issuer check then passes for a personal account or an account from any company is **unverified**. It matters only if Microsoft sign-in is ever added.
- A person can sign up that way. The repo's own single sign-on trial showed that such a person gets a Cognito profile even while self-registration is off (`docs/sso-design.md` section 9.1).
- **Cost.** Google: no fee, and Google users count inside Cognito's 10,000 free users a month. Apple: the Apple Developer Program at US$99 a year, which for a company needs a D-U-N-S number and a real public website (https://developer.apple.com/programs/enroll/). Microsoft: its users are billed by Cognito as "federation" users, 50 free a month and then US$0.015 each (https://aws.amazon.com/cognito/pricing/).
- **Our name on Google's screen.** Google shows an app's name and logo only after it has checked that the app's domain belongs to the app's owner (https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification). With Amazon's sign-in address the domain is Amazon's, which TINNOX cannot prove it owns. So Google's screen would most likely show an Amazon name (**unverified**; not tried). It is one more reason for a TINNOX sign-in address.

**Why it clashes with the required second step.**

- For a person who signs in through another company, Cognito hands the whole sign-in to that company and asks for no second step of its own. AWS says so on its MFA page (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-mfa.html).
- For these three providers, no proof of a second step reaches the app either. Microsoft's token has no such field. Google sends it only when asked in a way Cognito does not offer. Apple's token page was not read. This is not a general rule: Cognito does pass on an outside provider's own method values and does not check them (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-oidc-idp.html). So a company's single sign-on provider could send `mfa`, or `swk`, and Cognito would hand it to the app. That matters for the single sign-on design and for the wider list of section 4.6.

| Provider | Does it require a second step? | Can our app see proof of it? |
|---|---|---|
| Google | Only if the person, or their employer, switched it on. Many Gmail accounts have a password only | No. Google will say how a person signed in only when the app asks in a special way, and Cognito has no way to ask (https://developers.google.com/identity/siwg/security-bundle; https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_CreateIdentityProvider.html) |
| Microsoft | Depends on the account and its employer | No. Microsoft's sign-in token has no such field (https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference) |
| Apple | Yes. Apple requires two-factor on every Apple account used with Sign in with Apple (https://support.apple.com/en-us/102660) | No. We would take Apple's word for it. Apple's own token page could not be read for this check (**unverified**) |

- When the other company sends no method, Cognito writes the method as `fed`. The API accepts only `mfa`. **So today every Google, Apple or Microsoft sign-in would be refused** (`apps/api/src/routes/auth.ts:283-298`). That is the code doing what Michael first decided. Phase 4 changes it for Google only (row 3 of the table above). Once the API also accepts `swk` and `hwk` for passkeys, this stays true only if those two values are accepted for local sign-ins alone (section 4.6).

**The risks, in plain words.**

1. **A take-over through an account with no second step.** An Owner signs in with a Google account that has only a password. Whoever steals that password can change every screen and send an "Evacuate" message. Our own second step is skipped, and we cannot even tell. This is exactly what "2FA required" is there to stop.
2. **One person, two identities.** Jane signs up with e-mail and password. Next week she clicks "Continue with Google" with the same address. Cognito makes a second, separate person (`docs/sso-design.md` section 9.1), and Cognito does not merge the two by itself. The app finds no organisation for her and offers to create one. She may pay twice, or call support. The fix is a staff tool that moves a membership to another identity, or automatic linking, which AWS and the single sign-on note both warn against. Section 4.9 is the rule that now stops this from happening: the second way to sign in is refused.
3. **Invitations.** An invitation is accepted only when the signed-in address equals the invited one (section 8.2). Google vouches for an address in two cases only: it ends in `@gmail.com`, or `email_verified` is true and the Google Workspace field `hd` is set (https://developers.google.com/identity/gsi/web/guides/verify-google-id-token). A Google account can be made on any other address, and Google does not vouch for that one. So only a Gmail address, or a Google Workspace address with `hd`, could be let in, and that needs `hd` mapped into the pool and read by the API. Apple lets a person hide their address behind a relay address, which never equals the invited one (https://developer.apple.com/help/account/configure-app-capabilities/configure-private-email-relay-service/). Microsoft says its e-mail field must not be used to decide access (Microsoft's page above). So only Google, and only in those two cases, could ever be let into the invitation rule.
4. **Our e-mails.** Mail to an Apple relay address arrives only from sender names and domains TINNOX registers with Apple. Apple's page says every such e-mail must pass SPF or DKIM, and that the registered domain and the envelope sender's domain "must match exactly" (Apple's relay page above). So relay mail would need SES's MAIL FROM and DKIM set up on a TINNOX domain that is registered with Apple; how SES is set today for this was not read (**unverified**). A person may also be able to switch the forwarding off; Apple's page does not say so (**unverified**). For an Owner either failure could mean that no warning reaches them before the holding screen: Apple's server may take the message and not pass it on, and our record would still say "sent".
5. **Recovery.** We cannot reset a Google or Apple account. If the person loses it, staff must move their membership to a new identity. The good side: no lost-authenticator calls for these people.
6. **Signing out.** Signing out of the app does not sign the person out of Google. The next person at that browser is signed back in with one click. And "sign out everywhere" depends on a forced fresh sign-in, which Google does not offer: "Google does not support Google Account reauth requests" (https://developers.google.com/identity/siwg/security-bundle).
7. **Privacy.** Each social sign-in sends the person to a US company's page and brings their name and address into our pool. The privacy statement must say so.

**The options, as they were put to Michael.** He chose B, with Google alone.

| | Option | Is "the second step is required" still true? | Work | Cost |
|---|---|---|---|---|
| A | **No social sign-in at launch.** E-mail, password and authenticator app. A new person scans a QR code, which is slower than a Google button. A passkey makes later sign-ins quick (section 4.6) | **Yes, and proven at every sign-in** | None for social | None |
| B | **Google and Microsoft buttons** | **No.** Neither proves a second step. The API would have to stop asking for proof from these people | Providers in the pool, a rule per provider in the sign-in callback, the invitation rule, a staff tool to move a membership, privacy wording | Google free. Microsoft billed past 50 users a month |
| C | **Google, Microsoft and Apple buttons** | **No** for Google and Microsoft. For Apple, **yes by Apple's own rule**, taken on Apple's word | As B, plus Apple's keys and its relay e-mail set-up | As B, plus US$99 a year and a D-U-N-S number |
| D | **Social sign-in, then a second step of our own.** After Google or Apple, the app itself asks for a passkey that the app keeps | **Yes, and the proof is ours** | Large, and its own phase: a table of passkeys, pages to make and use one, a "half signed-in" state, a staff recovery path, new entries in the threat model. It reverses a stated rule of the code, that the API handles no passwords and no codes (`apps/api/src/auth/oidc.ts:5-6`) | Build time only |

Apple alone is a smaller form of C: the one provider where the second step is real without our own, if TINNOX is content to trust Apple's policy.

**What would change for B, C or D** (for the engineers; as first written, for all three providers. The table near the top of this section is the list for Google alone). In `infra/aws/identity.yml`: a provider for each company, added to the client's list (`:127`), with the address mapped and, for Google, `email_verified` and `hd` (AWS treats a Google address as unverified unless `email_verified` is mapped, https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-social-idp-google.html), and nothing else; their secrets kept like the other secrets. In the API: read which company signed the person in, by the strict rules already written in `docs/sso-design.md` section 4; make the second-step check a rule per provider, with production still refusing to start without one (`apps/api/src/config.ts:720-722`); keep `swk` and `hwk` for local sign-ins only (section 4.6); widen "local and verified" in `sec.invite_accept` to "local, or a Gmail or Google Workspace address that Google vouches for" at most; say what `sec.signup_org_create` requires of an outside account before it stores a contact address, because an Apple relay address or a Microsoft address must not become the address the holding-screen warnings go to; a staff tool to move a membership. In the papers: DEC-35 and DEC-44's wording, control B1, the threat model, and for B or C a residual that says "the second step is the provider's, and we cannot see it".

**What others do.** Yodeck offers Google and Microsoft and asks for no second step at sign-up. None of the vendors read has a "second step required for everyone" rule like ours. So social sign-in is a comfort the market leader offers, and the required second step is where TINNOX is stricter on purpose.

**The recommendation as it was put to Michael.** Point 1 was not taken.

1. **Option A at launch.** Keep "2FA required" true in every sign-in. Be honest about what that costs. At launch a new person types an e-mail address and a password and scans a QR code. That is slower than a Google button. A passkey makes later sign-ins quick. It removes the QR code only if trial T6 shows that is safe (decision 38, option (d)), and passkeys may not be on at all on the day the product opens. So Michael is weighing a slower first sign-up against a second step that is proven at every sign-in. **Not taken: Michael chose Google sign-in in the first version.**
2. **If customers ask for a Google button, build option D** as its own phase. Then the second step stays required and proven. **Still the later way to give every person a second step again (phase 6).**
3. **Do not slide into B or C.** If Michael wants a Google button at launch for speed, it must be written down as: "People who sign in with Google are protected by Google's own settings. We cannot see or require their second step." That would change today's decision 2. **This is what has happened. The writing down is this section and residual 20. Decision 2 now covers people who sign in with e-mail and password. What is still missing is Michael's acceptance in his own words (decision 40).**
4. **Settle the sign-in address first** (decision 3). Google's name check, Apple's set-up and passkeys are all tied to it. **Accepted for now: a TINNOX address from the start. It must be final before Google sign-in is set up.**

### 4.8 The sign-in pages' address: what a TINNOX one costs

Michael asked on 2026-12-16: "if we make it tinnox one now, does it introduce extra cost? how much?" This section is the answer. **Decision 3 is accepted for now by Michael, 2026-12-16: a TINNOX address from the start.** His words, on this and the other open recommendations: "I accept other decisions for now". It is not final.

**Money each month: nothing extra.**

- AWS's page says plainly that the two cost the same: "There isn't a cost difference" between Amazon's address and a custom one (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-assign-domain-prefix.html). A TINNOX address makes AWS put its CloudFront service in front of the sign-in pages. That front "is managed by AWS" and cannot be changed by us (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-add-custom-domain.html). No AWS page states a charge for it or says there is none. "No charge" follows from the sentence above.
- The certificate is free (https://aws.amazon.com/certificate-manager/pricing/).
- The domain's DNS stays where it is, so there is no new DNS charge.

The whole monthly bill for the sign-in service, either way. Prices are AWS list prices read on 16 December 2026, before GST. Australian dollars use the repo's planning rate of 1.50 (`docs/deployment-plan-2026-11-24.md:6`).

| People who sign in during the month | Cognito | Rate limiter (WAF) | E-mail (SES) | **Total, Amazon's address** | **Total, a TINNOX address** |
|---|---|---|---|---|---|
| 50 | US$0 | US$6.00 | US$0.01 | **US$6.01 (A$9.02)** | **US$6.01 (A$9.02)** |
| 500 | US$0 | US$6.03 | US$0.10 | **US$6.13 (A$9.20)** | **US$6.13 (A$9.20)** |
| 5,000 | US$0 | US$6.30 | US$1.00 | **US$7.30 (A$10.95)** | **US$7.30 (A$10.95)** |

- Cognito's first 10,000 people a month are free on the pool's plan, and that does not end after a year (https://aws.amazon.com/cognito/pricing/). The allowance is shared by every pool in TINNOX's AWS organisation, the test pool included.
- The rate limiter and the e-mail are in the design already (section 4.2). They cost the same with either address (https://aws.amazon.com/waf/pricing/; https://aws.amazon.com/ses/pricing/). From 1 February 2027 AWS prices the rate limiter differently, which adds about US$1.30 a month to each total.
- Two guesses are in the table: about 100 checked requests and about 2 e-mails for each person each month. They are **unverified**. Even ten times wrong, the largest total stays around US$20 a month: US$19.00 at today's prices and US$20.30 from 1 February 2027, for 5,000 people.
- Passkeys and Google or Apple sign-in need no higher plan (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-sign-in-feature-plans.html).

**Work, once: about a day.**

| Step | Who | Time |
|---|---|---|
| 1. Ask AWS for a free certificate for `auth.tinnox-one.com.au`. It must be made in AWS's US East region, because CloudFront reads it there | Engineer | 10 minutes |
| 2. Add the record that proves the name is ours at the domain's DNS provider. It stays there for ever, so the certificate renews by itself | Michael, or whoever holds the DNS log-in | 10 minutes, then up to about 30 minutes of waiting |
| 3. Add the address to `infra/aws/identity.yml` beside Amazon's, and update the pool. Both addresses can live on one pool | Engineer | 2 to 3 hours with review |
| 4. Add one DNS record that points `auth` at the name AWS gives back | Michael | 5 minutes, then up to an hour of waiting |
| 5. Check sign-in, sign-out and the forced fresh sign-in. Restart the API, because it reads the sign-in addresses once at start (`apps/api/src/auth/oidc.ts:117-121`) | Engineer | 1 to 2 hours |
| 6. Update the papers that name the address | Engineer | 1 hour |
| 7. Later, on the production pool: take Amazon's address off, if trial T17 showed that nothing breaks without it (see the recommendation below) | Engineer | 30 minutes |

In all: half a day to one day of engineering, about 30 minutes for Michael, and it can be finished in one day. At an assumed A$100 to A$150 an hour that is roughly A$400 to A$1,200, once. The hourly rate is a guess: put the real one in. The team did the same kind of work on 6 December for the player's release files (`infra/aws/README.md:192-202`).

**What can go wrong.**

- **The certificate check stalls.** The usual cause is the DNS provider adding the domain to the record's name a second time. AWS gives up after 72 hours, and then a new request is needed (https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html).
- **The name above must have an address record.** Cognito refuses a sign-in name whose parent has none. `tinnox-one.com.au` has one today (looked up on 16 December 2026). `test.tinnox-one.com.au` has none, so the test pool would use `auth-test.tinnox-one.com.au`. If a later website move removes the record from the bare domain, the sign-in address may be at risk: whether Cognito checks again later is **unverified**. The selling site now being built answers on the bare name, so the record stays as long as that site does (section 3.1).
- **The region rule.** TINNOX's AWS organisation blocks most work outside Australia. On 6 December it allowed a certificate in US East for the release files (`infra/aws/README.md:743-745`). Whether it also allows Cognito to create its CloudFront front has not been tried (**unverified**, trial T17).
- **Cookies.** The selling site must set no cookie for the whole domain (section 3.2, item 5). This becomes one more reason for that rule.

**The Australia rule (DEC-13). Two things to write down if the answer is "TINNOX address".**

1. **The certificate sits in a US region.** It holds no customer data: it is a public file with a name and a public key. It needs a named exception in DEC-13's records, the same one the release files already rely on.
2. **Sign-in traffic passes through AWS's edge network.** Today the sign-in pages appear to answer straight from Sydney (seen in the page's headers on 16 December 2026). With a TINNOX address, a person in Australia normally reaches an Australian edge; AWS does not promise it, and no AWS page says which edges this front uses. The pool, the people and the tokens stay in Sydney. But a person who signs in from overseas has their protected connection opened at an edge overseas before it travels on to Sydney. TINNOX cannot limit that, because AWS runs the front. Where those edges are, and whether an edge keeps anything, is **unverified**. Whether "data passing through, not stored" meets DEC-13 is a reading for TINNOX to confirm in writing, as was done for web pages on screens (DEC-49). It is part of decision 3.

**What changing later costs.** AWS still charges nothing. The cost is people.

| Thing | What happens if the address changes after launch |
|---|---|
| **Passkeys** | Every person makes every passkey again (section 4.6). Nobody is locked out if everyone still has the authenticator app, which is not certain until trial T6 |
| **Customers' single sign-on** | Each customer's IT team must add our new reply address to their own system (`docs/sso-design.md` section 1) |
| **Google sign-in** (in the first version, from phase 4), and Apple if ever added | Both hold our sign-in address in their settings. Both accept two at once, so it can be prepared, but it is set-up done twice. Google's check of our name is tied to the domain too |
| **Saved passwords** | A password that a browser saved under Amazon's address is not filled in on the new address. People must find it or reset it |
| **The app and the API** | Nothing changes. The app's own return addresses are on `app.`, every person keeps the same identity, and the API needs only a restart (`infra/aws/identity.yml:132-137`) |
| **The switch itself** | All at once for everyone, with a notice to customers and about a day of planned work |

**Trust.** Any AWS customer can make a look-alike name under Amazon's shared address and copy TINNOX's logo and colours. That page would carry a real Amazon certificate, and no customer could tell it from ours. With a TINNOX address the rule for customers is simple and the same as for the app: only type your password on a page whose address ends in `tinnox-one.com.au`.

**Recommendation for decision 3 (changed on 16 December; accepted for now by Michael the same day, and not final).** **A TINNOX address, `auth.tinnox-one.com.au`, from the day the production pool gets its address.** **On the production pool, the TINNOX address alone:** take Amazon's address off once trial T17 has shown on the test pool that nothing breaks without it. An earlier wording kept Amazon's address "for staff and for testing". That reason does not hold. Staff sign in through the same app, and the app sends everyone to the TINNOX address once it exists, because AWS serves the address list the API reads only there. A second genuine sign-in page would weaken the simple rule for customers above. And passkeys work on the TINNOX address only (section 4.6). Whether Amazon's address can be removed without harm is **unverified** (T17). If it must stay, the rule for customers is worded for that. The first round recommended Amazon's address to start, because of the US certificate and the CloudFront front. The cost check found US$0 a month and about a day of work, and found that the project already holds such a certificate. Michael has asked for passkeys and has asked about Google and Apple sign-in. Both are tied to the address. So "later" would almost surely mean "after something depends on the old address". Since then Michael has decided that Google sign-in is in the first version. That gives the address a date: it must be final, and live, before Google sign-in is set up in phase 4. Try the steps on the test pool first (trial T17), which is now a required trial.

**Do passkeys force the answer?** They do not force "a TINNOX address". They force "decide before passkeys are switched on" (section 4.6). The honest summary: Amazon's address for ever is a real choice, and it costs nothing. Amazon's address now and a TINNOX address later is the one choice to avoid. With Google sign-in in the first version, Amazon's address for ever has a new cost: Google's screen could not show the TINNOX name (section 4.7).

### 4.9 One e-mail address, one way to sign in

Michael asked on 2026-12-16: "can we detect and merge to avoid situations like one email address with two accounts?" The answer given to him: detect and block, do not merge. The rule was put to him as "one e-mail address, one way to sign in". **DECIDED by Michael, 2026-12-16:** asked to do three things, one of which was to record this rule, he answered "Yes, do all three". It is decision 39. **How the block is built is not decided.** That is decision 41.

**The rule.**

- The first way a person uses for an address, e-mail and password or Google, is the way for that address.
- Trying the other way is refused, with one message: "This address already has an account. Sign in the way you first did."
- TINNOX staff can switch a person's way on request.
- Nothing is merged, and nothing is linked.

**Why the problem is real.** Cognito knows a password account by its e-mail address. It knows a Google sign-in by Google's own id for the person, and makes a separate profile for it, with a new identity, even when the address is the same (`docs/sso-design.md` section 9.1). The app finds a member by that identity and never by address (DEC-44). So without a rule, Jane signs up with a password, clicks "Continue with Google" the next week, and arrives as a stranger: "You have no organisation yet". She may create a second organisation and pay twice (section 4.7, risk 2).

**Why block, and not merge.**

| Reason | In full |
|---|---|
| A merged account could be entered through Google alone | Cognito asks a person who comes through Google for no second step (section 4.7). So a Google identity linked to a password account would be a way in that skips that person's authenticator app. Expected from AWS's pages. **Not tested** (trial T19, step 6) |
| AWS links a Google identity only before its first sign-in | The link is an administrator's call, `AdminLinkProviderForUser`. A Google identity that has already signed in must have its profile deleted first. Doing it at the right moment needs a function inside the sign-in service (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-identity-federation-consolidate-users.html; https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminLinkProviderForUser.html) |
| The repo has already turned linking down | `docs/sso-design.md` section 6: no linking, automatically or by hand, with no exception |
| Matching by e-mail is a way to take over an account | A merge decides who a person is by an address that someone else sent. Blocking only ever says no |

**What the rule costs.**

- A person cannot change their way to sign in by themselves. A customer who signed up with a password and later wants the Google button must ask TINNOX.
- **Switching is a staff job, and its command does not exist.** The other way to sign in is a new identity at Cognito. So staff move the membership to it (section 4.7, row 10) and remove the old account. PROPOSED: staff make the same checks as for an authenticator reset (section 4.4). A switch from password to Google takes away that person's second step, so staff say so to the person, and another Owner or Admin agrees where there is one.
- **The refusal tells whoever tries that the address has an account.** Decision 1 already accepts this for the sign-up page (residual 1). It never says which organisation.
- A person who loses their Google account needs staff (section 4.4).
- Addresses are compared without regard to capital letters. What Google sends for a Gmail address written with dots or a plus sign is **unverified** (trials T20 and T21).
- A customer's own single sign-on, when it comes, is outside this rule. `docs/sso-design.md` has its own rules for it.

**Two ways to build the block. Not decided (decision 41).**

| | (a) A function inside the sign-in service | (b) A keyed fingerprint in the app's database |
|---|---|---|
| What it is | A small "pre sign-up" function that Cognito calls just before it makes a new account. It looks for an existing account with the same e-mail address and the other way to sign in. If there is one, it refuses the new account | When a person joins (creates an organisation, or accepts an invitation), the API works out a keyed fingerprint of the e-mail address in the sign-in token. A fingerprint is a code made from the address and a secret key. The address cannot be read back from it. A `sec.*` function stores it with the membership and refuses a second person who brings the same one |
| What the vendor or the repo says | AWS: Cognito calls this function at a self-service sign-up, at a person's first sign-in through an outside provider, and when an administrator creates a user, and the function can deny the new user (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-lambda-pre-sign-up.html). For the outside provider the trigger source is `PreSignUp_ExternalProvider`, and an error from the function is shown as text above the sign-in prompt on Cognito's pages (https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-working-with-lambda-triggers.html). **No official example of this exact check was found.** The nearest is a note on the first page that points to `ListUsers` to find an existing user with the same address | The repo's rule today: the CMS keeps a member's address nowhere, and nothing made from it. An address is held only on a pending invitation (DEC-35, `docs/decisions-2026-11.md:50`; roles record D3 a). Memberships are never found by e-mail (DEC-44, `docs/decisions-2026-11.md:59`) |
| Where the second account is stopped | Before it exists. The pool never holds two accounts for one address | When it tries to join. A second profile can still be made at Cognito. It reaches nothing: it cannot create an organisation or accept an invitation |
| Who it covers | Every account in the pool, with or without a membership | People who join after it is built. Members who joined before have no fingerprint, because the CMS never held their address. They would get one at their next sign-in, or from a staff run |
| What is new | The project's first function inside the sign-in service. `docs/sso-design.md` section 6 says "the project runs no Lambda". It needs a role that may list the pool's users, a place in `infra/aws/identity.yml`, logs, tests and an owner. Nothing changes in the database or the API | One stored value for each membership, with a rule that it is unique. A secret key. One more input to `sec.signup_org_create` and `sec.invite_accept`, and one more cross-organisation read inside them, which `AGENTS.md` section 1 calls High until justified. No new piece in AWS |
| Which rule it changes | "No Lambda" in `docs/sso-design.md`. Nothing in the CMS's rules about data | **DEC-35 and the roles record D3 a.** The CMS would keep something made from a member's e-mail address. Without the key it cannot be read. It is still a lasting mark of the address, and whoever holds the key can test a guessed address against it. DEC-44's wording needs care too: the fingerprint refuses a second person, and it must never be used to find a member |
| How it fails | Closed, and for everyone. Cognito waits 5 seconds for the function (the second AWS page above). If the function is broken or slow, nobody new can sign up, no new person can come in through Google, and staff cannot create an account, because one function runs for all three | Joining fails, and nothing else. A hijacked API can pass any fingerprint, as it can pass any address today (section 5.3) |
| Gaps | Two sign-ups for one address at the same moment may both pass: whether Cognito's list of users is up to date at once is **unverified**. An unconfirmed password sign-up would block the real owner's Google sign-in until the clean-up job removes it (section 4.5; trial T2) | One person can hold a password account and a Google profile at Cognito at the same time. Only one of them can ever join |
| Where the person reads the refusal | On Cognito's page, for a password sign-up. For a refused first Google sign-in, where the person lands and what they read is **unverified** | On the app's own page, in the app's own words, after they have signed in |
| Staff switching a person's way | Staff delete the old account, the person signs in the new way, and staff move the membership | Staff move the membership, and the fingerprint stays with it |
| Trial | T20 | T21 |

**Either way** the refusal reveals that an address has an account, which decision 1 already accepts for the sign-up page. With (b) only a person who has just proved they hold the address is told. **Either way** the staff command that moves a membership is needed.

**No recommendation yet.** Settle after the two trials (decision 41).

---

## 5. Creating the organisation and its first Owner, inside the three-role rules

This is the part that most changes the repo's rules. Today no API path creates an organisation or a member. Staff do it offline as the database's owner role (`scripts/lib/provision.ts:492-560`).

### 5.1 The rules that bind

- The app's database user (`tinnox_app`) cannot insert an organisation, a site or a member (`packages/db/test/catalogue/grants.json`; `db/migrations/0013_roles_and_members.sql:20-23`).
- In the API, an organisation's id may only come from a database lookup (`AGENTS.md` section 2). The API has no way to make one up: `newOrgId` is for offline tools only (`packages/db/src/migrate.ts:36-43`).
- Every change writes its audit record in the same database transaction (`AGENTS.md` section 3).

### 5.2 The design: one narrow function, called inside the sign-in

**A new function, `sec.signup_org_create`.** It is owned by `tinnox_definer`, like every `sec.*` function.

- It takes: the person's verified identity from the sign-in (the "subject"), the organisation name, the time zone, the terms version, and the verified e-mail address if decision 30 allows a stored contact. For a person who signed in with Google, that is the address Google sent with `email_verified` true (section 4.7). If decision 41 is (b), it also takes the fingerprint of the address (section 4.9).
- In one step it:
  1. refuses if this identity already has a membership anywhere, a removed one included;
  2. refuses if more organisations were created by sign-up in the last 24 hours than a number kept in the database;
  3. inserts the organisation (the database makes the id), a first site with the time zone (a screen must belong to a site, and no route creates sites), and the membership with the role Owner;
  4. **writes the audit rows itself**, in the same statement, as provisioning's expiry does today (`packages/db/src/change.ts:119`; `tinnox_definer` already may insert audit rows, `packages/db/test/catalogue/grants.json:293-296`).
- It returns only: an outcome (`created`, `has_membership` or `try_later`), the new organisation's id and the new membership's id.

**Why the function writes its own audit rows.** No organisation or membership can then exist without its row, whatever the API does. That matters for the residual in section 5.3. Using this from the API's pre-organisation change is new: the build must confirm the audit guard accepts it.

**Where it is called.** In the sign-in callback that already exists (`apps/api/src/routes/auth.ts:214-460`), inside the transaction it already opens:

1. The callback checks the sign-in as today, including proof of the second step. From phase 4 that check is a rule per provider, and a Google sign-in passes it with no proof (section 4.7).
2. It asks the database for a session. The database answers `no_membership`.
3. **New:** if this sign-in was started from the sign-up form, the callback calls `sec.signup_org_create`. On `created`, it asks for the session again, and this time it succeeds.
4. The transaction commits. All of it or none of it.

**How "started from the sign-up form" is known.** The form's page code calls a new public route, `POST /api/join/start`. The route stores the form's values next to the one-time sign-in state the server already keeps (`db/migrations/0001_schema.sql:410-419`), and answers with the address of the sign-in service's sign-up page. The stored state gains two fields: what the sign-in is for (`normal`, `signup` or `invite`) and a small data field. A sign-up or invitation state lasts 60 minutes, not the usual 10 (`apps/api/src/routes/auth.ts:66`), because making an account takes longer than signing in. The database function that stores the state caps it at 15 minutes today (`db/migrations/0002_security_functions.sql:40`), so a new version is added beside the old one and the old one is dropped a release later.

**"You have no organisation yet" becomes a starting point.** Today a sign-in with no membership ends at an error (`apps/api/src/routes/auth.ts:413-416`). New: that page shows the same short form and the line about invitations. Submitting the form goes through `POST /api/join/start` and the sign-in service again. The person is already signed in there, so it is quick (trial T5). This one path covers every way of arriving without an organisation.

**A removed member.** The page stays general. It cannot tell a new person from a removed one, and that is by design (residual SCR-29). The function can. It answers `has_membership`, and the person sees a message about their own sign-in only: "This sign-in was used with an organisation before. Contact support." Nothing about the other organisation is shown. What support then does is decision 25.

### 5.3 Why this way, what was rejected, and the honest limit

**Rejected: ask for the organisation's name after the sign-in, with a short "onboarding session".** That is a new kind of session for a person who belongs to nothing: one more table, one more cookie, its own cross-site protections, and three more `sec.*` functions. Here the sign-in round trip itself is the proof, and the rule "a session always belongs to a member" stays true. It also runs in a file already allowed to work before the organisation is known (`eslint.config.js:1839-1851`).

**Rejected: give `tinnox_app` the right to insert organisations and members.** `tinnox_app` may set any organisation as its current one (`AGENTS.md` section 2). With an insert right on `membership`, a broken or hijacked API could add an Owner to any existing customer.

**Rejected: create the organisation when Stripe says the customer paid.** The webhook knows a payer, not a verified person. It would have to match by e-mail, and memberships are never found by e-mail (DEC-44).

**What a hijacked API could newly do. This is decision 26, not a footnote.**

- Through `sec.signup_org_create`: create new, empty organisations, up to the daily ceiling. It cannot touch an existing customer this way.
- Through `sec.invite_accept` (section 8): **plant a member in any existing organisation.** `tinnox_app` may already insert an invitation in any organisation (`db/migrations/0013_roles_and_members.sql:287`), and the function takes the token, the identity and the e-mail address from the API. With Google sign-in the API also says which provider signed the person in. The database cannot check that the sign-in service really verified any of them. Today that is impossible on purpose: control S9 says "Memberships come only from TINNOX's `provision-member`" (`docs/security/control-matrix.md:80`).
- What bounds it: the function never gives more than the Editor role (section 8.3). The function writes its own `membership.create` row, so the new member cannot be hidden from the organisation's audit log or its Users page. A hijacked API can already read and change that organisation's content today. What is new is a lasting identity that survives the fix of the API. That is the price of invitations without TINNOX.

### 5.4 Grants (what each database user may newly do)

| Database user | New rights | Why |
|---|---|---|
| `tinnox_app` (the running API) | **None** on `organization`, `site` or `membership`. `EXECUTE` on the new functions | The API still cannot create an organisation or a member with its own statements |
| `tinnox_definer` (owner of the `sec.*` functions) | `INSERT` on `organization`, `site` and `membership`; read of the token-hash column of `member_invite` | Used only inside `sec.signup_org_create`, `sec.invite_accept` and `sec.invite_expire_overdue`. Each is a line in `packages/db/test/catalogue/grants.json` with its reason |
| `tinnox_migrator` | No change | Staff tools still work |

### 5.5 Where the organisation id comes from (`AGENTS.md` section 2)

- The database generates it when the row is inserted, and the function returns it. In `AGENTS.md`'s words this is "another row the database named". The wrapper in `packages/db/src/sec.ts` marks it as an organisation id, as the wrappers for sign-in and pairing do today.
- The caller chooses nothing that picks an existing organisation. The name is only a label. So the flagged form "a lookup that returns an `OrgId` for a value the caller chose" (RES-05) does not apply. The review must confirm this.
- `AGENTS.md` section 2's list of sources needs one more phrase: "or of an organisation a `sec.*` function has just created for the verified identity".

### 5.6 Audit rows and the actor (`AGENTS.md` section 3)

"Actor" means who did it, as written in the audit record. The allowed kinds are fixed: `operator`, `player`, `system`, `anonymous` (`packages/contracts/src/audit.ts:839`). No new kind is needed.

| Write | Audit action | Actor | Detail (closed type) |
|---|---|---|---|
| Organisation created | `org.create` (new; the existing name style is `org.feature_set`) | `operator`: the new Owner's own membership id | `{ via: 'signup', termsVersion }`. No name, no e-mail |
| First site created | `site.create` (new), or covered by `org.create` if the reviewer accepts one row for two writes (RES-04) | the same | none |
| First Owner created | `membership.create` (exists, typed for staff tools only today, `packages/contracts/src/audit.ts:591-600`; it gains a second closed form) | the same | `{ reason: 'signup', role: 'owner' }` |
| The session | `auth.login` (exists) | as today | as today |
| Sign-up refused (already has a membership, or the ceiling) | `auth.login`, result `denied`, a new reason | `anonymous`, with no organisation, as today's refusals | reason only |

- Four writes, four rows. The first draft counted three and missed the site.
- **Why the actor is the new Owner.** They did it themselves, signed in with two steps, or with Google (section 4.7). Whether "the actor is the member created in this same transaction" is acceptable is the reviewer's call. The other choice is `anonymous`, which says less.
- The terms version and the time of acceptance are also kept on the organisation row, set once by the function. The audit log is kept for 24 months, which is shorter than a contract can last.

---

## 6. The entitlement model

"Entitlement" means: what this organisation is allowed to have and do right now.

### 6.1 Tables

**`licence_grant`**: one row for each thing that gives an organisation screens. An ordinary tenant table: an `org_id` column, forced row-level security, the standard tenant rule.

| Column | Meaning |
|---|---|
| `id`, `org_id` | |
| `source` | `stripe`, `staff` or `code` |
| `reason` | For staff and code grants: `hardware_included`, `contract`, `pilot`, `demo`. The trial adds `trial` later |
| `plan` | `essential`, `professional`, `custom` |
| `screens` | How many screen licences this grant gives |
| `starts_at`, `ends_at` | When it counts. A Stripe grant is never ended by a date passing: it ends when Stripe says so. When Stripe ends it, the sync writes Stripe's own end time into `ends_at`. So "locked since" is a stored fact and not a guess, and the date of the holding screen can be worked out from it |
| `status` | `in_force`, `payment_due` (Stripe is retrying a failed payment), `ended` |
| `reference` | For staff grants: the request reference. For code grants: the code's id |
| `created_at`, `updated_at` | |

At most one Stripe grant that is not ended per organisation (a unique index).

**A notice record** (new in the second round; the fourth new table): one small tenant table. One row says: this kind of service notice, about this date, was sent to the organisation's contact address at this time. It holds no address and no message text.

- **It is keyed by organisation, kind of notice and the date the notice is about.** For a lapse notice that date is the day the present lock began. An organisation can lapse twice: it pays and stops again, or a staff grant unlocks it and then ends. Each lapse has its own notices. So an old notice can never stand in for a new one, and the rule "no notice is sent twice" can never block the first notice of a new lapse.
- **A row is written only after the mail server has accepted the message.** The job works as the alert job does today (`apps/api/src/alerts.ts:9`, `:302`): it decides in one transaction, sends after that commits, and then records what was accepted in a second transaction. If the second step fails, the same notice goes out again on the next run. A warning sent twice is the safe mistake. A record that says "sent" for mail that never left is not.
- **Each row has an audit row in the same transaction** (`entitlement.notice_sent`; section 6.5, Audit).
- The date of the holding screen depends on it ("no notice, no hold", section 6.5). The reminders before an included period ends and the deletion notice use it too. If decision 6 is (d), a parked screen's notice is a row that also names the screen (section 6.5).

**`billing_account`**: the link to Stripe, and the few things the Billing page must show that a grant cannot say. A tenant table, one row per organisation that has a Stripe customer.

| Column | Meaning |
|---|---|
| `org_id` | Primary key |
| `stripe_customer_id` | Unique. **Set once and never changed** |
| `stripe_subscription_id`, `billing_interval`, `renews_at`, `ending_at` | Copied from Stripe. `ending_at` is set when the customer has cancelled and the paid period is running out |
| `pending_screens`, `pending_interval`, `pending_from` | A reduction, or a change between monthly and yearly, that is waiting for the renewal |
| `terms_version`, `terms_accepted_at` | The terms the payer accepted on our Billing page before the first Checkout |
| `risk_flag` | Set when Stripe reports a dispute, a refund or a fraud warning. Cleared by staff |
| `version` | A counter that goes up with every change. The sync uses it (section 7.5) |

No e-mail address, no card details, no invoice. The plan, the quantity and the status are **not** repeated here. They live on the Stripe grant, so two copies cannot disagree.

**`licence_code`** (phase 5): one row per printed code. It belongs to no organisation until it is used, so it is not a tenant table. Like the player release table, it has no policy and `tinnox_app` has no rights on it (`packages/db/test/catalogue/grants.json:359-362` is the precedent). Columns: a hash of the code, plan, screens, months, reason, how many times it may be used and has been used, an expiry date. Staff create codes with the offline tool. A code is used through one function, `sec.licence_code_redeem`, which checks the code and writes a `code` grant in the caller's organisation with its own audit row. The size of the grant comes from the code's row, never from the API.

**Not a table: the plan catalogue.** What each plan includes is one constant in the shared code. It maps a plan to a named *limits profile*. Code never asks "is the plan Professional?". It asks "may this organisation use web pages?" (the repo's rule, `docs/tinnox-mvp-spec.md:457`). An organisation with no grant has the `setup` profile. A trial would be one more profile. So limits never hang on a plan's name.

Rejected: *one entitlement row per organisation.* It cannot say "5 screens included with hardware until June, plus 2 paid by card", and it would need reshaping for a trial. *Stripe's own Entitlements feature.* It holds on/off features only and cannot hold a screen count (https://docs.stripe.com/billing/entitlements). *A licence state per screen*, as the spec sketches. A pool per organisation matches what Stripe sells (a quantity) and what customers expect ("I have 5 licences"). *A table of every Stripe message received.* The copying code gives the same result however often it runs, and Stripe's dashboard keeps the delivery log.

### 6.2 The state is worked out, not stored

One pure function, `entitlementOf(grants, connectedScreens, notices, now)`, gives the answer. It is easy to test and cannot drift. `notices` holds the organisation's notice records. For the hold it uses only the first lapse notice whose date equals the day the present lock began, so a notice from an earlier lapse never counts (sections 6.1 and 6.5).

**Which grants count, by kind.** This is stated once, by kind of grant, so a new kind later changes one line.

| Kind | Counts when | Grace |
|---|---|---|
| `stripe` | Status `in_force` or `payment_due`, and `starts_at` has passed. Never ended by a date | Stripe's retry window is the grace. **While payment is due, the number of screens can go down but not up** |
| `staff`, `code` | Between `starts_at` and `ends_at` | None built in. Staff put any days of grace into the end date. Banners 60, 30 and 7 days before |
| `trial` (later) | Until `ends_at`, and only while the organisation has never had a Stripe grant in force | None |

**The states.**

| State | When | What the customer can do | What they see |
|---|---|---|---|
| `setup` | No grant has ever counted | Open every page, build with sample media, open Billing. Cannot upload, connect a screen, invite, or add alert addresses | "Choose a plan to connect your first screen" |
| `active` | At least one grant counts now | Everything in the plan | Nothing special |
| `grace` | A Stripe grant is in `payment_due` | Everything still works | A banner for Owners and Admins, in the app only |
| `locked` | Grants existed, and none counts now | Sign in, read everything, open Billing, disconnect screens, remove members, clear an emergency message. Cannot publish, upload, connect screens, invite | A banner for everyone that says what to do, with the date the screens will show the holding screen |

- **Screen limit** = the sum of `screens` over the grants that count now.
- **Parked screens** are a flag, not a state. When more screens are connected than the limit, **the screens connected first are the licensed ones. The rest are parked.** A parked screen keeps playing what it has. Publishing to it is refused with a reason. Everything else in the organisation carries on. To choose differently, the customer disconnects a screen they do not need, and the next one in line becomes licensed. This is worked out from the order of connection, so "parked or not" needs no new stored state. (Holding a parked screen, which is proposed only, does need one stored date for each parked screen: section 6.5.) The order must not change when a broken player is replaced on the same screen.
- **Held screens** are a second flag, worked out the same way. A screen is held when its organisation has been `locked` for the fixed time (proposed: 30 days) and the first notice of this lock is at least that old. A held screen shows the holding screen (section 6.5). The same is proposed for a parked screen, counted for each screen by itself from that screen's own notice (decision 6; section 6.5).
- **In `setup`, `active` and `grace`, and for the first days of `locked` (proposed: 30), every screen keeps playing what it last received.** After that a held screen shows the holding screen, and nothing else. No state ever shows a bill, a watermark or a blank screen. This replaces the first round's sentence "No state puts anything on a screen" (Michael's decision 5).
- There is no separate `expired` state. "Locked for more than 90 days" is a line in the staff list and the trigger for the deletion notice. It changes nothing the software does.
- These map onto DEC-26's six proposed states (`docs/tinnox-mvp-spec.md:470-483`). `demo` and `included` become reasons on a staff or code grant. `active` and `grace` keep their names. `suspended` is `locked`. `expired` is a date, not a state. `setup` is new. DEC-26 put a holding slate in `expired`, 90 days after suspension and chosen by the customer. Here it comes a fixed time after the lock (proposed: 30 days) and is TINNOX's own plain one.
- Because the state is worked out from dates, **no timer job moves it**. Time passing writes nothing, so there is nothing to audit when grace becomes locked, or when locked screens become held. Every *change to a grant* is audited with before and after values, as the spec asks. The one stored date the hold leans on is the day the first notice of the present lock was sent. That write is audited too (`entitlement.notice_sent`), so the audit log alone can answer "when were we warned, and why did the screens change that day".

**Why parked, and what the first draft did.** The first draft stopped all publishing for the whole organisation until the numbers fitted. A customer who lowered 3 licences to 2 in Stripe's portal, which knows nothing about screens in use, would have found at renewal that the cafe could not change its menu board. That is harsher than both Yodeck and OptiSigns. Parking keeps the harm to the one extra screen.

**What parking did not solve, and what now does (PROPOSED).** In the first round a customer could pay for one licence and leave many parked screens showing old content for as long as they liked. DEC-26 forbade touching a screen, so it could not be closed. Michael's decision 5 changes that rule for an unpaid organisation. The same tool closes this gap: a parked screen shows the holding screen 30 days after its own warning e-mail, if it has stayed parked all that time (section 6.5). That needs one stored date for each parked screen, which the first wording of this round missed. Michael was not asked this part in the second round, so it is decision 6, option (d). In the third round he accepted it for now, with the other recommendations. It is not final. The first round's harder option, disconnecting a parked screen after 90 days, is withdrawn: it would show a pairing code on a public screen, and paying could not bring the screen back without a person standing in front of it.

Rejected: switching off the newest screens at once and with no warning, as Yodeck does at the end of its trial.

### 6.3 Who writes the grants

| Writer | Which rows | How |
|---|---|---|
| **The Stripe sync** (section 7.5) | `source = stripe`, and `billing_account` | The API, as `tinnox_app`, in one transaction with an audit row. **The actor is always `system`**, whoever opened the page that started it |
| **TINNOX staff** | `source = staff` | An offline tool, `org-licence` (`grant`, `end`, `show`, `list`, `code-create`), run like today's `org-feature` tool: from a controlled computer, as `tinnox_migrator`, audited |
| **A licence code** (phase 5) | `source = code` | Inside `sec.licence_code_redeem`, which writes its own audit row |

A database guard keeps the writers apart, the way the invitation table's guard does today (`db/migrations/0013_roles_and_members.sql:260-265`). `tinnox_app` may write only `stripe` rows, **and only in an organisation that has a `billing_account` row**. `staff` rows can be written only by the staff tool's login. `code` rows only by the function. So a fault in the API cannot hand out staff grants, and a wrong `stripe` grant is put right by the next sync from Stripe. The daily sync visits every organisation that has a billing account or a Stripe grant that is not ended, so a forged one cannot hide.

**The staff tool proves whose organisation it is.** The organisation's reference is shown on the customer's Billing page, and anyone can sign up for nothing and quote one. So `org-licence grant` also takes the Owner's sign-in e-mail, looks the account up at the sign-in service as today's `fulfil` does (`scripts/lib/idp.ts:258-272`), and refuses unless that person is an active Owner of that organisation. It records a `--confirmed-with` reference, as `fulfil` does.

New rights for `tinnox_app`: `SELECT, INSERT, UPDATE` on `billing_account` (never the customer id column after insert); `SELECT, INSERT, UPDATE (screens, status, starts_at, ends_at)` on `licence_grant`; `SELECT, INSERT` on the notice record, which is never updated. No `DELETE` anywhere.

No part of the trial is built now. The trial needs its own migration in any case (section 6.6), so an unused guard branch today would only be an untested one.

### 6.4 Where the API checks (one service, one file)

One function, the "entitlement service", reads the grants and the connected screens inside the change's own transaction, calls `entitlementOf`, and returns the limits profile, licences owned, licences in use, the state, the parked screens and the dates. No other code looks at a plan name.

| Event | Route | Check and refusal |
|---|---|---|
| **Connecting a screen. This is what uses up a licence** | `POST /api/displays/:id/claim` (`apps/api/src/routes/displays.ts:506-599`) | "All N licences are in use." Refused in `setup` and `locked`, or at the limit |
| Publishing | The publish and push routes | Refused in `locked`. A parked screen is refused by itself, with the reason, in the per-screen result the push already returns (`apps/api/src/routes/push.ts`) |
| Uploading | `POST /api/media`, beside the storage check that exists | Refused in `setup` and `locked` |
| Inviting; adding an alert e-mail address | `POST /api/invites`, `POST /api/alert-recipients` | Refused in `setup` and `locked`. Both make the API send e-mail to an address the customer typed |
| Sending an emergency message | `POST` emergency trigger | Decision 7. Recommended: in `locked`, only the highest severity, a few a day, and staff are told |
| Plan features | Web pages now; others as they ship | "Not in your plan", combined with what the screen's delivery route supports (DEC-23) |
| **Whether a screen is held** | `GET /player/manifest` and the player's heartbeat | Not a refusal. A held screen is answered with the holding manifest (section 6.5). These are the only two player routes that read the entitlement |
| **Never checked** | Clearing an emergency message, disconnecting a screen, deleting, removing a member, reading anything, and every other route the player calls | A bill must never keep a message on a screen, and must never break a player |

**Why the claim, and not earlier or later.** The repo's documents leave open whether a licence is a screen record, a claim or a finished pairing.

- Not at "create screen". A record costs nothing, and letting people prepare screens in advance is friendlier.
- Not when the player collects its credential. No person is there to read a refusal. At the claim, a person is at the keyboard and can click **Add a licence**.
- A replacement player on the same screen does not use a second licence.

**How it is counted.** In use = screens that have a live player. The route counts them under the repo's counted-limit helper, with one new lock name, before it calls the pairing function (`packages/db/src/counted-limit.ts:19-60`; `tinnox_app` may read `player_registration`, `packages/db/test/catalogue/grants.json:235-236`). The licence answer is given **before the code is compared**, so it never depends on whether a code is live, and a refused claim does not use up a wrong-code attempt.

This count does not see a claim that the player has not collected yet (`tinnox_app` cannot read those). So two claims a few seconds apart could both pass on the last licence. That is accepted, because it gains nothing: the extra screen is parked at once and receives no content. The stricter choice was to count inside `sec.pairing_claim`. It was not taken. It means changing a `SECURITY DEFINER` function, counting with row security bypassed, a two-release change, and a second copy of the licence rule in SQL.

**How a refusal looks.** A refusal with its own code, such as `licence_limit_reached` or `plan_locked`, in the same family as today's storage refusal. **Never a 403**: the repo allows a 403 only from `apps/api/src/auth/`, decided before any lookup. `AGENTS.md` section 3 says every attempt at pairing, upload and publishing is audited whatever its result, and today's storage refusal already writes a `denied` row (`apps/api/src/routes/media.ts:157-166`). So a pairing, upload or publish refused by a licence writes a `denied` row with the reason. A refused invitation is an ordinary business refusal and writes none.

**What the portal needs.** `GET /api/session` gains a short entitlement summary: the state, licences owned and in use, parked screens, held screens and the date of the holding screen, the source, reason and end date of the grant that governs, the renewal date and any waiting change. It is generic on purpose, so a new kind of grant needs new banner text and nothing else. Every role sees it, so nobody needs a billing permission to see "3 of 5 in use". The storage limit stays the one number it is today (`apps/api/src/routes/auth.ts:486`).

### 6.5 What a lapse does, in one place

**DECIDED by Michael, 2026-12-16.** On what happens when a subscription expires and is not renewed, he asked: "I think we should cut the support, right?" He was offered option b: "a fixed time after the lock (say 30 days, with e-mail warnings), screens switch to a neutral holding screen; paying brings them back". He answered: "b is good".

So the first round's rule, "a bill never touches a screen", is replaced by the rule below. What is decided is option b. The exact number of days ("say 30 days"), the words on the screen and every point marked PROPOSED below were left open by that answer (decisions 6 and 37).

**Accepted for now by Michael, 2026-12-16, and not final.** Asked whether he accepted "a TINNOX sign-in address from the start, no social sign-in at launch, and the holding-screen details as proposed", he chose Google sign-in for the middle one (decision 36) and said of the rest: "I accept other decisions for now". So phase 1 is planned on the details as proposed: 30 days after the lock, the wording below, and "no notice, no hold" (decision 37). The same answer covers the parked screens of decision 6. Read each PROPOSED below as "accepted for now, not final".

**The rule.** A bill never shows on a screen, and never blanks one. A lapse first locks publishing, and the screens keep playing. A fixed time after the lock, and never before a warning e-mail has been sent, each screen shows a calm holding screen. Paying brings every screen back, with nothing to pair again.

**The steps.**

- A payment fails: `grace`. A banner in the app. Nothing else.
- Retries end unpaid, or a cancelled plan reaches the end of its paid period, or a staff or code grant passes its end date: `locked`. That day the organisation's contact address gets the first notice, and the banner shows the same date: "Your screens keep playing until 23 April. After that they show a holding screen until you choose a plan."
- A week before that date, and again the day before: the second and third notice.
- On that date (proposed: 30 days after the lock): each screen is **held**. It shows the holding screen. A fourth e-mail says so, and says that choosing a plan brings the screens back within minutes.
- 90 days locked: an e-mail to the account contact with a deletion date. Then the data is kept at least 90 more days (decision 9). Deletion is a separate, two-person, audited step. **The tool for it does not exist** ("M0 cannot delete an organisation", `docs/security/operations-and-release-checklist.md:271`). It is a build item before the product opens (section 11).

With decision 16 at three weeks of retries, counted from the first failed payment:

| Day | What happens |
|---|---|
| 0 | A payment fails. `grace`. A banner in the app, and Stripe's e-mails |
| 21 | The retries end. Stripe cancels. `locked`. Notice 1 names the date of the holding screen. The banner shows it too |
| 44 | Notice 2: one week left |
| 50 | Notice 3: tomorrow |
| **51** | **The holding screen**, 30 days after the lock. Notice 4 |
| 111 | 90 days locked: the deletion notice, as before |

Yodeck flashes red from day 5 and switches off every screen but one at day 14 (section 2.2). Here it is about seven weeks, with warning e-mails (one guaranteed, two reminders), and never a word about money on a screen. A customer who cancels has no retry window, so the holding screen comes 30 days after the paid period ends.

**What stays from the first rule.** At no point: a blank screen, a watermark, a flashing image, bill wording, a disabled player or an unpaired player. During `grace` and the first days of `locked` (proposed: 30), a screen is not touched at all.

**What the holding screen shows (PROPOSED, decision 37).**

- The heading **"Screen paused"** and the line **"The owner can turn it back on."** No word about payment, subscription or account. No large TINNOX brand.
- **No organisation name.** "Harbour Cafe" next to "paused" points at the customer in public.
- **No phone number.** A passer-by cannot fix it, and the owner already has the e-mails and the banner.
- A dark slate-blue background with white text, steady, nothing moving. Not black: on an LED wall, black looks broken or switched off. Not white: glare at night.
- It keeps the screen's own size, rotation and **working hours**. So it fits an LED wall, and it is dark outside the customer's hours, as their content was.
- It cannot dim a wall. Brightness is set at the controller, not by what is shown.
- Not now: a holding picture the customer chooses, which DEC-26 and the spec mention. A customer who wants their own closing slide can publish one before they stop paying. It plays until the hold.

**How it is built (PROPOSED). The app answers a held screen with a ready-made page of text. No player changes.**

- **Worked out, not stored.** `entitlementOf` gains one more answer: from when the organisation's screens are held, and whether a given screen is held now. Nothing is written when the hold starts, and no job starts it. It starts by the clock, as `locked` does.
- **The manifest route.** A player asks `GET /player/manifest` for what to play, about every 15 seconds. Today the route reads the screen's stored publication (`apps/api/src/routes/player.ts:502-537`). New: in the same read, with the same organisation that the device's credential names, it also reads the grants. If the screen is held, it answers with a **holding manifest** in place of the stored one.
- **The holding manifest** is an ordinary manifest of version 3 with one text item (`docs/player-protocol-v1.md` section 5, Manifest v3). The screen's size, content area, rotation, time zone and working hours come from the screen, through the builder that publishing already uses (`apps/api/src/publishing.ts`). Its id is a fixed value worked out from the screen's id and the version of the holding page, so the player's "has anything changed?" check keeps working.
- **Why an empty answer will not do.** When nothing is published the route answers "nothing" (`204`), and a player takes that to mean "keep what you have" (`apps/api/src/routes/player.ts:518-521`; `apps/player-web/src/core/sync.ts:97`). So the app cannot clear a screen by sending nothing. It must send something to show.
- **The heartbeat route** needs three small changes. A player reports which publication it shows, and today a report that names anything but a stored publication of that screen is refused (`apps/api/src/routes/player.ts:741-766`). It must accept this screen's holding id. It must store "nothing" where the report names the holding id, because those columns may only point at real publications (`db/migrations/0001_schema.sql:341-343`). And while the screen is held it must name the holding id as the wanted publication, so the player does not keep waking.
- **The app's screen list** gains one status: "Holding screen since 23 April".
- **No player release and no new manifest version.** Every player from `player-web/0.3.0` on can draw a text item, the Linux player included, because it runs the same page (`docs/player-protocol-v1.md` section 9). An older player refuses the holding manifest and keeps its last content. That fails safe: the screen does not go dark.
- **The customer's own publication is never touched.** That is why coming back needs nothing undone.
- **The rules of `AGENTS.md`.** The organisation comes from the device's credential, as now. There is no new source of an organisation id and no new refusal. The holding id belongs to one screen, so it cannot reach another organisation. `tinnox_app` reads `licence_grant` as a tenant table and may already read `player_registration`. The reviewer should confirm that reading the grants in a player route needs no new grant.

**No notice, no hold (PROPOSED).** A screen must not change without a warning. So the date of the holding screen is 30 days after the first notice of this lock was really sent, which is normally the day of the lock. "Really sent" means the mail server accepted the message (section 6.1). If the e-mail could not be sent, because the mail service was down or the organisation has no contact address, the date waits. Six things follow.

- **Decision 30 (one contact e-mail address per organisation) stops being optional.** The CMS stores no other address for a member. If Michael answers decision 30 with "no", the holding screen must not be built.
- **The app must record when each notice was sent.** That is the small notice record of section 6.1. It is the one stored date the hold depends on.
- **The hold cannot switch on before the notices work.** The code can ship in phase 1 and does nothing until e-mail works (phase 2) and the organisation has a contact address.
- **One warning is guaranteed, and two more are sent.** The hold waits for the first notice only. If the second or third e-mail fails, the screens are still held on the date the first one named. So the promise to customers is "you are warned by e-mail before any screen changes", not "three e-mails". The stricter choice, a hold that waits for all three, is listed with decision 37.
- **A second lapse starts again.** An organisation that pays and stops again, or whose staff grant ends, gets a new first notice and a new 30 days. The notice of the earlier lapse does not count.
- **An organisation that cannot be warned is never held.** With no contact address, or with mail that keeps failing, its screens keep their last content until the data is deleted, as in the first round. The staff list shows every locked organisation that has no first notice, so a person can follow it up (residual 5).

The notices go to the one contact address. Stripe's own e-mails go to the billing contact during the retries, but Stripe does not know our date, so our first notice is the first to name it. Every member sees the banner with the date from the day of the lock. Owners and Admins see "Choose a plan". Others see "Ask an Owner".

**Paying brings it back.** The Stripe sync writes the grant back in force, from the webhook, the return page or the daily job. From that moment the manifest route answers with the customer's own stored publication, which never changed. The player asks again within about 15 seconds. It then **downloads its media again**, because a player keeps only the media of what it is showing and of what it is loading (`docs/player-protocol-v1.md` section 7). The holding screen stays up until every file has arrived and been checked, so there is never a black or half-drawn frame. That takes seconds for pictures and some minutes for long video on a slow line. How long on a real device is **unverified** (trial T18).

**What an offline player does.** This is the honest limit of the design.

- A screen that is **offline when the hold starts** keeps playing what it has until it is next online. Then it shows the holding screen within about 15 seconds.
- A screen that **goes offline while it shows the holding screen** keeps showing it, even after payment, until it is next online.
- The software cannot do better: a player that cannot reach the server cannot be told anything. A customer could keep a screen playing old content by unplugging its network. It gets nothing new, and it is a written residual (section 10.4, residual 15).

**Parked screens (PROPOSED, decision 6, option (d)).** The check recommends the same tool for a parked screen. Michael's answer to decision 5 was about an unpaid organisation, so this part was a proposal in the second round. He has since accepted it for now, and it is not final. The first wording of this round had faults, and the rule is rewritten here.

- **The day is counted for each screen by itself.** A parked screen is held 30 days after its own warning, if it has stayed parked without a break. The first wording used one date on the grant: "the last time this grant's number of screens went down". That breaks. Take 5 licences and screens A to E. On 1 March the number goes to 4: E is parked, and is held from 31 March. On 1 June the number goes to 3: the one date moves to 1 June, so E would go back to its February content until 1 July. The column `screens_changed_at` is withdrawn.
- **It needs one stored date for each parked screen.** "Since when has this screen been parked without a break" cannot be worked out from the rows as designed, because a grant's number is changed in place. Proposed: the notice job keeps it. Each day it looks at every parked screen. A screen it finds parked with no open record gets a warning to the contact address ("Front window has no licence. From 2 April it shows a holding screen.") and a notice record that names the screen and that day. When the screen is licensed again, the record is closed: at once by the routes that change a count (the claim, a disconnect, the Stripe sync, the staff tool, a licence code), and otherwise by the job on its next run. Closing is one more row, so the table is never updated. Every row has its audit row, like the others.
- **"No notice, no hold" then means the same for a parked screen.** It is held when its open record is 30 days old, and never without one. A second reduction does not touch the record of a screen that was already parked.
- **This is more than the first wording promised**, which was "no new stored state". It is the price of option (d), and decision 6 says so. It would close the first round's residual 6, where one paid licence could keep many parked screens showing old content for ever.

**Hardware customers whose included months ended (PROPOSED, decision 37).** The same rule: when a code grant ends and nothing is paid, the organisation is locked, and the holding screen follows. They already get banners and e-mails 60, 30 and 7 days before the end. The difference is that they own the player. A holding screen on hardware the customer bought is the case most likely to be called unfair. So the sale paperwork and the terms must say it plainly at the time of sale (section 11.3).

**Staff can push the date back for one customer.** A school waiting on a purchase order gets a short staff grant: reason `contract`, the purchase-order number as its reference, and an end date when payment is expected. It does more than delay the holding screen: it unlocks the organisation, which is the kind answer. It is audited like every grant and needs no new column. When that grant ends, the organisation locks again, with a new first notice and a new 30 days. Staff should choose the end date with that in mind.

**Emergency messages.** Clearing always works, in every state: that is the safety half. A message is drawn on its own layer, above the holding screen, so a held school can still show a fire warning if decision 7 allows sending. Sending while locked is decision 7. A message is 60 characters of heading and 280 of body, full screen, for up to 24 hours, on up to 200 screens, 20 times an hour (`packages/contracts/src/emergency.ts:35-36`, `:62-70`). With no limit, a customer who pays nothing has a working text sign. With a flat refusal, a locked school cannot warn people of a fire. The recommendation sits between.

**Audit.** Nothing is written when the hold starts, so there is no audit row for it, as there is none when `grace` becomes `locked`. The day of the hold rests on three facts, and each is audited: the end of the grant, any staff grant that pushed the date, and the notice record. The first wording of this round proposed no audit row for the notice record and called that the reviewer's call. In this repo it is not a reviewer's call. The notice record is a tenant row written by the running API, and it decides the day the screens change. `AGENTS.md` section 3 asks for an audit row for every successful change to tenant state. The list of reasons for leaving a change unaudited is closed, and its exempt entries were each exempted by Michael (`packages/contracts/src/audit.ts:100-127`). The integration database also fails any transaction of the running role that changes an audited table and commits no audit row (`packages/db/src/audit-debt-guard.ts:6-9`). So each notice record is written with one `entitlement.notice_sent` row, actor `system`, in the same transaction. Its detail is closed: the kind of notice, the date it is about, and for a parked screen the screen's id. No address and no text. The job's row in `JOB_AUDIT` states that action. Then a dispute about "when were we warned, and why did the screens change that day" can be answered from the audit log alone.

**Ways not taken.**

- *A stored "holding" publication, pushed by a daily job.* A publication must have a playlist and an author, and it can never be changed (`db/migrations/0001_schema.sql:266-292`). The job would overwrite the customer's wanted publication, so coming back would need it put back. It also needs a list across all organisations and up to a day of lag.
- *Unpairing the players.* The screen would show "This player was unregistered" and then a pairing code, which looks like broken hardware. The player deletes what it holds. Paying could not bring it back: a person would have to stand at each screen. For a wall 10 metres up that is a site visit.
- *A new manifest field that tells the player to draw its own slate.* It needs a new manifest version, a player release on every screen and a new Linux image. Its only gain is a faster return. Keep it for later if the second download turns out to hurt.
- *The emergency channel.* The screen would show the word "Notice" with a warning shape, at night too, and TINNOX would be using the customer's safety channel. DEC-40 keeps that channel for the customer.

**The cost that remains.** A customer who stops paying keeps showing their last content for free for the days between the lock and the hold, and longer on a screen that stays offline. An organisation that cannot be sent a notice keeps it until the data is deleted. Before this round that was true for everyone. It is a written residual (section 10.4, residual 5).

### 6.6 How a trial is added later

No table changes shape: a trial is a grant with the reason `trial`. But the first draft called it "two settings and one grant", and a review counted about fourteen places that change. The honest picture is two options with very different costs. Decision 35.

**Option A: a card-first trial, held in Stripe. About three places.**

1. One more parameter on Checkout: `subscription_data.trial_period_days`. Stripe labels this kind "legacy", but it is the one Checkout supports; the newer "Trial Offers" work in Checkout only in a private preview (https://docs.stripe.com/billing/subscriptions/trials/compare).
2. Nothing in the model: Stripe reports the subscription as `trialing`, and the sync already treats that as in force (section 7.6).
3. Banner text, the selling site and one line in the terms. Stripe sends the reminder before the first charge. A portal setting, `trial_update_behavior=continue_trial`, stops a change in the portal from ending the trial early.

No stored e-mail address, no new function and no new abuse rules, because a card is on file.

**Option B: a no-card trial, held in our database. This is Yodeck's shape, and what Michael described ("30 days for N screens").**

| # | What is needed | Exists by then? |
|---|---|---|
| 1 | A grant written at sign-up. With licence codes built (phase 5), this is a code that many people may use, created by staff with the days and screens on its own row. The sign-up link carries it. So the trial's size never comes from the API, and no function changes | Yes, from phase 5 |
| 2 | The reason `trial` in the closed list, and "one trial grant per organisation, ever". One small migration | New |
| 3 | The rule in section 6.2: a trial counts only until the first Stripe grant. So the sync never has to end a trial row, and the one-writer rule stays true. A customer who pays early loses nothing if Checkout starts charging at the trial's end (the deferred start of section 7.2) | Rule written now |
| 4 | A trial limits profile, smaller than a paid plan | The profile idea exists now |
| 5 | When the trial ends with no payment the organisation is `locked`, like any other organisation whose grants have ended, and the holding screen follows by the same rule (section 6.5). Banner and notice text only | Yes |
| 6 | The mail rule: invitations and alert addresses need a paid, staff or hardware grant. A trial organisation gets neither, or our mail service is open to strangers the day the trial starts | One line in the check |
| 7 | A reminder e-mail before the end. It needs a stored contact address (decision 30), a daily job and one new cross-organisation function to list trials about to end | The address: yes if decision 30 says so. The rest: new |
| 8 | Clean-up of trials that never pay. It needs the organisation deletion tool | Yes, from phase 5 |
| 9 | A cap on what a trial can cost: the screen count caps it. Delivery is not metered today | Accept, or build metering |
| 10 | Banners, the selling site, a "once per customer" line in the terms | New, small |

So the promise "easy to add later" is kept by four things done **now**: rules written by kind of grant, limits as a named profile, a generic summary for the portal, and the contact e-mail decision. With those, option B is a marketing project of about ten small pieces, none of which reshapes a table.

---

## 7. Stripe

### 7.1 Which Stripe objects

| Stripe object | How we use it |
|---|---|
| **Product** | One at launch: Essential. Professional later |
| **Price** | Two at launch: monthly and yearly. AUD, per screen, before GST. Plain "per unit" prices: 10 screens = 10 times the price. Each has a lookup key such as `essential_year`, so no Stripe ids sit in our settings |
| **Customer** | One per organisation. Created by our API just before the first payment. Its metadata holds our organisation id and nothing else of ours. `billing_account` holds the link |
| **Subscription** | At most one per organisation. One line: the plan's price times the number of screens |
| **Checkout Session** | Stripe's payment page, for the first purchase and for coming back after a cancellation |
| **Customer Portal session** | Stripe's self-service page, for everything after the first purchase |
| **Tax rate** | One: GST 10%, added on top. It sits on the **subscription**, never on the line (section 7.9) |
| **Invoice** | Made, e-mailed and kept by Stripe. We store none |
| **Subscription schedule** | Made by Stripe's portal when a customer books a reduction for the renewal. We only read it |

Not used, and why.

- *More than one line per subscription.* Stripe's portal can only change a subscription that has a single product (https://docs.stripe.com/customer-management).
- *Stripe Entitlements.* On/off flags with no number.
- *Stripe's new "Accounts" in place of Customers.* A preview that cannot be fully undone (https://docs.stripe.com/accounts-v2/use-accounts-as-customers).
- *Tiered prices; usage-based billing; Stripe-invoiced subscriptions; quotes.* Not at launch (section 2.6).
- *Bank debit (BECS) and PayTo at launch.* Each needs its own approval. A BECS customer can dispute a debit for 7 years (https://docs.stripe.com/payments/au-becs-debit). Cards and wallets first.

Stripe now starts new accounts in "flexible billing mode", which cannot be switched back (https://docs.stripe.com/billing/subscriptions/billing-mode). The design does not depend on either mode. It does depend on reading the right fields: section 7.5.

### 7.2 Checkout (the first payment, and coming back)

1. An Owner reads the terms on our Billing page and clicks **Continue to payment**. The portal calls `POST /api/billing/checkout-session` (Owners only) with the number of screens, monthly or yearly, the terms version, and an `Idempotency-Key` header, as `POST /api/push` already requires.
2. The API runs the sync first (7.5). If the organisation already has a live subscription, it refuses and the portal shows the Billing page. This stops a double purchase from two tabs.
3. If the organisation has no Stripe customer yet, the API creates one, tagged with the organisation id, and saves the link, the terms version and the time, with an audit row.
4. The API asks Stripe for a Checkout Session with these settings:

| Setting | Value | Why |
|---|---|---|
| Mode | subscription, for that customer | |
| Line | the price by its lookup key, times the quantity | |
| GST | `subscription_data.default_tax_rates`: the 10% rate | On the subscription, so a later change of price in the portal cannot drop it (7.9) |
| Billing address | required | Needed for the tax invoice |
| ABN | `tax_id_collection` on, and `required=if_supported` (decision 15) | Stripe prints "Tax Invoice" only with the customer's ABN on file |
| Name and address | `customer_update` set so what is typed is saved on the customer | Stripe needs this to collect a tax ID for a customer we created first (https://docs.stripe.com/tax/checkout/tax-ids) |
| Phone | collected | Used only for the call-back of section 4.4. It stays at Stripe |
| Terms tick box | **off** | The payer accepted the terms on our page, and we recorded the version. One record, in our database |
| Return addresses | on the app | |
| Expiry | one hour | |

5. The API answers with Stripe's page address. The browser goes there. The customer pays. Stripe sends them back to the Billing page.
6. The Billing page calls `POST /api/billing/sync`. So does the webhook, whichever arrives first. **Access is given by the sync, never by the fact that the browser came back.** This is Stripe's own rule (https://docs.stripe.com/payments/checkout/how-checkout-works).

**The CMS never needs the billing e-mail.** "If the Customer does not have a valid `email`, Checkout will set the email entered during the session on the Customer" (https://docs.stripe.com/api/checkout/sessions/create). The customer types it on Stripe's page and it stays at Stripe.

**"Limit customers to one subscription"** is switched on as a backstop behind our own check. Stripe offers two places to send a customer who already subscribes: Stripe's own portal log-in page, or "your website". **Choose "your website"**, our Billing page. The other choice needs Stripe's public portal log-in link to stay on (https://docs.stripe.com/payments/checkout/limit-subscriptions). That link would be a second door into billing that skips our sign-in and its second step. Keep it off.

**When an included period is still running (a hardware or pilot customer). Decision 20.** The banner says "Add a card. You will first be charged on 30 June." Checkout then sets `subscription_data.billing_cycle_anchor` to the grant's end date with `proration_behavior=none`. Stripe: "the first invoice is waived ... they only get an invoice after the billing cycle anchor" (https://docs.stripe.com/payments/checkout/billing-cycle). Two limits from that page shape the offer. The anchor must lie within the first billing period, so the offer appears only in the last month before the end for a monthly price, and in the last year for a yearly price. And Stripe treats the subscription as live from the day the card is added, so our API writes the end date into the subscription's metadata, and the sync sets the Stripe grant's `starts_at` from it. Until that day the Stripe grant does not count, so the customer never has double licences and never pays twice. This replaces the first draft, in which adding a card 60 days early meant paying for 60 days the customer already owned. Trial T10 proves it in a sandbox. A customer who already pays for extra screens raises the paid number in the portal on the end date instead, and the banner says so.

The first payment must succeed within 23 hours or Stripe discards the attempt, and Stripe does not retry a first payment (https://docs.stripe.com/billing/subscriptions/overview). Until it succeeds the organisation simply has no licences.

**Who may do this.** Owners only at launch (decision 17). Today Owners and Admins hold the same permission keys (`packages/domain/src/permissions.ts:41-43`), so this adds the first key that only Owners hold: `billing.manage`. No second key is needed for reading, because the summary is in the session for every role.

### 7.3 The Customer Portal (everything after)

An Owner clicks **Manage subscription**. The API (`POST /api/billing/portal-session`, Owners only) asks Stripe for a portal session, writes a `billing.portal_open` audit row naming the Owner, and returns the address. The row matters: the cancel or the change then happens on Stripe's page, and without it TINNOX's own record would never say which person did it.

The portal's settings are written out in full in one definition file (section 7.12). Each value below was checked on Stripe's configuration page (https://docs.stripe.com/api/customer_portal/configurations/object).

| Setting | Value | Why |
|---|---|---|
| Change the number of screens | on, between 1 and 50 | |
| Switch between monthly and yearly | on | Two prices of one product |
| `proration_behavior` for changes | **`always_invoice`** | The default is `none`, which would add a screen for nothing until the renewal |
| Wait for the renewal when... | **`decreasing_item_amount`** and **`shortening_interval`** | The first covers fewer screens, and monthly to a cheaper yearly rate. The second covers yearly to monthly, which is not a decrease. Without it that move would happen at once |
| Cancel | on, at the end of the period, no part-refund, with a reason | |
| Customer details | e-mail, address and **tax ID** may be edited | The tax ID is off by default. A customer must be able to fix a wrong ABN |
| Cards; invoice history | on | |
| Pause | off | |
| Stripe's own log-in page for the portal | **off** | The second door |

**Why the portal and not our own money screens.** Every money screen we build is a screen that can be wrong about money. With the portal, our API makes few kinds of call to Stripe: create a customer, create a payment page, create a portal session, and read a subscription with its customer and its schedule.

**Limits of the portal that the customer will meet, and what the app does about each.**

- *It knows nothing about screens in use.* A customer can book a number below what is connected. The sync copies the booked change, and the app shows the parked-screen banner from that day (section 1(b)).
- *While a reduction is waiting, the customer cannot change the subscription again* until they remove it (https://docs.stripe.com/customer-management). On a yearly plan that could block "Add a licence" for months. The Billing page says so next to the waiting change: "To add screens now, first undo the booked reduction under Manage subscription."
- *While a payment is overdue, the portal offers only "pay".* The customer cannot cancel from the ordinary portal page. So in `grace` our **Cancel** button opens a `subscription_cancel` deep link, in which Stripe lets them "cancel without paying" (same page). A customer who cannot cancel is a poor fit for the unfair contract terms rules.
- *It cannot be shown inside our page.* It opens as its own page.

**Later, for comfort (phase 6): our own "change screens" page.** It checks the screens in use first, and makes increases with Stripe's `pending_if_incomplete` setting so that a change applies only when its payment succeeds.

### 7.4 Changing the screen count

- **More:** in the portal. Charged now for the rest of the period. The sync raises the number.
- **More, and the charge fails.** Stripe says: "By default, Stripe applies updates regardless of whether payment on the new invoice succeeds. If payment fails, rolling back the updates is a manual process" (https://docs.stripe.com/billing/subscriptions/pending-updates). Which behaviour the hosted portal uses is **unverified** (trial T9). The rule of section 6.2 covers both cases: while payment is due, the count cannot go up, and the sync never raises it from a pending update. One risk remains if the portal applies the change first: the unpaid top-up puts the whole subscription into the 3-week window, and at its end Stripe would cancel everything over a few dollars. The banner and Stripe's e-mails warn the customer, and it is recorded as a residual until the phase 6 page replaces the portal for increases.
- **Fewer:** in the portal. Booked for the renewal. The sync copies the waiting change into `billing_account`, so the Billing page can say "2 licences from 3 March". At the renewal the sync lowers the number.
- The Billing page always shows licences owned, in use and free, from our own database.

### 7.5 Webhooks and the single sync path

**One function does all the copying: "sync this organisation from Stripe".**

1. It reads the organisation's `billing_account` row and notes its `version`. It holds no database connection after that.
2. It asks Stripe, with a time limit of about 5 seconds, for the customer's subscriptions with status `all`, and for the attached schedule if there is one.
3. It picks **the** subscription by a fixed rule: the newest one that is not finished. If there is none, the newest cancelled one, which ends the grant. If there are **two live ones**, or the customer's metadata names **another organisation**, or the price is **unknown**: no grant comes from this, the risk flag is set, and staff are told.
4. It works out what `billing_account` and the `stripe` grant should say. It reads the renewal date from the subscription's line (Stripe moved it there in 2025), and treats the subscription as ending if either `cancel_at` or `cancel_at_period_end` is set (https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end). It reads the billing country, and flags any that is not Australia.
5. In one short transaction it takes the organisation's lock and looks at `version` again. **If the version has moved, another sync wrote in between: it starts again from step 1.** If not, and something differs, it writes the rows, raises `version`, and writes one `entitlement.change` audit row with before and after values. If nothing differs, it writes nothing.

**Why this shape for the lock.** The first draft held a database lock, and so a database connection, while it waited for Stripe. The API's pool has 10 connections, and a lock wait fails after 5 seconds (`packages/db/src/pool.ts:67-72`). One checkout makes Stripe send several messages at once, so a slow Stripe could starve sign-in and every other request. The fallback it named, the repo's session lock, does not fit either: it has one fixed name and skips the work when the lock is taken (`packages/db/src/session-lock.ts:21-45`). The version check needs no connection while Stripe is asked, and an older answer can never overwrite a newer one. In each API process at most one sync runs and one waits per organisation, and at most two run in all, so a burst of messages becomes two reads, not six.

It is called from four places, and all four run the same code.

| Caller | When |
|---|---|
| The webhook | Stripe says something changed |
| The Billing page | The Owner returns from Stripe |
| A daily job in the API | It catches anything missed. Stripe retries a failed webhook for 3 days (https://docs.stripe.com/webhooks). After that, only this job would notice |
| A staff command | It asks the API's own job to run early. It holds no Stripe key |

The daily job finds its organisations through one new function, `sec.billing_sync_orgs`, which returns ids only, as the alert check's `sec.display_alert_orgs` does today (`packages/db/test/catalogue/sec-functions.ts:47`).

**Why this shape.** Stripe does not promise to deliver messages in order, and it sometimes sends one twice (same page). Because the sync always reads the *current* truth from Stripe and never trusts what a message says, order and duplicates cannot hurt.

**The webhook route, `POST /api/stripe/webhook`.**

1. It is the first route in the product that another company's server calls. No cookie, no `Origin` check.
2. It checks Stripe's signature: a code made from a shared secret and the exact bytes of the message. The API has no way to see exact bytes today (`apps/api/src/app.ts:68-69`), so this one route gets its own small reader. Messages older than 5 minutes are refused. The route accepts two secrets at once, so a secret can be rolled, and a new webhook version can run beside the old one, without a gap.
3. It reads three things: the message's id, its type and the Stripe customer id. It ignores the rest. **The body also carries the payer's e-mail, name and address.** The CMS's rule is that it holds no such address (DEC-35). The body is never stored and never logged, and a test proves the route logs none of it. Stripe now recommends "thin" messages that carry ids only (https://docs.stripe.com/webhooks). Whether they exist for subscription and invoice messages is **unverified** (trial T13). If they do, use them.
4. **Finding the organisation.** A new function, `sec.billing_org_by_customer`, returns the organisation that has that Stripe customer id, or nothing. The organisation id comes from our own row, never from the message. No match: answer "OK" and do nothing.
5. It runs the sync, then answers "OK". If the sync fails, it answers with an error and Stripe tries again later.
6. A bad signature is refused. It leaves a thinned-out audit row, as rejected device credentials do today.

A caution, honestly stated. Stripe's page says to return success "before any complex logic that might cause a timeout" and suggests a queue. It gives no number for the time limit. Running the sync before the answer needs no queue table and lets Stripe's retries be the queue. So the sync has a hard time limit, and the phase 3 acceptance test measures it. If it proves too slow, the fallback is "note the message, answer, sync after".

**Messages we ask Stripe to send.** All of the first group are handled the same way: sync.

- Checkout completed. Subscription created, updated, deleted, paused, resumed, pending update applied, pending update expired. Invoice paid, payment failed, payment needs the customer's action. Subscription schedule updated, released, cancelled.
- **Risk messages**: a dispute opened, a charge refunded, an early fraud warning. A dispute or a refund does not change a subscription's status, so the sync alone would never see it: a customer who charged back a year's payment would keep every licence. These set `risk_flag`, write an audit row, and appear in the staff list. The runbook says what staff do (7.8).
- We do not ask for "invoice created": Stripe waits for our answer to that one before it charges, and we have nothing to say.

The endpoint is created with the same Stripe API version the code is built against. Stripe releases two breaking versions a year, and each endpoint is pinned to one. The upgrade steps go in the runbook: the definition script creates a second endpoint for the new version, both run side by side, then the old one is removed.

Stripe also advises accepting webhook calls only from its published list of internet addresses. The signature is the real control. An address list at the edge server is a cheap second layer and is the reviewer's call.

### 7.6 How Stripe's status becomes our grant

| Stripe subscription status (https://docs.stripe.com/billing/subscriptions/overview) | Our `stripe` grant |
|---|---|
| `active`, `trialing` | `in_force`, with the subscription's plan and quantity, from `starts_at` |
| `past_due` (a payment failed; Stripe is retrying) | `payment_due`. The quantity may go down, not up |
| `canceled`, `unpaid`, `paused`, `incomplete_expired`, or no subscription | `ended` |
| `incomplete` (the first payment is not finished) | No grant yet |

A subscription that is set to cancel at the end of the period stays `in_force` until Stripe ends it. The app shows the date and **Resume**. When Stripe ends a subscription, the sync writes Stripe's end time into the grant's `ends_at`. The date of the holding screen is counted from it (section 6.5).

### 7.7 Idempotency (doing something twice must equal doing it once)

| Where | How |
|---|---|
| Stripe's messages to us | Safe by design: the sync is "make our rows match Stripe". Running it ten times gives the same rows |
| Our calls to Stripe | Every call that creates something carries an idempotency key. Sent twice, Stripe does it once (https://docs.stripe.com/api/idempotent_requests). The key for a customer is made from the organisation id. The key for a payment page is the one the browser sent. Keys never contain personal data |
| Two clicks, two tabs | The "already subscribed" check before Checkout, plus Stripe's one-subscription setting |
| A crash between "customer created at Stripe" and "link saved" | A retry within 24 hours gets the same customer back. After that a spare, empty customer may exist at Stripe. It is harmless |

### 7.8 Failed payments, disputes and refunds

- Stripe retries by itself: up to 8 times over 2 weeks by default. The window can be 1, 2 or 3 weeks, or 1 or 2 months (https://docs.stripe.com/billing/revenue-recovery/smart-retries).
- Stripe e-mails the billing contact after each failure, with a link. It also e-mails a month before a card expires. **These e-mails are Dashboard settings, not defaults.** The go-live list names each one that must be on: paid invoices, failed payment, action required, upcoming renewal, card expiring. Trial T12 reads their wording.
- While Stripe retries: `grace`. The banner says "Pay the overdue invoice", not "update your card". Yodeck warns its own customers that a new card alone does not pay an open invoice. Whether it does at Stripe is trial T12.
- **One clock, Stripe's, until the lock.** We run no second timer that could disagree with Stripe's e-mails. The date of the holding screen is our own. It starts only when Stripe's clock has ended, and our first notice is the first message to name it (section 6.5).

**How long, and what then. Michael decides (decision 16).**

*How long.* **Recommended: 3 weeks.** With a monthly plan, a 1-month window runs into the next month's invoice while the last one is still unpaid. Three weeks covers a holiday and stays inside one billing month. Yodeck gives 2 weeks.

*What happens when the retries end.* **Recommended: Stripe cancels the subscription.** The other choice, "mark unpaid", keeps making invoices each period (https://docs.stripe.com/billing/subscriptions/overview), so a customer who comes back after two months would find bills for months in which they were locked. It also counts as a live subscription for the one-subscription rule, so the customer could not simply start again. With "cancel", coming back is the same clean Checkout as a first purchase.

**The old invoice after a cancellation.** The unpaid invoice and Stripe's "pay now" link may stay live. A customer back from holiday could pay it and still be locked. What Stripe does with that invoice under each setting is trial T12. Until it is known, the runbook says: staff refund such a payment, or with the customer's agreement count it towards a new subscription.

**Disputes and refunds (the runbook).**

- A refund under the money-back promise: staff refund **and** cancel the subscription at once, so the sync ends the grant. Stripe does not give back its own fee on a refund (https://stripe.com/au/pricing), so each refund costs TINNOX about 2.5% of a yearly payment and about 4% of a small monthly one.
- A dispute: recommended, staff cancel the subscription at once. A payer who disputes has rejected the charge.
- Each staff action is recorded through the `org-licence` tool, so it is in TINNOX's own audit log and not only in Stripe.

### 7.9 Tax invoices and GST

See section 2.7. Two engineering points.

- **Where the GST rate sits.** Stripe offers three places. A rate on the line overrides a rate on the subscription, and Stripe's portal uses different APIs for a change made now and a change booked for the renewal (https://docs.stripe.com/billing/taxes/collect-taxes; https://docs.stripe.com/customer-management). No page says a rate on the line survives the portal swapping the price. So the rate goes on the subscription only. Trial T8 reads the invoice after three changes: a switch made now, a booked reduction, and monthly to yearly. If any invoice lacks GST, that change is taken out of the portal.
- Stripe checks each ABN against the Australian Business Register afterwards, the number only (https://docs.stripe.com/billing/taxes/tax-ids). Staff see unverified ones in the weekly check.

For TINNOX's accounts, Stripe's reports and payouts feed the accounting system, which is still unknown. The repo's planned monthly billing export is still wanted for customers billed outside Stripe.

### 7.10 Secrets

| Name | Use | Notes |
|---|---|---|
| `STRIPE_SECRET_KEY` | Our calls to Stripe | A **restricted key**: Stripe lets a key be limited to named actions (https://docs.stripe.com/keys). It gets only what 7.2 to 7.5 need. Exact permissions are settled in trial T11 |
| `STRIPE_WEBHOOK_SECRET` | Checking Stripe's signature | Can be rolled with up to 7 days' overlap. A second, optional name holds the next secret during a roll or a version upgrade |

There is no on/off switch. Both secrets present means billing is on. One without the other, and the API refuses to start. Production refuses a test-mode key, and every other environment refuses a live key.

Each follows the repo's path for a secret (`infra/aws/README.md:383-408`): a new name in the API's settings list, or the API ignores it (`apps/api/src/config.ts:236-244`); a parameter under `api/` in AWS Parameter Store; a line in the list of secrets that production refuses when they hold a placeholder; a line in the rotation runbook. The media worker, the player and the staff tools get neither secret.

No card number ever reaches our server, our pages or our logs. TINNOX still completes the short card-security form, SAQ A, once a year.

### 7.11 The outbound-call and data-location review the repo requires

Today the API may talk to exactly two outside services: the sign-in service and the mail server. Two separate checks fail the build for anything else (`eslint.config.js:110-134`; `scripts/lib/server-no-fetch.ts:13-53`). Stripe becomes the third. The lint message says what is needed: "Outbound calls need a data-location review (DEC-13, DEC-15) ... a new destination is reviewed first and then gets its own override".

| Question | Answer in this design |
|---|---|
| Where does it connect? | `api.stripe.com` only, from one new file (`apps/api/src/billing/stripe.ts`). The address is fixed in code |
| With what? | Recommended: Stripe's official Node library, pinned. It checks webhook signatures, pins the API version and retries safely. It must be judged in the list of server dependencies. The other choice is a small client of our own (decision 21) |
| What do we send? | The organisation's id (a random code), the number of screens, the return addresses. **No** organisation name, no member names, no e-mail addresses, no content, no media |
| What does the customer give Stripe directly? | Business name, billing e-mail, address, phone, ABN, card |
| What does Stripe send us? | Webhook messages that contain those billing details. Received, never stored, never logged (7.5) |
| Where does Stripe keep it? | Not only in Australia. Stripe's policy says data may go to other countries, "including the United States and India" (https://stripe.com/au/privacy). Stripe's Australian company provides the service |
| Which decision covers this? | **None today.** DEC-13 says "All customer data and media stay in Australia" (`docs/decisions-2026-11.md:28`). No decision mentions a payment company |

**So Michael must decide this before any Stripe code (decision 12).** Recommended wording: "Content and operational data stay in Australia. Billing contact and payment data are held by the payment processor and may be stored outside Australia; the privacy statement says so." DEC-16 already makes the same kind of exception for the sales back office. Whether this counts as sending personal information overseas under privacy law is a question for TINNOX's adviser.

**The way out for a customer who cannot accept that** (some schools and councils): pay by invoice. Their grant is a staff grant. Nothing about them is sent to Stripe.

The review also adds: a Stripe row in the data-location table; the provider review that control P5 asks for before any hosted release; Stripe in the CMS privacy statement.

### 7.12 Test mode

- Stripe gives isolated test environments called sandboxes, each with its own keys (https://docs.stripe.com/sandboxes). One for the `test` environment, one each for local development and CI.
- The product, prices, tax rate, **every portal setting of section 7.3**, the one-subscription setting, the list of customer e-mails and the webhook endpoint are created by a small script from one definition file, so test and live cannot drift.
- Time can be moved forward in a sandbox ("test clocks") to play a renewal, a failed card or a cancellation in minutes.
- Stripe's command-line tool forwards webhooks to a developer's machine and can replay them. Stripe supplies test cards and test ABNs.
- The automated tests in CI do not call Stripe. They use a stand-in behind the one Stripe file, and recorded messages signed with a test secret. The outbound rule stays whole in CI.
- In a sandbox Stripe e-mails only confirmed team addresses, so no stranger is mailed from tests.

---

## 8. Inviting staff without TINNOX

### 8.1 Today, and what changes

Today (`docs/portal-v2/stage-c-roles-decision.md:278-338`): an Admin or Owner fills in a form; the request waits for TINNOX; staff create the sign-in account by hand; staff confirm the person with the requester; staff run a tool that makes the membership. The roles record refused an invitation link ("Never D2 c") for three reasons: a link is a bearer token, binding it to an e-mail changes an identity rule, and it needs a new function that works across organisations (`:288`). This design answers each one and asks Michael to reverse that decision (decision 23).

The form, the invitation table and the Users page stay as built, as the roles record intended. Only who completes the middle steps changes.

### 8.2 The flow

1. **Invite.** An Admin or Owner fills in the same form: name, work e-mail address, role. The role is **Editor or Viewer** (section 8.3). The app shows the address back once in large type: "Send an invitation to jane@acme.com.au as Editor?"
2. **E-mail.** The app saves the invitation as today, with a random secret token. Only a scrambled copy (a hash) is kept. After the save commits, the app sends one plain-text e-mail through the mail code that exists (`apps/api/src/mail.ts`): "Kim Lee invited you to join Harbour Cafe on TINNOX CMS as an Editor", with a link to the app's invitation page. The token rides in the part of the link after the `#`, which browsers do not send to servers or write in logs. The alert-address confirmation link works this way today.
3. **Open.** The invited person opens the link and clicks **Accept**. The page's code calls `POST /api/join/start`, the same public route as sign-up, with the token. The route stores the token's hash with the one-time sign-in state and answers with the sign-in service's address.
4. **Account.** The person creates their account (e-mail code, second step), or signs in if they have one. From phase 4 they may use "Continue with Google" instead (section 4.7).
5. **Acceptance.** Back in the sign-in callback, inside its transaction, a new function `sec.invite_accept`:
   - finds the pending, unexpired invitation by the token's hash;
   - checks the inviter is still active and may still give that role;
   - **checks that the signed-in person's e-mail address equals the invitation's address**, ignoring case;
   - **requires that the address is marked verified, and that the account is one the pool itself holds or a Google account** (Google's `email_verified` is true). Nothing else passed in from another identity system is let in (see below);
   - applies "one e-mail address, one way to sign in", if decision 41 puts that check in the database (section 4.9);
   - refuses a person who already has a membership anywhere, a removed one included;
   - creates the membership with the role and name **from the invitation only**, and never above Editor;
   - marks the invitation fulfilled, which wipes its name and e-mail address, as today;
   - **writes the `membership.create` audit row itself**, with the invitation's id and the new member as actor;
   - returns the organisation id from the invitation row.
6. **Signed in.** The callback then creates the session.

Unknown, used, cancelled, expired, wrong-address and already-a-member cases all get one same answer: "This invitation cannot be used with this sign-in. Ask the person who invited you, or contact support." So a token cannot be used to probe.

**Local and verified, or Google and verified.** The staff tool does more than compare addresses. It refuses an account "linked from another provider, or one that never confirmed" (`scripts/lib/idp.ts:258-272`). The single sign-on trial found that a customer's own identity system can create a profile with any e-mail address, beside a local user with the same address (`docs/sso-design.md` section 9.1). The Custom tier promises single sign-on. So an e-mail match alone would let one customer's identity system claim to be `bob@other-company.com.au`. The API therefore reads three things from the sign-in token: the address, "verified", and whether the account is local. A person who signs in through a customer's own identity system joins only by the staff path until single sign-on has its own invitation design. **Third round: the rule widens for Google, and for nobody else.** Michael has decided that Google sign-in is in the first version (decision 36). So the rule becomes "local and verified, or Google with `email_verified` true". The API then reads four things from the sign-in token: the address, "verified", whether the account is local, and if it is not, which provider it came from. Apple and Microsoft are not added. A customer's own identity system stays outside the rule. One caution from the second round stands: Google's own page names Google as the authority for an address in two cases only, a Gmail address or a Google Workspace address (Google's `hd` field). Whether the rule is "`email_verified` true" as written here, or only those two cases, is settled in the phase 4 build spec with its reviewer (section 4.7, row 4). Trials T4 and T19 confirm what the token carries.

Other details.

- An invitation works **once** and lasts **14 days**, as today (the database refuses longer, `db/migrations/0013_roles_and_members.sql:239`). **Resend** makes a new token and ends the old one. Yodeck's lasts 30 days and sends a reminder. A reminder is a small later addition to the daily job.
- **A removed person cannot be invited back without TINNOX at launch.** Today's staff tool can reactivate a removed member of the same organisation (`scripts/lib/provision.ts:769-783`). A second guard, on the membership table, lets only TINNOX's own login do that (`db/migrations/0013_roles_and_members.sql:110-119`). "A removal is final" is a security rule of the same weight as the invitation guard, and this design does not loosen it. The person gets the same general answer, and staff use the tool that exists.
- Invitations are refused before the organisation has a paid, staff or hardware grant (section 4.5). Invitation e-mails are counted per organisation per hour and per day, in the database. The organisation's name and the inviter's name are limited to plain characters with no addresses or links, because they appear in an e-mail to a stranger.

### 8.3 What replaces the staff confirmation step

The staff step did two different jobs. Each gets its own replacement.

| What staff did | What replaces it |
|---|---|
| A machine check: the tool "refuses unless the account's e-mail equals the invite's" | The same check, now in `sec.invite_accept`, with "local and verified, or Google and verified" (section 8.2). A forwarded or leaked link is useless to anyone else |
| A human check: "confirm the person with the requester", to catch a mistyped address | **Nobody joins with power.** An invitation gives Editor or Viewer only. An Owner promotes a person to Admin after they have signed in, which the product already does and already requires a first sign-in for |

**Why no direct Admin invitations (decision 24).** The roles record let Owners invite Admins directly only because "TINNOX's check with the requester is what stops a mistyped address. Revisit when invites become automatic" (`docs/portal-v2/stage-c-roles-decision.md:427`). This design removes that check. An Admin can manage members and alert addresses and can send an emergency message to every screen (`packages/domain/src/permissions.ts:31-38`). One wrong letter in an address that belongs to a real person would hand that power to a stranger within minutes. The record's own option b, "Every invite carries Editor or Viewer", costs nothing to build. It also caps what a hijacked API can plant (section 5.3).

What remains is a mistyped address that gives a real, curious stranger an Editor's view. The inviter sees the new person on the Users page at once, marked "new", and can remove them with one click. If decision 30 allows a stored contact address, the account contact also gets a short e-mail: "Jane Citizen joined Harbour Cafe as Editor." Every step is in the audit log. No software can do more. It becomes a written residual.

**For the checks, the app must be told the person's address at sign-in.** Today it is told only "verified: yes" and the rule is "no name or e-mail in the token" (`infra/aws/identity.yml:161-163`). The change: the app's client at Cognito may also read `email`. From then on every sign-in's token carries the address. The callback reads it when an organisation is created and when an invitation is accepted, and nowhere else. (If decision 41 is (b), the callback would also read it to give an earlier member a fingerprint at their next sign-in. That is one of the costs of that option, section 4.9.) It is never stored on a member (DEC-35 stays). One knock-on: the server keeps the whole sign-in token for the length of the session (`db/migrations/0001_schema.sql:400-401`), and Cognito's sign-out does not use it (`apps/api/src/auth/oidc.ts:99-112`). So for Cognito the stored copy is dropped. Otherwise every member's address would sit in the session table.

Rejected: *the link alone is enough.* Whoever holds the link joins, which is the roles record's exact objection. Rejected: *the API creates the Cognito account and e-mails a temporary password.* It needs administrator rights at Cognito inside the API. Rejected for launch: *an Owner's approval click after sign-up.* It costs a new status, a column and a route, and the Editor-only rule gives the same safety for nothing.

### 8.4 E-mail sending

- Production sends no e-mail today. The list of reviewed mail servers is empty (`apps/api/src/config.ts:372-381`).
- Needed: the provider review (CMS-35) names Amazon SES in Sydney; the sending name `mail.tinnox-one.com.au` gets the DNS records that prove the mail is genuine, and the bare domain gets a DMARC "reject" record (section 3.2); SES is taken out of its sandbox. DNS records are made by hand at the domain's DNS provider (`infra/aws/README.md:92-93`).
- Two senders use that one set-up: **Cognito** (verification and password-reset codes) and **the API** (invitations, service notices, and the alert e-mails that already exist).
- An open question already on the board: may e-mail go to a mailbox hosted outside Australia (CMS-27)? An invited person's mailbox can be anywhere. Michael's answer covers invitations, sign-in codes and alerts together (decision 10).
- The legal check the repo already lists for alert e-mails under the Spam Act (`docs/security/operations-and-release-checklist.md` item 16) should cover invitations and service notices too.
- Addresses never enter a log or an audit row. Unchanged.

### 8.5 Expiry without the daily staff run

Today the staff tool is what expires old invitations and wipes their names and addresses (`docs/security/operations-and-release-checklist.md:355`). Without the staff run, a daily job in the API does it by calling **one** new function, `sec.invite_expire_overdue`. The function closes every overdue invitation and writes the audit rows itself, exactly as the staff tool's `pending` command does today. So `tinnox_app` gains no right to expire an invitation, and the guard changes as little as possible.

### 8.6 Database and rule changes for invitations

- `member_invite` gains a token-hash column.
- **The invitation guard.** It says "only TINNOX fulfils or expires an invite", and it tests for TINNOX's own login (`db/migrations/0013_roles_and_members.sql:260-265`). A new migration replaces the guard. The new rule: TINNOX's login, **or** a statement running as `tinnox_definer`, which cannot log in and owns only the reviewed `sec.*` functions. The old design chose "TINNOX's own login" on purpose, because no function can fake it (`:14-18`). The new rule widens that to the list of reviewed functions. That is a real change, and it is the reviewer's to judge.
- **A catalogue check will fail, on purpose.** Check AG-1.19 fails any `sec.*` function whose body names `member_invite` (`packages/db/test/catalogue.integration.test.ts:633-646`), and the grant's own reason says "Script only, no sec.* function reads it". `AGENTS.md` says "When a check is red, fix the code, not the check." So changing this check is a decision, not a detail: it becomes an allow-list of exactly the two named functions.
- **Sentences to amend.** `AGENTS.md` section 1 says the function owner's access to `member_invite` "is for provisioning only". Control S9 says "Memberships come only from TINNOX's `provision-member`" (`docs/security/control-matrix.md:80`). The threat model says no `sec.*` function reads the invitation table (`docs/security/threat-model.md:203`). All three become untrue and must be reworded by their owner, with the reason.
- **The membership guard is not changed.** See "a removed person" in 8.2.
- **One organisation per person stays as built at launch (decision 25).** The database allows one membership per sign-in account, removed ones included (`db/migrations/0001_schema.sql:58-61`). In an open product that strands two kinds of people: someone removed from one customer who later joins another with the same address, and someone who created an organisation by mistake and is then invited by their employer. Changing the rule to "one *active* organisation per person" touches the unique index and the heart of `sec.session_create`. It is too large to hide inside the invitation phase. At launch there is a staff path that needs no schema change: after checking the request, staff delete the old sign-in account at Cognito, and the person registers again with the same address and gets a new identity. Staff count the cases. The larger change is built when the count says so, as its own phase with its own design.

---

## 9. Existing customers, hardware with an included period, and custom deals

All of them are grants in the same `licence_grant` table. The app does not care who wrote a grant.

| Case | Grant | Money | In Stripe? | What the Billing page says |
|---|---|---|---|---|
| **Set up by hand** (a supervised pilot, a customer who wants TINNOX to do everything) | `staff`, reason `pilot` or `contract`, written by the same command that creates the organisation | None, or as agreed | No | "Your plan is managed by TINNOX until 31 March." |
| **Hardware with months included** (PROPOSED in DEC-25: 12 months of Essential) | `code`, reason `hardware_included`: N screens for the months on the code, from the day the code is typed in | In the hardware price | No | "5 screens included with your hardware until 30 June 2027." |
| ...wants more screens now | A Stripe subscription for the extra screens, beside the code grant. Or more hardware: a second code with its own end date | By card | Yes, for the extras only | "5 included + 2 paid = 7 screens." |
| ...the included months end | Banners 60, 30 and 7 days before. The customer adds a card, charged from the end date (section 7.2). If they do nothing, the screens beyond any paid number are parked, or the organisation is locked if nothing is paid. Screens keep playing for the fixed time (proposed: 30 days), then show the holding screen. For a locked organisation that is decision 5. For a parked screen it is proposed only (decision 6). The sale paperwork must say this in plain words (decision 37) | By card from the end date | Yes, from then | "Add a card. You will first be charged on 30 June." |
| **Pay by invoice** (yearly, 5 screens or more, PROPOSED) | `staff`, reason `contract`: plan, screens, end date | TINNOX's own invoice and bank payment | No | "Essential, 12 screens, until 30 June 2028. Billed by invoice." |
| **Custom deal** | `staff`, reason `contract`, plan `custom` | TINNOX's own invoice | No | "Custom plan, 60 screens, until 30 June 2028." |
| **TINNOX's own demo and test organisations** | `staff`, reason `demo`, a far end date | None | No | |

Points to note.

- **There are no production customers to convert.** Production does not exist yet (`infra/aws/README.md:298`), and the test environment holds synthetic and internal data only (`docs/deployment-plan-2026-11-24.md:198-202`). Organisations there do not move to production: a new pool gives every person a new identity, and screens pair with one environment. A supervised pilot customer who starts in production before the product opens is created by staff, with a grant, in production.
- **No enforcement switch.** The first draft had a temporary setting to switch the licence check on after staff had written grants. With no production customers it is not needed: the staff command and the development seed write a grant when they create an organisation, and phase 1 ships before the first production customer. If that order changes, the switch comes back, with a start-up rule that production refuses billing or sign-up while it is off.
- **How several grants add up.** Licences are the sum of the grants that count. With one self-serve plan at launch, grants cannot disagree about the plan, apart from Custom, which staff control. The rule for the day Professional exists is written now: the plan must be the same on all grants; the payment page offers an organisation with a staff or code grant only that same plan; if they ever differ, the lower counts and staff are told.
- **Staff creation stays.** `provision-member org-create` remains for a customer who wants TINNOX to set everything up. It gains `--plan`, `--screens` and `--until` and writes the first grant in the same step. The spec always said the operator creates the entitlement at that moment (`docs/tinnox-mvp-spec.md:162`); the tool never did.
- **Prepaid terms** of 3 or 5 years are a staff grant with a later end date.
- **Reminders.** With a stored account contact (decision 30) the app e-mails it 60, 30 and 7 days before an included period or a contract ends, and again before the holding screen (section 6.5). Without one, only people who sign in see the banner, staff must contact the rest by hand from the list `org-licence list --ending 60d`, and no screen of that organisation is ever held: no notice, no hold. Such an organisation shows in the staff list of locked organisations with no notice.
- **Overdue invoices.** Stripe's retry rules do not apply to these customers. Staff end or extend the grant. The grant's end date is the only clock, and the holding screen follows it by the same fixed time as for everyone else.

Rejected: *put the included months into Stripe* as a free first year by coupon or a long trial. Stripe would say "free trial" to a customer who paid for hardware, and it needs a Stripe customer and billing details for people who owe nothing yet.

---

## 10. Security and rules

### 10.1 `AGENTS.md`, rule by rule

| Rule | How the design touches it | Kept, or changed |
|---|---|---|
| **§1** `tinnox_app` is the only running role | Unchanged | Kept |
| **§1 Grants to `tinnox_app`** | New tables only: `billing_account`, the notice record, and `licence_grant` limited to `stripe` rows by a guard. `EXECUTE` on the new functions. **Nothing** on `organization`, `site`, `membership`, `licence_code` | Kept. Each is a line in `packages/db/test/catalogue/grants.json` with its reason |
| **§1 Grants to `tinnox_definer`** | `INSERT` on `organization`, `site`, `membership`. Read of the token hash of `member_invite`. Read of two columns of `billing_account`. In phase 5: `licence_code`, and insert of a `code` grant | **Wider than today.** Each is used by named functions only |
| **§1** A new cross-organisation read in `sec.*` is "High until justified" | `signup_org_create` (does this identity have a membership? how many sign-ups today?), `invite_accept` (invitation by token hash), `invite_expire_overdue` (overdue invitations of every organisation), `billing_org_by_customer` (organisation of a Stripe customer id), `billing_sync_orgs` (who has a billing account), and in phase 5 `licence_code_redeem`. New in the second round: the daily notice job needs an ids-only list of organisations whose grants have ended or end soon. That is a seventh function, or a wider `billing_sync_orgs` | Each needs its reason in `packages/db/test/catalogue/sec-functions.ts`. The reasons are in sections 5, 8, 7.5 and 6.1 |
| **§1** Changed functions | The login-state function (two more fields, a longer life for sign-up). A new version beside the old one; the old one dropped a release later. `sec.pairing_claim` is **not** changed | Kept |
| **§1** "`tinnox_definer`'s access to `member_invite` is for provisioning only ... flag any other caller" | `sec.invite_accept` and `sec.invite_expire_overdue` are new callers, from the API | **Reversed.** `AGENTS.md` must be amended by its owner. Check AG-1.19 becomes an allow-list (section 8.6) |
| **§1** Guards keyed to TINNOX's login | The invitation guard also lets `tinnox_definer` fulfil and expire. The membership guard is untouched | **Changed**, by a new migration |
| **§1 Credentials** | Two Stripe secrets, API only. **No** AWS or Cognito credential in the API. No migrator credential moves. Staff tools hold no Stripe key | Kept |
| **§1 Hosts** | One new offline tool, `org-licence`, joins the list that connects as `tinnox_migrator` from a controlled computer | Amend the list |
| **§2** Tenant statements only on an organisation's own transaction | All new tenant writes are inside `changeOrg`, or after `enterOrg` in `changePreOrg`. No lock and no connection is held while we wait for Stripe | Kept |
| **§2** An organisation id only from `sec.ts` lookups | Three new lookups return one: the organisation just created; the organisation of an invitation token; the organisation of a Stripe customer id | Kept. The list of sources in `AGENTS.md` gains one phrase (section 5.5) |
| **§2** RES-05: no organisation id for a value the caller chose | Sign-up: the database chooses. Invitation: a 256-bit token only the invited person holds. **Webhook: the customer id comes from the message**, so the lookup runs only after the signature is checked, and the sync then checks that the customer's metadata at Stripe names the same organisation | **Needs the reviewer's judgment** for the webhook |
| **§2** Files that work before the organisation is known | Sign-up and acceptance run in `routes/auth.ts`, already on the list. The webhook file and the two daily jobs need entries with their reasons | New entries |
| **§2** Media, publications and player endpoints are tenant data | The manifest and heartbeat routes read the grants inside the read they already make, with the organisation of the device's credential. The holding manifest is worked out per screen, names no stored row, and its id cannot belong to another organisation (section 6.5) | Kept. The reviewer should confirm that no new grant is needed and that the heartbeat's "a publication of this display" check stays as strict for every other id |
| **§2** Another organisation's id answers 404; a 403 is decided before any lookup | Billing routes take no id; they act on the caller's own organisation. Token and webhook routes give one same answer for unknown, used and foreign values. Owner-only is decided by the existing role table. Licence refusals are not 403s. The origin refusal on `POST /api/join/start` is built in `apps/api/src/auth/` | Kept |
| **§3** Change and audit in one transaction | Every change above carries its audit row. Three functions write their own rows in SQL, as provisioning's expiry does | Kept. Using that form from the API is new and must pass the audit guard |
| **§3** Which events are audited | New actions: `org.create`, `site.create`, `entitlement.change` (sync, staff, code), `billing.account_create`, `billing.portal_open`, `billing.risk_flag`, `billing.webhook_rejected` (thinned). New forms of `membership.create` (sign-up, invitation). New reasons on `denied` rows for pairing, upload and publish refused by a licence. `security.csrf_rejected` from the new public route. `entitlement.notice_sent` (actor `system`; the kind of notice and the date it is about), written with each notice record. **No action for the start of a hold**: nothing is written, as when grace becomes locked | **Reviewer's call** on each new kind, as §3 says. The notice record is not a judgment call: it is a change to tenant state, so it is audited (section 6.5) |
| **§3** Routes that write no audit row give a reason from a closed list | Starting a sign-up or an invitation stores sign-in state only: the existing reason `login_state` fits. The notice job is audited, so it needs no reason either. So no new reason is needed. An earlier wording left the notice record unaudited; that would have needed a new exemption from Michael in the closed list (`packages/contracts/src/audit.ts:100-127`) | Kept |
| **§3** No content, secrets or tokens in audit rows | `entitlement.change` holds plan, screens, source, status and dates, before and after. **No Stripe ids** (the row scan may read them as tokens), no e-mail, no names | Kept |
| **§3** `audit_event` is append-only | Untouched | Kept |
| **§4** Migrations | New numbered files after 0025. A `-- Locks:` line where a table is altered (`organization`, `member_invite`, `login_state`: all small). `sec.*` definitions inside the definer role switch. No data statements inside that switch. An entry in `db/upgrade-tests.json` for each. No migration invents grants from existing data | Kept |
| **Third round: Google sign-in** (§2, the 403 rule; §3) | The second-step check becomes a rule per provider. It is still decided in the callback before any lookup, and a refused sign-in still ends at the sign-in page, not at a 403. A refusal still writes `auth.login` `denied` on its own (`auditStandalone`), as today. The provider's name in the `auth.login` detail is a new field of a closed type. No new source of an organisation id | Kept. Reviewer's call on the new detail field: a provider's name is not an address, a token or a secret |
| **Third round: one e-mail address, one way to sign in** (§1) | Decision 41, not decided. With (a): nothing in the database changes. A function in TINNOX's AWS account is outside these rules, but it is new infrastructure with a right to list the pool's users. With (b): `sec.signup_org_create` and `sec.invite_accept` take one more value and make one more cross-organisation read ("does any membership carry this fingerprint?"). `membership` gains a column with a unique rule, written only by those functions and by the staff tool. `tinnox_app` gets no new right | With (b): a new cross-organisation read, High until justified, and a change to DEC-35 |
| **§5** Frontend | New pages (sign-up, invitation, Billing, "no organisation yet", banners) join the route list and its accessibility scans. The screen list gains the status "Holding screen", and the locked banner gains a date. New role-dependent sentences (an Owner sees **Manage subscription**; an Admin sees "Ask an Owner to pay") are the kind §5 asks a reviewer to read | Kept |

### 10.2 Decisions touched or reversed

| Decision | Effect |
|---|---|
| **DEC-27** "No self-serve sign-up and no in-product invoicing" (`docs/decisions-2026-11.md:42`) | **Reversed** for sign-up, as DEC-35 already foresaw. Invoicing stays outside the product, in Stripe |
| **DEC-35** "people join through a portal invite request that TINNOX completes" (`:50`) | **Amended**: the invited person completes it. "The e-mail only on a pending invite" is amended if decision 30 adds one contact address per organisation. The holding screen now needs that address (section 6.5). If decision 41 is (b), it also needs a named exception for a keyed fingerprint of each member's address (section 4.9) |
| Roles record **D2 a** and **"Never D2 c"** | **Reversed** for the invitation link. Its stated risks are answered in sections 8.3 and 5.3 |
| Roles record **D6** (Owners invite Admins directly) | Revisited as the record asked. **Changed to its option b** (decision 24) |
| Roles record **D3 a** (no member e-mail stored) | Kept for members. One address per organisation is decision 30 |
| **DEC-44** e-mail not required; "TINNOX still creates every account"; memberships never found by e-mail (`:59`) | The middle part becomes untrue. The rest stays: the invitation check compares addresses at joining; it never looks a member up by address. The block of decision 39 refuses a second account for an address; it does not find a member by address either (section 4.9) |
| This note's own decision 2, "2FA required" | **Limited by Michael's decision 36.** It holds for people who sign in with e-mail and password. A person who signs in with Google is asked for no second step by us. Michael's acceptance of that, in his own words, is decision 40 (residual 20) |
| `docs/sso-design.md` section 6: no account linking, and "the project runs no Lambda" | **Linking stays turned down.** The rule of decision 39 blocks and never merges (section 4.9). "No Lambda" changes only if decision 41 is (a). Section 5 of that note, on the second factor of a federated sign-in, gains its first case that is not a customer's directory: Google, excused by name. Its owner should say so there |
| **DEC-13** data in Australia (`:28`) | **Needs a named exception** for billing data at Stripe (section 7.11). With a TINNOX sign-in address (decision 3, accepted for now), it also needs a named exception for a public certificate in a US region, and TINNOX's written reading that sign-in traffic through AWS's edge network is data passing through, not data stored abroad (section 4.8) |
| **DEC-15** vendor clouds | Stripe is reviewed under it |
| **DEC-16** back-office data may be abroad | The model for the DEC-13 exception |
| **DEC-25** tiers and prices (`:40`) | Built upon. "Managed" becomes "Custom". The user cap on Essential is dropped. Storage stays as built for now. Still Michael's approval |
| **DEC-26** a lapse locks publishing, never playback (`:41`) | **Changed by Michael's decision 5 (2026-12-16), then built.** DEC-26 is itself still a proposal, and its owner must amend it; this note does not. What changes: DEC-26 says the player keeps playing in every state, and names a holding slate only in `expired`, 90 days after suspension, chosen by the customer. New: a lapse still locks publishing first, and playback goes on for a fixed time after the lock (proposed: 30 days). Then each screen shows TINNOX's own plain holding screen until a plan is chosen. "Never playback" is no longer true. "Grace shows a banner in the portal only, never on the screen" stays true. Three more stated differences, as in the first round. The six states become grants plus a worked-out state. Grace by card is Stripe's retry window (recommended 3 weeks), not 30 days. A locked organisation may still clear an emergency message, and decision 7 says whether it may send one: the spec's `suspended` state is "portal read-only" (`docs/tinnox-mvp-spec.md:480`), so that is a widening and is put to Michael |
| **DEC-23** plan and route capabilities | The entitlement service is the "one service" it describes |
| **DEC-36** the browser player is not for unattended sites (`:51`) | Kept. It is why a self-serve customer needs a TINNOX player (decision 27) |
| **DEC-40** emergency messages | Decision 7 adds a rule for a locked organisation. A message shows above the holding screen. The holding screen does not use the emergency channel, which DEC-40 keeps for the customer |
| Spec section 20.4 (`docs/tinnox-mvp-spec.md:470-483`) | **To be rewritten by its owner.** Its sentence "Nothing is ever shown on the public screen because of a licence state" becomes untrue 30 days after the lock. The `expired` row's "customer-chosen holding slate" becomes TINNOX's plain one, and earlier |
| **ENT-01** (`docs/acceptance-tests.md:220`) | **To be rewritten by its owner.** Its title says "nothing on the public screen". Steps 1 to 4 stay true for grace and for the first 30 days of the lock: no overlay, watermark, flashing image or blank frame. Step 5 moves from 90 days to 30 and expects the plain holding screen, not "the last publication or the customer's chosen holding slate". Three steps are new: a notice must have been sent first; paying brings the screen back with no pairing and no new publish; a screen that is offline through the date keeps its content until it reconnects. Section 13.2, test A8, is the proposed wording |
| `docs/player-protocol-v1.md` sections 5 and 8 | **To be extended by its owner**, inside protocol version 1: the manifest route may answer with a holding manifest of version 3 whose id is not a stored publication, and the heartbeat accepts that id. No new manifest version |
| Backlog item A3, "which identity provider" (`docs/implementation-backlog.md:30`) | **Answered by Michael's decision 1**: Cognito. Its owner can close it |
| **DEC-49** web pages by written request | Kept as built |
| **DEC-42** playback history per plan "when plans exist" | Becomes possible. Not in the first phases |
| `infra/aws/identity.yml:81-83`, `:87-91`, `:102-104`, `:161-163` | Self-registration on. Password recovery by e-mail. SES sender. The app may read `email` |
| `infra/aws/identity.yml:84-86`, `:106-116`, `:140` | For passkeys, after trial T6: the passkey settings and the client's choice sign-in, which the comment at `:140` rules out today (section 4.6). For a TINNOX sign-in address: a TINNOX address on the pool, beside Amazon's on the test pool and in place of it on the production pool if trial T17 allows (section 4.8), and the comment at `:106-108` reworded (section 4.8). `:127` changes in phase 4: Google joins the client's list of providers (decision 36; section 4.7) |
| Spec sections 7.1 and 20; assumption A2; backlog Epic N; `docs/portal-v2/stage-c.md` sections 6.5, 6.7, 8.2 | To be amended once the decisions are made |

### 10.3 Controls and existing residuals

| Item | Effect |
|---|---|
| **B1** (identity) | Self-registration and self-service password reset on. The app reads the e-mail address at joining. With passkeys on, the API accepts a passkey sign-in on the strength of two pool settings and one switch on the person, none of which it can see in the token; `infra/aws/verify-identity.sh` gains a check for each pool setting (section 4.6). The wider list of accepted methods is for local sign-ins only: before any outside provider is added, the API must read the provider and keep `mfa` alone for the rest. **B1's recovery leans on a cut-off and a newer sign-in. A passkey gives a newer sign-in, so a cut-off does not put out someone who added a passkey** (section 4.4; residual 19). **Google sign-in, in the first version by Michael's decision 36, weakens this control for the people who use it.** Their second step is Google's, if they have one, and the API cannot see it (residual 20). B1's recovery by a cut-off and a newer sign-in may not work for them either (residual 21). B1's wording is amended by its owner before phase 4 goes live |
| **B2** (sessions, cross-site protection) | No new kind of session. One new public browser route with its own same-origin check. `tests/integration/session-csrf.test.ts` must class each new public route; the webhook needs a new class, "signed by a third party" |
| **B7** (no unreviewed outbound calls) | One new reviewed destination |
| **B9** no cross-origin access to the operator API | **Unchanged.** No CORS is added anywhere. One exact-bytes reader on one route |
| **B3** (production refuses unsafe settings) | New start-up rules for the Stripe keys |
| **B10** (secret scanning) | Stripe key patterns added to the scan |
| **P5** provider review | Due for Stripe and SES before launch |
| **S9** "Memberships come only from TINNOX's `provision-member`" (`docs/security/control-matrix.md:80`) | **Reworded.** Memberships also come from `sec.signup_org_create` and `sec.invite_accept` |
| **SCR-24** no fresh sign-in before Owner actions, "To be done before the first external customer" (`docs/security/controls.json:856`) | **Now due**, as its own launch gate (section 11.2). Opening the portal and promoting a person to Admin both use it once it exists. It depends on how Cognito handles a forced fresh sign-in, which trial T1 settles. For a person who signs in with Google a forced fresh sign-in may mean nothing, because Google does not offer one (residual 21; trial T19) |
| **SCR-26, SCR-27** routine staff use of the powerful database users | **Shrink**: daily invitation work ends. Staff tools remain for grants and recovery. Reword both |
| **SCR-29** a removed member's attempt is only an anonymous event | Unchanged. The "no organisation yet" page stays general |
| **RES-114** the alert loop does not run in production until a mail host is listed | Closed by phase 2 |
| **RES-119** what a taken-over Admin or Owner can do with emergency messages | Unchanged, and the reason for sections 4.4 and 8.3 |
| The weekly check of removed members against enabled Cognito accounts | No longer a security control: anyone may hold an account, and an account with no membership can do nothing. Keep as tidying |
| Threat model | New actors and threats to write up: public sign-up, a webhook from an outside party, card testing, invitation abuse, probing for accounts, blocking an address, licence tampering, a stolen mailbox, a passkey added by someone who got into an account once (it outlives a password change, an authenticator reset and "Sign out everywhere"), an outside sign-in provider that reports a passkey-style method for a one-step sign-in, an Owner or Admin whose Google account has no second step, and a second account made on a member's address through the other way to sign in. None exists there today |

### 10.4 New residuals to write (each needs an owner and a review date)

| # | Risk | Why accept it |
|---|---|---|
| 1 | The sign-up page reveals that an e-mail address has an account. It never reveals which organisation. The refusal of a second way to sign in on the same address reveals the same thing (section 4.9) | Fixed by Cognito's design unless usernames are used. Rate-limited |
| 2 | Billing contact and payment data are held by Stripe outside Australia. Webhook messages carry them through the API, which stores none | Decision 12. Paying by invoice avoids it |
| 3 | **A hijacked API could plant an Editor in any organisation, create empty organisations up to the daily ceiling, and change `stripe` grants** | Decision 26. The member cannot be hidden: the function writes the audit row. The daily sync puts `stripe` grants back. It could not write staff or code grants |
| 4 | A mistyped invitation address that belongs to a real person lets that person join as Editor or Viewer | Section 8.3. The inviter sees it at once and can remove them |
| 5 | A customer who stops paying keeps the last content on screen for the days between the lock and the holding screen (proposed: 30), and for as long as no notice can be sent: an organisation with no contact address, or with mail that keeps failing, is never held. Before Michael's decision 5 this was "until the data is deleted" for everyone | Decision 5. The days are there so that no screen changes without warning. The staff list shows every locked organisation that has no first notice, so a person can follow it up |
| 6 | A customer can pay for one licence and leave parked screens showing old content with no end date | **Closed if decision 6 is (d)**: a parked screen is held 30 days after its own notice. It stays as written only if Michael keeps option (b) |
| 7 | Rate limits are per address and in memory. The daily sign-up ceiling fails closed | Decision 33. Billing calls are counted per organisation in the database |
| 8 | Our rows are a copy of Stripe. If Stripe cannot be reached, the copy can be up to a day old | It fails in the customer's favour: a grant is not ended until Stripe says so |
| 9 | A lost authenticator needs staff and a three-day wait | Section 4.4. A passkey kept in Apple's or Google's password manager would make it rarer. Passkeys are not in the first version |
| 10 | Two claims a few seconds apart can pass on the last licence | The extra screen is parked and receives nothing |
| 11 | An unconfirmed sign-up can block the real owner of an address until it is cleaned up | Pending trial T2 and the clean-up job |
| 12 | A failed top-up charge can, after three weeks, end the whole subscription | Pending trial T9. Replaced by our own page in phase 6 |
| 13 | An overseas payer is charged GST until staff act on the flag | Section 2.7. The terms say Australia only |
| 14 | One organisation per person strands a removed person, or one who signed up by mistake, until staff act | Decision 25. Counted |
| 15 | A screen that is offline when the hold starts keeps playing old content until it is next online. A held screen that goes offline keeps the holding screen after payment until it is next online. A player older than `player-web/0.3.0` never shows the holding screen | Section 6.5. A player that cannot reach the server cannot be told anything. It gets nothing new meanwhile |
| 16 | With passkeys on, the API accepts a passkey sign-in without seeing proof that the device checked the person. It trusts two pool settings and one switch on the person. That trust holds for the pool's own accounts only: an outside sign-in provider can report the same method values, and Cognito passes them on unchecked | Section 4.6. `infra/aws/verify-identity.sh` checks both pool settings. No outside provider is allowed today (`infra/aws/identity.yml:127`), and the API must read the provider before one is added. Google is added in phase 4, before any passkey, and the API reads the provider from then on (section 4.7). Pending trial T6 |
| 17 | With a TINNOX sign-in address (decision 3, accepted for now): a person who signs in from overseas has their connection opened at an AWS edge overseas before it reaches Sydney, and a public certificate sits in a US region | Section 4.8. Nothing is stored abroad as far as AWS's pages say; where the edges are is unverified. Needs TINNOX's written reading of DEC-13 |
| 18 | The warning before a holding screen goes to one contact address. If nobody reads that mailbox, the customer learns from the banner, or from the screen | Section 6.5. The banner shows the date to every member from the day of the lock, and staff see the list a week ahead |
| 19 | With passkeys on: someone who gets into an account once can add a passkey. A password change, an authenticator reset, "Sign out everywhere" and the incident scripts do not put them out afterwards, and as far as AWS's pages show nobody can delete the passkey. Staff can disable the account, and may be able to switch the passkey off for that person (**unverified**) | Section 4.4. Passkeys are not switched on until trial T6 has shown a working way to take a passkey away (decision 38). If there is none, passkeys stay off, or Michael accepts this in writing. Its owner would be whoever owns control B1 |
| 20 | **A person who signs in with Google is asked for no second step by us, and the app sees no proof of one.** Their protection is whatever their Google account has, and many Google accounts have a password only. Whoever takes over such an account can change every screen of that organisation and, as an Owner or Admin, send an emergency message. "The second step is required" then holds only for people who sign in with e-mail and password | **Not accepted yet.** Google sign-in in the first version is Michael's decision 36. He was told of this gap twice and has not accepted it in his own words. That is decision 40, and it is needed before phase 4 goes live. If he accepts it: the owner would be whoever owns control B1, and the review date is the day a second step of our own after Google is planned (section 4.7, option D) |
| 21 | For a person who signs in with Google, "Sign out everywhere", a removal, a demotion and the incident scripts may not do what they promise. They rely on a forced fresh sign-in, and Google does not offer one. Either the person is let back in without being asked anything, or they are stuck at "could not sign you in again". Which of the two is **unverified**. Signing out of the app also leaves the browser signed in to Google | Section 4.7, row 9. Pending trial T19. The cut-off still ends the CMS sessions. If the trial shows the person is let straight back in, the staff step to put someone out must also disable their profile at Cognito |
| 22 | One e-mail address, one way to sign in. A person cannot change their way by themselves, and a person who loses their Google account needs staff. Staff need a command that moves a membership to another identity, and it does not exist. The block also has gaps that depend on how it is built: two sign-ups at the same moment, or a second profile that exists at Cognito and can join nothing | Michael's decision 39. Blocking is safer than merging (section 4.9). How it is built is decision 41, after trials T20 and T21 |

### 10.5 What each new route and table must pass

**Each new route**

1. An audit statement, or the API will not start: `ROUTE_PERMISSIONS` for signed-in routes, `OTHER_ROUTE_AUDIT` for the rest (`apps/api/src/route-audit.ts:111-162`).
2. A class in the test that lists routes without a session (`tests/integration/session-csrf.test.ts`).
3. A case in `tests/integration/cross-org.test.ts`, or the stated reason it takes no id. The webhook takes an id in its body; `AGENTS.md` asks a reviewer to look hard at that kind of case.
4. A row in the roles test for signed-in routes (`billing.manage`: Owner only).
5. A case per new audit action in `tests/integration/audit-failure.test.ts`.
6. A strict input schema in `packages/contracts`. A size limit. The webhook checks only the three fields it reads, after the signature.
7. Its own rate limit. Sign-up start: per address, low. Webhook: high, because all of Stripe arrives from a few addresses. Billing routes: counted per organisation in the database.
8. No 403 built outside `apps/api/src/auth/`.

| Route | Kind | Audit | Organisation from |
|---|---|---|---|
| `POST /api/join/start` | Public, from our own pages only | None on success (`login_state`). Guard action `security.csrf_rejected` on an origin refusal, written unscoped with an anonymous actor, as sign-out lists today (`apps/api/src/route-audit.ts:130`) | None |
| `GET /api/auth/callback` (exists) | Public | `auth.login`; now also `org.create`, `site.create`, `membership.create` | The membership; or the organisation `sec.signup_org_create` has just made; or the invitation row |
| `POST /api/billing/checkout-session` | Signed in, `billing.manage` | `billing.account_create` the first time; `entitlement.change` if its sync finds one | Session |
| `POST /api/billing/portal-session` | Signed in, `billing.manage` | `billing.portal_open`, actor the Owner | Session |
| `POST /api/billing/sync` | Signed in, `billing.manage` | `entitlement.change`, actor `system`, when something changed | Session |
| `POST /api/billing/redeem` (phase 5) | Signed in, `billing.manage` | `entitlement.change`, written by the function | Session |
| `POST /api/stripe/webhook` | Signed by Stripe | `entitlement.change`, `billing.risk_flag`; refusals `billing.webhook_rejected` | `sec.billing_org_by_customer` |
| Daily jobs: billing sync, invitation expiry | Inside the API | `entitlement.change`; `invite.cancel` with reason `expired`, written by the function | `sec.billing_sync_orgs`; none for expiry |
| Daily job: service notices (lapse, holding screen, end of an included period, deletion; and a parked screen if decision 6 is (d)) | Inside the API | `entitlement.notice_sent`, actor `system`, in the same transaction as each notice record. The record is written only after the mail server accepted the message (section 6.1) | An ids-only `sec.*` list, then each organisation's own transaction |
| Changed: `GET /player/manifest`, the player heartbeat | Device credential | None new. The manifest route only reads. A report that names the holding id is stored as "nothing" | The device credential, as today |
| Changed: pairing claim, publish, push, upload, invite, alert address, emergency trigger, session | Signed in | As today, with the new `denied` reasons | Session |

**Each new table or function**

9. The catalogue test: owner, forced row-level security, every grant in `grants.json`, every function in `sec-functions.ts` with its return type and reason. The changed AG-1.19 allow-list.
10. `npm run check:migrations`: numbering, the locks line, the upgrade-test entry.
11. No change to `audit_event` grants or triggers.

**New configuration, outside calls, pages and documents**

12. New settings in the API's settings schema. The production-refusal test.
13. The two outbound checks, with the reviewed override for the one Stripe file.
14. The secret scan. A runbook line for each secret.
15. Portal pages in the route list with their accessibility scans. Network calls only through the allowed files. The page security rules unchanged.
16. `npm run check:docs`, `check:controls`, `check:shortcuts`. Each new residual has an owner and a date.

---

## 11. A phased build plan

### 11.1 The phases

Each phase can ship by itself and is useful by itself. Later phases need earlier ones. A decision is needed "before the phase that needs it", not before any code: phase 1 can start without a Stripe account.

| Phase | What is built | Useful alone because | Needs first |
|---|---|---|---|
| **0. Decide and provision** (no product code) | The pool decisions, then the production pool. Decisions 1 and 2 were made on 16 December. Decision 3, the sign-in address, is accepted for now as a TINNOX address: it is set up on the test pool first (trial T17) and then on the production pool before any person uses it. A Stripe account for the right legal entity, with ABN, bank account and a business website. A Google Cloud project that TINNOX owns, for the Google sign-in set-up. The trials of section 13. The Google trial T19 and the two trials of the duplicate block, T20 and T21, are now among the first, because phase 4 waits for them. The long passkey trial T6 no longer holds up the first version. The lawyer's list (11.3) started | The pool is created right, once. The address never has to change under Google sign-in or a passkey | Decisions 1 and 2: **done**. Decision 3: accepted for now. It must be final before Google sign-in is registered against the address (phase 4), and best before CMS-37 gives the production pool its address |
| **1. Licences written by staff, and enforced.** No money, no outside service | The `licence_grant` table and its guard. The plan catalogue and limits profiles. `entitlementOf` and the entitlement service. The licence check at the pairing claim. Parked screens. The publish, upload and invitation locks. The summary in `GET /api/session`. Banners and "3 of 5 in use". A read-only Billing page. The `org-licence` tool. `org-create` writes a first grant. **The holding screen's code**: the branch in the player's manifest and heartbeat routes, and the "Holding screen" status. It does nothing yet, because no notice can be sent before phase 2 | TINNOX can sell hardware with included months and custom deals with a real end date and a real screen limit. The lapse rule, DEC-26 as changed by decision 5, is finally built. This is most of the repo's planned items N1 to N3 | Decisions 4 to 9 and 37. Decision 5 is made, and the others are accepted for now, which is enough to start. DEC-26, the spec's section 20.4 and ENT-01 amended by their owner |
| **2. E-mail works** | SES in Sydney, reviewed and out of its sandbox. The DNS records. Cognito's mail through SES. Self-service password reset. The alert e-mails that already exist start working in production. **One contact address per organisation** (staff give it when they create an organisation; sign-up fills it from phase 5), **the notice record and the daily notice job**. From the day phases 1 and 2 are both live, the holding screen works | Forgotten passwords stop being support requests. Alerts work. A customer is warned before an included period ends and before a screen is held. It is also a gate the repo already sets before the first external customer | The production pool. CMS-35. Decisions 10 and 11, and now decision 30 (all accepted for now). Can run beside phase 1, except the notice job, which needs phase 1's grant table |
| **3. Card payment for organisations that staff set up.** **The smallest phase that takes money safely** | The Stripe review and the DEC-13 answer. The two secrets. The one Stripe file. One product and two prices, the tax rate and every portal setting, by script. `billing_account`. Checkout with the deferred start. The webhook. The sync, its version check and its daily job. The risk flag. The Customer Portal. The Billing page for Owners. `billing.manage`. The runbook | A pilot or hardware customer can pay by card when their included period ends, add screens and cancel, with no staff | Phase 1. Decisions 12 to 22: accepted for now, and 12, 13 and 15 must be final first (section 12). A public site: this is stage 1 of the selling site, which is being built now (section 3.1). For real money the site must also show the terms, the refund policy and a privacy statement that names Stripe. Those are its legal pages, and they are unpublished until the lawyer's text is in. The Stripe account live |
| **4. Invitations without TINNOX, and Google sign-in** | Self-registration switched on, with the WAF rate limit and the clean-up of unconfirmed accounts. The sign-in-state change and `POST /api/join/start`. The callback's invitation branch. `sec.invite_accept` and `sec.invite_expire_overdue`. The token and the e-mail. The invitation page. The guard change and the AG-1.19 change. Editor and Viewer only. The stored sign-in token dropped for Cognito. The Users page wording ("Waiting for TINNOX" goes). **Google sign-in (Michael's decision 36; section 4.7):** Google as a provider on the pool; the API reads which provider signed the person in; the second-step check becomes a rule per provider; the invitation rule widens to "local, or Google with `email_verified` true"; the block for "one e-mail address, one way to sign in", built the way decision 41 settles; the staff command that moves a membership to another identity. **Passkeys are not in this phase.** Michael decided on 16 December that the first version has the authenticator app only (decisions 2 and 38). They are in phase 6 | Existing customers add staff in minutes. An invited person can join with a Google account. TINNOX's daily queue ends. An account with no invitation still reaches nothing | Phases 1 and 2. Decisions 23 to 26 (accepted for now). Decision 3 final, and the TINNOX sign-in address live (trial T17). Trial T19 passed. Decision 41 settled, after trials T20 and T21. **Decision 40: Michael's acceptance of residual 20, in his own words, before this phase goes live.** Google's check of our name asked for; it needs the public site's home page and privacy policy (section 4.7, row 8). Can be built beside phase 3 |
| **5. Public sign-up and the selling site.** **The day the product is open** | The sign-up form. `sec.signup_org_create` with the ceiling. The "no organisation yet" page. The `setup` state with sample media. Licence codes (`licence_code`, the redeem function, the box on the Billing page). The sign-up form fills in the account contact e-mail, which phase 2 added. **"Continue with Google" on the sign-up path:** `sec.signup_org_create` takes a person who signed in with Google, and their Google address as the contact address. **The organisation deletion tool and its procedure.** The staff list of unpaid organisations. Stage 2 of the selling site: pricing, calculator, "Get started", supported players and how to order one, terms, refund policy and privacy statement | Anyone can sign up, pay and start | Phases 1 to 4 in production. From phase 4 in particular: Google sign-in live and proven with invited people, the rule per provider, the duplicate block, and the command that moves a membership. Decisions 27 to 34 (accepted for now). A player a stranger can order, with a production image. The gates of 11.2. The lawyer's list done |
| **6. Comfort, and the second plan** (any order, each small) | Our own "change screens" page. Professional as a second self-serve plan, with the plan switch. An invitation reminder. Stripe-invoiced subscriptions for Custom customers, with their own design. A player in Checkout. Promotion codes. Bank debit. Passkeys, once trial T6 has passed with its conditions (decision 38). A passkey step of our own after Google sign-in, which would give every person a second step again; Apple sign-in could be added with it (section 4.7, option D). Apple or Microsoft sign-in by themselves are not planned. A faster return from the holding screen, if the second download hurts (section 6.5). Authenticator reset at an Owner's request. A billing role. "One active organisation per person" | | Each has its own small decision |
| **7. The trial** (deferred by Michael) | Section 6.6, option A or B | | Decision 35 |

**Why phase 3 is the smallest that takes money safely.** It contains everything that touches money and nothing else. Only signed-in Owners of organisations that staff created can reach it. There is no public sign-up yet, so no robots, no card testing by strangers and no new identity risk while the money path proves itself. Taking money in any smaller step would mean a payment with no enforced licence behind it (so phase 1 comes first), or a payment with no webhook and no daily check (which is not production-ready). It can be proved end to end in the test environment with a Stripe sandbox before production exists.

What a review took **out** of phase 3 to keep it small: a second plan and the plan switch; Stripe-invoiced custom deals and a tool to link them; a second permission key and a separate read route; an on/off setting. What stayed in, against the same review's advice, is in section 14.

**The order of phases 4 and 5.** Invitations come first. A new customer whose first invitation "waits for TINNOX" gets a poor first day, and the queue would grow with every sign-up. Both phases share the same new machinery in the sign-in callback, so the second is smaller whichever goes first (decision 34). Google sign-in is in phase 4, so it is proven with invited people before a stranger can sign up with it.

### 11.2 The repo's own launch gates, by phase

The deployment plan already lists what must be true "before the first external customer" (stage 1) and "before an uptime promise" (stage 2) (`docs/deployment-plan-2026-11-24.md:235-254`). The first draft of this design named almost none of them.

| Phase | Where it can go live | Gates from the repo that must be closed first |
|---|---|---|
| 1 | Test now. Production when it exists (CMS-37) | None beyond CMS-37. The holding screen's code needs trial T18 on real players first |
| 2 | Production | It **is** a stage 1 gate: "E-mail through a reviewed Australian endpoint (CMS-35, CMS-27)" |
| 3, real money | Production, stage 1, for supervised customers | Backups in Melbourne and a restore drill. Central logs and paging. The 16-item checklist, which includes the privacy statement, the provider review (Stripe and SES) and the customer terms. SCR-24, the fresh sign-in before Owner actions. Phase 2 |
| 4 | Production, stage 1 | The same. A WAF rate limit on the sign-in pages. **Michael's acceptance of residual 20 in his own words (decision 40).** Control B1 reworded by its owner. Trial T19 passed. The privacy statement says what Google sign-in does |
| 5 | Production. Stage 1 with limits accepted in writing, or stage 2 (decision 33) | Everything above. **The independent penetration test, run after the phase 3 to 5 code exists**, so it covers sign-up, the webhook and invitations (the plan's own estimate is A$8,000 to A$20,000, `:232`). **Organisation deletion designed and tested** (checklist item 13, "deferred" today). A purge path for departed customers. The load test. A production player image: today's image has the test environment's address built in (`infra/player-image/recipe/config/tinnox-common.yaml:56`) |

If supervised pilot customers start before phase 5, the repo's gate asks for a penetration test before them too. Running it once, late, is cheaper. Running it twice is safer. That is Michael's call, with decision 33.

### 11.3 A list for the lawyer (not legal advice)

The standard terms already need review under the unfair contract terms rules (`docs/open-questions.md:140`). Opening the product adds these.

1. The terms: auto-renewal, price changes, what "locked" and "parked" mean, deletion and its notice, refunds, "Australia only".
2. **The new subscription law.** Treasury's release of 2 July 2026 says the Competition and Consumer Amendment (Unfair Trading Practices) Bill 2026 has passed and that "unfair trading practices and subscription traps will be banned from 1 July 2027" (https://ministers.treasury.gov.au/ministers/andrew-leigh-2025/media-releases/unfair-trading-tricks-and-traps-be-banned). The release does not list the duties. Ask: what must be shown before payment; which renewal and price-change notices must be sent, and whether Stripe's e-mails are enough when the CMS stores no customer address; and whether cancelling in Stripe's portal after a fresh sign-in is "simple" enough.
3. Consumer guarantees. Selling "to businesses only" may not remove them for small purchases. The refund wording of decision 18 needs the same look.
4. Whether the GST-inclusive total is shown prominently enough on the price page.
5. A collection notice on the sign-up page itself, which asks for the organisation's name while Cognito collects the e-mail.
6. TINNOX's legal name, ABN and contact details on the selling site.
7. The supported-players statement, so nobody buys a plan they cannot use.
8. Whether invitations and service notices are commercial messages under the Spam Act.
9. Whether billing data at Stripe is a disclosure overseas under the privacy principles.
10. Whether a document without the "Tax Invoice" heading is acceptable for a buyer with no ABN (with the accountant).
11. **The holding screen.** Whether "a fixed number of days after the lock, with a warning e-mail to one contact address, two reminders and a banner" is fair notice under the unfair contract terms rules and the 2027 subscription law. The terms must say what "held" means, next to "locked" and "parked".
12. **A holding screen on hardware the customer owns.** A customer who bought TINNOX screens with months included owns the player. The sale paperwork must say in plain words what the screens show when the included months end and nothing is paid.
13. With a TINNOX sign-in address (decision 3, accepted for now): whether sign-in traffic that passes through an AWS edge overseas, for a person who is overseas, is a disclosure under the privacy principles. **Google sign-in is in the first version (decision 36):** the privacy wording for it. A person who uses it is sent to Google's page, and their address comes into our pool from Google.
14. What TINNOX may say about two-step sign-in on its selling pages and in its terms, now that a person who signs in with Google is asked for none by us.

### 11.4 The first building step, and who builds what (PROPOSED)

Michael asked on 2026-12-16 which comes first: sign-up, sign-in or payment. The answer given to him, which he did not dispute: none of those three. **Phase 1 comes first**: licences set by staff and enforced, with the holding screen's code.

- It needs nothing from outside: no Stripe account, no e-mail service and no change to the sign-in pool.
- It is what a payment switches on. A payment with no enforced licence behind it buys nothing.

After it, in the order of section 11.1: e-mail (phase 2), card payment for organisations that staff set up (phase 3), invitations with Google sign-in (phase 4), public sign-up (phase 5). Phase 2 can run beside phase 1, and phase 4 beside phase 3.

**Which model builds which piece of phase 1.** A proposal, not a decision.

| Model | Pieces of phase 1 |
|---|---|
| Fable 5.2 | The build spec. The migration and row-level security. The licence check at the pairing claim. The holding screen in the player routes. Every review |
| Opus 5.5 | The pure state function (`entitlementOf`) and its tests. The locks and the session summary. The staff tool (`org-licence`) |
| Sonnet | Document updates |

What phase 1 still waits for is in sections 11.1 and 11.2: the amendments to DEC-26, the spec's section 20.4 and ENT-01 by their owner, and trial T18 before the holding screen's code meets a real player. Decisions 4 to 9 and 37 are accepted for now, which is enough to write the build spec.

---

## 12. Decisions for Michael

Each has the options, a recommendation and one line of why. They are grouped by when they are needed. The last column names the rule or record each one touches, for the engineers.

**Where things stand on 16 December 2026, after the third round.**

| Mark | What it means | Which decisions |
|---|---|---|
| **DECIDED by Michael** | His own words are quoted beside it | 1, 2, 5, 36 and 39, and the timing part of 38 |
| **Accepted for now** | He said: "I accept other decisions for now". The recommendation is what the build plans on. It is not final and can still change | 3, 4, 6 to 35, 37, and the rest of 38 |
| **Open** | No answer yet | 40 and 41 |

The numbers of earlier decisions have not changed. Decisions 36 to 38, from the second round, are in group H. The third round added 39 to 41, in group I at the end. A review of the second round changed the wording of decisions 6, 36, 37 and 38, and no answer of Michael's. After the tables come the things only Michael can supply, and a list of the answers that must still be made final, with the phase that waits for each.

**A. Before the production sign-in pool is created. Decisions 1 and 2 are made. Decision 3 is accepted for now.**

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 1 | Sign-in service and sign-in name | (a) Cognito, with e-mail as the sign-in name; accept that sign-up says "this address is registered". (b) A separate username, which hides that | **DECIDED by Michael, 2026-12-16: (a).** On Cognito as the production sign-in service: "confirm". On the sign-in name: "email is fine, also, can we let them use their social account such as google, apple id etc to do the sign up?" The second half of that answer is a question, not a decision. It is decision 36 | It is built and tested, and it is what people expect; the message names no organisation. The sign-in name can never be changed on the pool | Backlog A3; `identity.yml:69-71` |
| 2 | The second step at sign-in | (a) Authenticator app, required for everyone, as today. (b) Authenticator app **or** a passkey. (c) Optional for self-serve customers | **DECIDED by Michael, 2026-12-16:** "2FA required, we should support both authenticator and passkey if feasible". So (c) is out, and (b) is the aim. **Is it feasible? By AWS's pages, yes** (section 4.6). It is not promised until trial T6 passes, because some things are unproven. The main ones: what the sign-in token says; whether a person with a passkey and no authenticator app could be reached through a stolen mailbox; and how a passkey is taken away from someone who should not have it. The authenticator app is required from the first day. When the passkey is switched on is decision 38. **Also DECIDED by Michael, 2026-12-16, in the third round:** he asked "are you suggesting auth app for 2FA only? if so, okay." The answer given to him was yes: the authenticator app only at launch, and passkeys later, once the test shows a working way to remove one. So at launch the second step is the authenticator app only. Passkeys are not in the first version. They wait for trial T6 and its conditions. His first answer stands as the aim. **One limit, from decision 36:** this rule covers people who sign in with e-mail and password. A person who signs in with Google is asked for no second step by us (decision 40) | These accounts control public screens. A passkey is quicker than a code and ends most lost-phone calls. It replaces the password and the code together; it is never added after the password | `identity.yml:84-86`, `:140`; control B1; `OIDC_MFA_AMR_VALUES` |
| 3 | The sign-in pages' address | (a) Amazon's address, for good. (b) A TINNOX address, `auth.tinnox-one.com.au`, from the start. (c) Amazon's address now and a TINNOX one later | **Accepted for now by Michael, 2026-12-16: (b), a TINNOX address from the start. Not final.** Asked whether he accepted "a TINNOX sign-in address from the start, no social sign-in at launch, and the holding-screen details as proposed", he chose Google sign-in for the middle one (decision 36) and said of the rest: "I accept other decisions for now". It must be made final before Google sign-in is registered against the address in phase 4. **How it got here.** Michael asked on 2026-12-16: "if we make it tinnox one now, does it introduce extra cost? how much?" **The answer (section 4.8):** nothing extra each month. The whole sign-in service costs about US$6 to US$9 a month (A$9 to A$13) with either address. Once: half a day to a day of engineering (roughly A$400 to A$1,200 at an assumed hourly rate) and about 30 minutes of Michael's time at the DNS provider. **Changing later costs more:** every passkey is made again, every single sign-on customer's IT team changes a setting, and saved passwords are not filled in on the new address. **Recommendation, changed from the first round: (b).** (a) is a real choice. (c) is the one to avoid. Passkeys do not force (b); they force this to be answered before passkeys are switched on. With (b), passkeys work on the TINNOX address only, and Amazon's address comes off the production pool once the test shows that is safe. With (b), two things go on record under DEC-13: a public certificate in a US region, and sign-in traffic passing through AWS's edge network | The first round set (b) aside for a US-region certificate and CloudFront. The project already has such a certificate, and the monthly cost is nil. A passkey is tied to the address, and Amazon's shared address is easy to imitate | `identity.yml:106-116`; DEC-13; `docs/sso-design.md` section 1 |

**B. Before phase 1 (licences).**

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 4 | What uses up a licence | (a) A connected screen, counted when the pairing code is typed. (b) Any screen record. (c) Count automatically and bill for it | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | The customer controls the bill and gets the refusal while at the keyboard | Spec 20.6 |
| 5 | What a lapse does | (a) Never touch a screen. (b) As first written: a notice on the screen after some weeks, like OptiSigns. As put to Michael on 16 December: "a fixed time after the lock (say 30 days, with e-mail warnings), screens switch to a neutral holding screen; paying brings them back" | **DECIDED by Michael, 2026-12-16: (b).** He asked: "I think we should cut the support, right?" Offered the wording in the options column, he answered: "b is good". The first round recommended (a). **Not decided:** the number of days ("say 30 days" was an example), the words on the screen, and whether the same rule covers parked screens and hardware customers. Those are decisions 6 and 37 | A customer who stops paying should not keep free signage until the data is deleted. The kind parts stay: no bill on a screen, no flash, no sudden blank, warnings first, and paying brings screens back with nothing to pair again. It changes the repo's proposed DEC-26 and its test ENT-01 (section 10.2) | DEC-26; ENT-01; spec 20.4; `docs/player-protocol-v1.md` |
| 6 | More screens connected than licences | (a) All publishing stops until it fits. (b) The screens connected first stay licensed; the rest are parked, with no end date. (c) Withdrawn: as (b), and a parked screen is disconnected after 90 days. (d) New: as (b), and a parked screen shows the holding screen after the same number of days as decision 37. The days are counted for each screen by itself, from a warning e-mail about that screen. This needs one stored record for each parked screen (section 6.5) | **(d).** Changed from (b) in the second round. Michael's answer to decision 5 was about an unpaid organisation, so this is not covered by it. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | (a) punishes the whole organisation for one screen. (b) alone lets one paid licence keep many screens showing old content for ever. (c) would show a pairing code on a public screen, and paying could not undo it without a visit. (d) uses the tool decision 5 already brings | DEC-26 |
| 7 | Emergency messages from a locked organisation | Clearing always works. Sending: (a) refused. (b) Only the highest severity, a few a day, and staff are told. (c) No limit | (b). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | (c) is a free text sign for a non-payer; (a) stops a school warning people of a fire. A message shows above the holding screen, so (b) still works when screens are held | DEC-26; DEC-40 |
| 8 | Tiers at launch | (a) Essential and Professional self-serve, and Custom. (b) One self-serve plan, Essential, and Custom; Professional when it has three built extras. (c) Three self-serve plans like Yodeck | (b). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Professional has two real extras today and one still needs staff approval; a second plan costs real work | DEC-25 |
| 9 | How long a locked organisation's data is kept | 90 days locked, then an e-mailed notice, then at least 90 more days. Or other periods | As stated. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | It is the repo's proposal; the notice is the record that deletion was fair. The holding screen comes in between, a fixed time after the lock (decisions 5 and 37). It deletes nothing | DEC-26; spec 20.5 |

**C. Before phase 2 (e-mail).** Decision 30 (one contact e-mail address per organisation) is needed here too. Its row is in group F, where the first round put it.

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 10 | E-mail to mailboxes hosted outside Australia | (a) Allow for sign-in codes, invitations, notices and alerts. (b) Do not | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | A customer's mailbox is the customer's choice; without it sign-up cannot work | CMS-27; DEC-13 |
| 11 | Recovery | Password: (a) by e-mail code; (b) by staff as today. Lost authenticator: (c) the rule of section 4.4 (another Owner or Admin, or a phone call-back; a three-day wait with notices); (d) staff judgment | (a) and (c). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Staff resets do not scale; and a request that arrives only by e-mail must never be enough to take over an account | `identity.yml:87-91`; RES-119 |

**D. Before phase 3 (taking money).**

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 12 | Stripe holds billing data outside Australia | (a) Record a named exception for billing data, and say so in the privacy statement. (b) No Stripe | (a), with invoice payment for anyone who cannot accept it. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final. It must be made final, and recorded as a named exception by DEC-13's owner, before any Stripe code | Stripe is your requirement; the CMS's own data still never leaves Australia | DEC-13; DEC-15; control P5 |
| 13 | Prices, yearly billing, before GST | Essential A$13 to A$19 | **A$15.** **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final. A price is Michael's to set. It must be final before the Stripe price objects are made (section 2.5) | Bottom of the repo's band and above cost at a small fleet; A$13 if you want to match Yodeck, whose price includes a player | DEC-25 |
| 14 | Monthly billing | (a) 20% more than yearly (A$18). (b) 15% as the repo proposes. (c) Yearly only | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final. Final with decision 13, before the Stripe price objects are made | Monthly lowers the barrier for a small shop; the premium pays for the higher cost to collect | Spec 20.1 |
| 15 | Where we sell, GST and the ABN | Where: (a) Australia only, a fixed 10% rate; (b) abroad too, with Stripe's automatic tax. ABN at payment: (c) required; (d) optional | (a) and (c), accountant to confirm. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | A fixed rate is free and simple; Stripe prints "Tax Invoice" only when the customer's ABN is on file | Spec 20; ACCC price rule |
| 16 | A failed card | Window: 2 weeks, 3 weeks, 1 month. Then: (a) Stripe cancels; (b) mark unpaid and staff cancel later | 3 weeks, then (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Three weeks stays inside one billing month; "unpaid" keeps billing a locked customer and blocks a fresh start. With 30 days in decision 37, a screen changes about seven weeks after the first failed payment | DEC-26 (30 days) |
| 17 | Who manages billing | (a) Owners only. (b) Owners and Admins. (c) A separate billing role, as Yodeck has | (a) now; (c) later for schools. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Fewest people able to spend or cancel; a school can make its business manager an Owner meanwhile | `permissions.ts:41-43` |
| 18 | Refunds | (a) None for unused time, except where the law requires; staff may refund case by case. (b) Also a 30-day money-back promise on the first payment, monthly or yearly | (b), with the lawyer's view. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | It stands in for the missing trial; each refund costs 2.5% to 4% in Stripe fees | Lawyer's list |
| 19 | Ways to pay | Cards and wallets. Invoice: (a) yearly plans of 5 screens or more, by a staff grant and TINNOX's own invoice; (b) Custom only. Overdue invoices: staff set the grant's end date. Bank debit: later | Cards, and (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | A school with 12 screens should not be pushed into a "talk to us" tier to pay by purchase order | Spec 20.1 |
| 20 | When an included period ends | (a) The card can be added early and is first charged on the end date. (b) The customer must come back on the day | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Nobody should pay twice for screens they already own | Section 7.2 |
| 21 | Stripe client | (a) Stripe's official library. (b) A small client of our own | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Signature checks and retries are easy to get subtly wrong | Control B7 |
| 22 | The selling site | (a) A small static site on separate hosting, no cookies, no outside scripts. (b) TINNOX's existing marketing tools | **(a), and it is being built.** Michael, 2026-12-16: "website is building in other session". A static site in its own new repository, with no cookies and no outside scripts, at `tinnox-one.com.au` and `www`. Product name "Tinnox One". Styled after https://tinnox.com.au/, with Yodeck's site as the model for the structure only. Stage 1 now: product pages and "Talk to us"; no prices, no "Get started", and the legal pages unpublished until the lawyer's text is in. Stage 2 at opening: pricing, the calculator and "Get started" (section 3.1). The choice of (a) itself is **accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | It shares a browser "site" with the app, so it must be dull and safe | `deployment-plan:298-301` |

**E. Before phase 4 (invitations).**

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 23 | Invitations by e-mailed link | (a) The link and a matching, verified, local e-mail. (b) The link alone. (c) Keep TINNOX in the loop | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final. Widened by decision 36: the e-mail may also be a Google one that Google marks verified (section 8.2) | It is the staff tool's own check, done by machine; (b) lets a forwarded link be used | "Never D2 c"; AG-1.19; S9 |
| 24 | Admin invitations | (a) Owners invite Admins directly, as today. (b) Every invitation is Editor or Viewer; an Owner promotes after the first sign-in | (b). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Staff no longer catch a mistyped address, and an Admin can send an emergency message to every screen | Roles record D6 |
| 25 | One organisation per person | (a) Keep as built, with a staff path for stranded people, and count the cases. (b) "One *active* organisation per person", as its own phase. (c) Several at once, for agencies | (a) at launch; (b) when the count says so. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | (b) touches the heart of sign-in and is too large to hide in another phase | DEC-35; `0001_schema.sql:58-61` |
| 26 | A hijacked API could plant an Editor in any organisation | (a) Accept, with the function writing the audit row and capping the role. (b) Keep TINNOX completing every invitation | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | It is the price of invitations without TINNOX; the member cannot be hidden | S9; `0013:20-23` |

**F. Before phase 5 (opening to the public).** Decision 30 is needed earlier: before phase 2 (see group C).

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 27 | How a self-serve customer gets a player | (a) They order TINNOX players from TINNOX through the selling site; the browser preview player is for trying out only. (b) The player is a line in Stripe Checkout. (c) Sign-up opens only to people who already hold TINNOX hardware. And: is a player ever included in a yearly plan, as Yodeck does? | (a) at opening; (b) later; the yearly-plan offer once the hardware margin is known. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final. The price of a player and how it ships are still Michael's to give | The supported player is TINNOX's own; selling it in Checkout needs stock, shipping and returns first | DEC-36; DEC-20 |
| 28 | Before paying | (a) Look around with sample media; no uploads, screens or invitations. (b) Small uploads allowed. (c) Pay before entering | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Uploads from unpaid strangers load a small shared server and add an abuse surface | Section 4.5 |
| 29 | A free plan | (a) None. (b) One screen free like Yodeck. (c) Free with a TINNOX logo | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | A free plan is the main abuse surface and support load, and you did not ask for one | |
| 30 | One contact e-mail per organisation, kept by the CMS | (a) Yes: the first Owner's verified sign-up address, or one staff are given for an organisation they create. For service notices only. (b) No: no reminder e-mails at all, the trial included | (a). **Now required by decision 5, and needed before phase 2, not phase 5.** With (b) the holding screen must not be built, because a screen would change with no warning. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Notices before an included period ends, before a screen is held, before deletion and before a trial ends cannot be sent without it | DEC-35; roles record D3 a |
| 31 | Hardware with included months | (a) A licence code with the paperwork, typed in by the customer. (b) A staff command for every sale | (a), with (b) for exceptions. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Hardware is the core sale; installation day should not wait for one of the few people with database rights | DEC-25 |
| 32 | Organisations that never pay and are never used | (a) Delete after 90 idle days, with an e-mail first. (b) Keep for ever | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Less stale personal data, less clutter | Checklist item 13 |
| 33 | Opening on the single-server stage | (a) Open on stage 1, with no uptime promise and the in-memory limits accepted in writing. (b) Wait for stage 2 | (a). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Stage 2 costs several times more a month before there are customers to pay for it | `deployment-plan:253` |
| 34 | Order of phases 4 and 5 | (a) Invitations first. (b) Sign-up first. (c) Together | (a) or (c). **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final. The order given to Michael on 16 December, which he did not dispute, is (a): invitations, with Google sign-in, before public sign-up (section 11.4) | A new customer should not meet "waiting for TINNOX" on day one | |

**G. Later.**

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 35 | Trial shape, when it comes | (a) Card first, held in Stripe: about three places change. (b) No card, held in our database: about ten small pieces | Decide then. (b) is what the market does and what you described; (a) is far cheaper to add. **Accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final | Both fit the model unchanged (section 6.6) | Section 6.6 |

**H. Added on 16 December, after Michael's first answers.** Answered in the third round: 36 is decided, 37 is accepted for now, and 38 is decided in part.

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 36 | Sign-up and sign-in with Google, Apple or Microsoft. Michael asked: "can we let them use their social account such as google, apple id etc to do the sign up?" It can be built, but not together with "2FA required" as the app stands (section 4.7). Needed before phase 4 | (A) None at launch. A new person types an e-mail address and a password and scans a QR code. That is slower than a Google button. A passkey makes later sign-ins quick; it removes the QR code only if trial T6 shows that is safe (decision 38, option (d)). (B) Google and Microsoft buttons: for those people the second step is whatever their Google or Microsoft account has, and we cannot see it. (C) As B, plus Apple, which requires two-factor by its own rule; US$99 a year and a D-U-N-S number. (D) Social sign-in, then a passkey step that the app itself asks for: the second step stays required and proven, but it is a large build and its own phase | **DECIDED by Michael, 2026-12-16: Google only.** His words: "launch the first version with Google support only". So Google sign-in is in the first version, and Apple and Microsoft sign-in are not. That is (B) with Google alone. **It overrides the recommendation**, which was (A) at launch and (D) later if customers ask. **What it does to decision 2:** a person who signs in with Google is asked for no second step by us, and no proof of one reaches the app, so "the second step is required" holds only for people who sign in with e-mail and password. Michael was told this twice. He has not accepted it in his own words: that is decision 40, and residual 20. (D) stays the later way to give every person a second step again. Google sign-in ships in phase 4 (section 4.7) | Why the recommendation was (A): decision 2 says the second step is required. Cognito asks a Google, Apple or Microsoft user for none, and no proof reaches the app. Many Gmail accounts have a password only. The price of (A) is a slower first sign-up than Yodeck's | Decision 2; `identity.yml:127`; control B1; DEC-35; DEC-44; `docs/sso-design.md` |
| 37 | The holding screen: the details decision 5 left open. Needed before phase 1 | **Days after the lock:** 14, 30 or 60. **Words:** "Screen paused. The owner can turn it back on."; or with the organisation's name; or other words. **Hardware customers** whose included months ended: the same rule, or never held. **No notice, no hold:** yes or no. **If yes, which e-mails it waits for:** the first warning only, or all three | **Accepted for now by Michael, 2026-12-16; not final.** Asked whether he accepted "a TINNOX sign-in address from the start, no social sign-in at launch, and the holding-screen details as proposed", he chose Google sign-in for the middle one (decision 36) and said of the rest: "I accept other decisions for now". So, as proposed: **30 days. "Screen paused. The owner can turn it back on." No organisation name, no phone number, nothing about money. The same rule for hardware customers, said plainly in the sale paperwork. No notice, no hold: yes, waiting for the first warning. So one warning is guaranteed and two reminders are sent** | 30 days makes about seven weeks from the first failed payment, which covers school holidays and a purchase-order cycle. 14 is defensible if Michael wants less free signage. More than 30 adds little, because the deletion notice comes at 90. A screen must never change without a warning. Waiting for all three e-mails is the stronger promise; it lets one failed reminder delay the date | DEC-26; ENT-01; lawyer's list items 11 and 12 |
| 38 | When passkeys are switched on; whether a person may have a passkey and no authenticator app; and who turns on the passkey switch on each person's account if Cognito does not. In the second round this was needed before phase 4. Since the third round it is needed before passkeys are switched on, which is after the first version. **One thing to know first: if someone gets into an account once and adds a passkey, TINNOX cannot delete it.** Staff can disable the account, and may be able to switch that person's passkey off (unverified; section 4.4) | **When:** (a) as soon as trial T6 has passed with its pass marks on the test pool, the token check has passed on the production pool, and the sign-in address is final; opening does not wait for it. (b) Only some time after opening. **Passkey only:** (c) everyone keeps the authenticator app and the passkey is an extra. This is a hope until tested, not a setting: by default Cognito asks a new person for a passkey first and for the authenticator later. (d) A new person may use a passkey alone and never scan a QR code. **The switch on each person, if Cognito's pages do not turn it on:** (e) staff turn it on for each person who asks; (f) the API gets one narrow AWS right to do it, with its own review; (g) passkeys wait | **When: DECIDED by Michael, 2026-12-16: not in the first version.** He asked: "are you suggesting auth app for 2FA only? if so, okay." The answer given to him was yes: the authenticator app only at launch, and passkeys later, once the test shows a working way to remove one. So it is (b), not the (a) the second round recommended. Passkeys are switched on after the product opens, and only when trial T6 has passed with its pass marks on the test pool, the token check has passed on the production pool, and the sign-in address is final. **The rest is accepted for now** (Michael, 2026-12-16: "I accept other decisions for now"); not final. It comes back to him with the results of trial T6: **(c), with three conditions from trial T6.** (1) There is a working way to take a passkey away from an account. (2) A person with a passkey and no authenticator app cannot be reached through a stolen mailbox. If they can, the honest choices are: passkeys stay off while self sign-up and password reset by e-mail are both on; or password reset stays with staff; or Michael accepts the risk in writing. (3) Someone can turn on the switch on each person; if Cognito does not, (e) first. Look at (d) only if trial T6, step 5, shows that a stolen mailbox cannot get round it | Michael asked for both "if feasible". AWS's pages say it is. The test is what turns "feasible on paper" into a promise. These accounts can send an emergency message to every screen, so a way in that nobody can take away is not acceptable. (d) is the easier sign-up, and the place the mailbox risk was found | Decisions 2 and 3; section 4.4; section 4.6; control B1; residuals 16 and 19 |

**I. Added on 16 December, in the third round.** Decision 39 is made. Decisions 40 and 41 are open.

| # | Decision | Options | Recommendation | Why, in one line | Touches |
|---|---|---|---|---|---|
| 39 | Two accounts on one e-mail address. Michael asked: "can we detect and merge to avoid situations like one email address with two accounts?" | (a) Detect and block: one e-mail address, one way to sign in. The first way a person uses, password or Google, is the way for that address. Trying the other shows "This address already has an account. Sign in the way you first did." Staff can switch a person's way on request. (b) Merge: link the Google identity to the password account. (c) No rule: the second way makes a second person | **DECIDED by Michael, 2026-12-16: (a).** The answer given to him was: detect and block, do not merge. Asked to do three things, one of which was to record this rule, he answered: "Yes, do all three". How the block is built is not part of this answer. It is decision 41 | A merged account could be entered through Google alone, skipping that person's authenticator app (expected, not tested). AWS links a Google identity only before its first sign-in, and that needs a function inside the sign-in service. `docs/sso-design.md` already turned linking down. With no rule, a person who clicks the other button becomes a second person and may pay twice | Section 4.9; `docs/sso-design.md` section 6; DEC-44; decision 25; residual 22 |
| 40 | **Michael's acceptance, in his own words, that a person who signs in with Google has no second step from us at launch.** He was asked: "Do you accept that Google users will have no second step from us at launch?" He did not answer that question in words. He went on with Google at launch (decision 36). Needed before phase 4 goes live | (a) Accept it in writing, as residual 20: a person who signs in with Google is protected by Google's own settings, and we cannot see or require their second step. (b) Do not accept it: Google sign-in then waits until a second step of our own follows it (section 4.7, option D), and the first version opens without it | **Open. This note does not record an acceptance.** The recommendation of the second round was not to open this gap (decision 36, option (A)). Michael has since chosen Google at launch. What is asked here is his own words for what comes with that choice, or (b). A middle way has not been designed, for example Google sign-in for Editors and Viewers only. Say so if it should be looked at | These accounts can change every screen and, as an Owner or Admin, send an emergency message. Many Google accounts have a password only. A residual in this repo needs a person who accepts it, an owner and a review date | Decisions 2 and 36; residual 20; control B1; section 4.7 |
| 41 | How the block of decision 39 is built. Needed before the phase 4 build spec is final | (a) A small function inside the sign-in service, called just before an account is made (a "pre sign-up" function). It looks for an existing account with the same e-mail address and refuses the new one. It would be the project's first such function. (b) The app keeps a keyed fingerprint of each member's e-mail address, not the address itself, and a `sec.*` function refuses a second person with the same one. This changes the rule that the CMS stores nothing derived from a member's e-mail (DEC-35) | **Open. Settle after the trials:** T20 for (a), T21 for (b). No recommendation before that | (a) stops the second account before it exists and covers every account. It adds a new moving part, and if that part fails nobody new can sign up. (b) adds nothing in AWS and shows the refusal on our own page. It keeps a lasting mark of each member's address and covers only people who have joined. Either way the refusal reveals that an address has an account, which decision 1 already accepts for the sign-up page | Section 4.9; DEC-35; DEC-44; roles record D3 a; `docs/sso-design.md` section 6; `AGENTS.md` section 1; residuals 1 and 22 |

**Things only Michael can supply.**

- The Stripe account: which legal entity, which bank account, the name on card statements, and who at TINNOX holds the dashboard log-ins (with two-step sign-in).
- Who at TINNOX may run the licence tool, and how many sales a week that allows.
- The price of a player, and how it is shipped.
- The grant for each supervised pilot customer: screens and end date.
- The accounting system that Stripe's reports feed.
- A support phone number and hours, for the call-back of section 4.4.
- For the TINNOX sign-in address (decision 3, accepted for now): two short visits to the domain's DNS settings, about 30 minutes in all (section 4.8), and TINNOX's written reading of DEC-13 for sign-in traffic through AWS's edge network.
- A contact e-mail address for each supervised pilot customer, for the notices of section 6.5.
- A Google Cloud project that TINNOX owns, for the Google sign-in set-up, and who holds its log-in (section 4.7).
- The lawyer's text for the terms, the refund policy and the privacy statement. The selling site's legal pages wait for it (section 3.1).
- One name. The selling site says "Tinnox One". The app, its e-mails and this note say "TINNOX CMS" today. Which name the app, its e-mails, Google's sign-in screen and the card statement show is Michael's to say, before stage 2 of the selling site.

**What still needs a real answer, and which phase waits for it.** "Accepted for now" lets the plan go on. It is not enough where an answer is costly to change afterwards, or where it changes another record that has its own owner. This is this note's reading of which those are. Phase 1 can start on the answers as they stand.

| What is needed | From whom | What waits for it |
|---|---|---|
| Decision 40: acceptance of residual 20, in Michael's own words | Michael | Phase 4 going live |
| Decision 41: how the duplicate block is built | Michael, after trials T20 and T21 | The phase 4 build spec |
| Decision 3 made final, with TINNOX's written reading of DEC-13 for it | Michael | Setting up Google sign-in (phase 4). Best before CMS-37 gives the production pool its address |
| Decisions 5, 6 and 37 carried into DEC-26, the spec's section 20.4 and ENT-01 | The owner of those records | Phase 1 merging. The build spec can be written now |
| Who may run the licence tool | Michael | Phase 1 in use |
| Decision 30 made final, with DEC-35 amended | Michael; DEC-35's owner | The notice job of phase 2, and so the holding screen |
| A support phone number and hours | Michael | The recovery rule of phase 2 |
| Decision 12 made final, as a named exception to DEC-13 | Michael; DEC-13's owner | Any Stripe code (phase 3) |
| Decisions 13 and 14 made final: the prices | Michael | Making the Stripe price objects (phase 3). Whether a price includes GST cannot be changed afterwards |
| Decision 15 confirmed by the accountant, and decision 18 seen by the lawyer | Michael | Real money in phase 3 |
| The Stripe account: legal entity, bank account, name on statements, who holds the log-ins | Michael | Phase 3 |
| The lawyer's text for the terms, the refund policy and the privacy statement | Michael, with the lawyer | Real money in phase 3. Google's check of our name (phase 4). Phase 5 |
| Decisions 23 to 26 made final. They reverse security records: the roles record, control S9 and a sentence of `AGENTS.md` | Michael; the owners of those records | Phase 4 merging |
| Decision 27, with the price of a player and how it ships | Michael | Phase 5 |
| Decision 33, with the penetration test | Michael | Phase 5 |

---

## 13. Unknowns to test before building

### 13.1 Small trials (a day or less each, in the test pool or a Stripe sandbox, with a throw-away script)

| # | Trial | What it would prove | The design depends on it for |
|---|---|---|---|
| T1 | Switch on self-registration in the **test** pool. Open Cognito's sign-up page from our own link. Sign up, type the code, set up the authenticator, land on the API's callback. Do it in Chrome, Safari and Firefox, with the page moving after a call from its own code | Whether the first sign-in's token proves the second step. Whether the forced second pass then works. How long it takes against the 60 minutes. That the page rule `form-action` is not in the way. Also closes the open items on a forced fresh sign-in, which SCR-24 needs | Sections 4.1, 5.2, 3.2. The design works either way; the difference is one extra sign-in |
| T2 | Sign up with an address that has an account. Then sign up with an address you do not own, and as its owner try to sign up, sign in and reset. Leave it for two days. Add a WAF rate rule and repeat the authenticator set-up | The exact "already registered" wording. Whether an unconfirmed account blocks the real owner, and whether Cognito ever removes it. That a rate rule does not break set-up | Sections 4.3, 4.5 |
| T3 | SES: DNS records, out of the sandbox, a Cognito code e-mail and an API e-mail to Gmail and Microsoft mailboxes | That sign-up and invitation e-mails arrive, and not in spam | Sections 4.2, 8.4 |
| T4 | Let the app's client read `email`. Sign in as a self-registered person, and as a person from a test identity provider | The address arrives with "verified". What marks a local account apart from a federated one | Sections 5.2, 8.2 |
| T5 | With a live sign-in at Cognito, start a second sign-in from the "create your organisation" form | That the second round trip needs no retyping, and for how long | Section 5.2 |
| T6 | **Passkeys beside the required second step. Longer than a day; nothing is promised to customers before it passes.** Passkeys are not in the first version (decisions 2 and 38), so this trial no longer holds up phases 1 to 5. On the test pool, with a throw-away person and a copy of the app's client if possible, apply the settings of section 4.6. Then: (1) read the settings back, and note any refusal. (2) A password and authenticator sign-in still works. (3) A person TINNOX created adds a passkey from the "Add a passkey" page, on an iPhone, an Android phone, a Mac in Safari and in Chrome, Windows in Chrome, and Firefox. (4) The same person signs in with the passkey, then with password and code. If the passkey is refused here, do step 13 first. (5) **A new person signs up, makes a passkey and sets up no authenticator. Can they sign in with the passkey? What happens when someone signs in with their password alone: is that person asked to set up an authenticator, and then let in? Pass mark: either Cognito makes a new person set up the authenticator before a passkey can be their only way in, or a password-only sign-in by a passkey-only person cannot end in a new authenticator.** Read the person's methods with `AdminGetUserAuthFactors` to see whether an authenticator was ever set up. (6) Read `acr`, `amr` and `auth_time` from each passkey sign-in's token. (7) Force a fresh sign-in and use the passkey. (8) Try a security key with no PIN. (9) Lose a passkey. **With the client's real scopes, on which page, if any, can a person see and remove a passkey?** (10) Staff remove a lost authenticator while the passkey is kept. (11) On a second throw-away pool, change the sign-in address and try the old passkey. (12) Run `infra/aws/verify-identity.sh` with its new checks. (13) **The switch on each person.** After a person makes a passkey, read `AdminGetUserAuthFactors` and the person's MFA settings: is passkey MFA on by itself? Try a passkey sign-in with the switch off and with it on (`AdminSetUserMFAPreference`). With it on, does the authenticator app still work? (14) **A take-over drill.** Add a passkey. Then change the password, run `provision-member mfa-reset` and end the sessions. Does the passkey still sign in (expected: yes)? Then, as staff, turn that person's passkey switch off: does the passkey still sign in (pass mark: no)? Then disable the account (expected: no sign-in at all). **Pass mark for switching passkeys on: a working way to take a passkey away, from step 9 or this step.** (15) On the second throw-away pool, add a custom address beside Amazon's and read which address the passkey setting then takes. Last, repeat step 6 on the production pool | Whether `amr` holds `mfa`, `swk` or `hwk`, so which API setting is right. Whether a mailbox alone could get past a passkey-only person (step 5). That a forced fresh sign-in works with a passkey. That a device which does not check the person is refused. That changing the address ends old passkeys and locks nobody out. Whether the production pool reports sign-in methods yet. Whether the "Add a passkey" page needs a registered return address. Who turns on the switch on each person, and whether the authenticator app works beside it. Whether a passkey can be taken away at all, and whether a password change and `mfa-reset` put out someone who holds one (expected: no). Whether AWS forces the custom address as the passkey address | Sections 4.4 and 4.6; decisions 2, 3 and 38; residuals 16 and 19 |
| T7 | Checkout for a Stripe customer made first with no e-mail, with the ABN required, a phone number, and no Stripe terms box | The e-mail, ABN, business name and phone are saved at Stripe. Nothing has to come from the CMS | Section 7.2 |
| T8 | A subscription with the fixed 10% rate on the subscription, TINNOX's ABN on the account. Read the PDF with a test ABN and with none. Then read the invoices after a switch made now, a booked reduction, and monthly to yearly. Repeat once with Stripe's automatic tax | The invoice says "Tax Invoice" and shows both ABNs and the GST. GST survives every portal change. What automatic tax does with an Australian ABN | Sections 2.7, 7.9 |
| T9 | The Customer Portal with the settings of section 7.3 | Raising the number charges at once. Lowering waits and can be undone. Yearly to monthly waits. A booked reduction blocks other changes until removed. **A raise with Stripe's failing test card: what the subscription then shows** | Sections 7.3, 7.4; residual 12 |
| T10 | Checkout with a billing anchor in the future and no proration | No charge until the anchor. What status and dates the subscription shows meanwhile. That our own metadata is there for the sync | Section 7.2; decision 20 |
| T11 | Add Stripe's library on a branch | What the two outbound checks report. The smallest set of permissions for a restricted key | Sections 7.10, 7.11 |
| T12 | Read Stripe's own customer e-mails. Update the card on an overdue subscription. Let the retries end, then pay the old invoice | That we need no dunning e-mail of our own. Whether a new card alone pays the open invoice. What happens to that invoice after the cancellation | Section 7.8 |
| T13 | Create a "thin" webhook destination and list the message types it offers | Whether subscription and invoice messages exist in the form that carries ids only | Section 7.5 |
| T14 | Go to Stripe's page and back, and to the sign-in service and back, in Chrome, Safari and Firefox | The sign-in cookie is still there on return. What happens if the session timed out meanwhile | Section 3.2 |
| T15 | Real media use and delivery per screen on a real-player pilot (already an open item) | Whether A$15 covers cost, and what storage to promise | Section 2 |
| T16 | Read Stripe's setting for disputed subscription payments | Whether Stripe can cancel on a dispute by itself | Section 7.8 |
| T17 | **Required.** Decision 3 is accepted for now as a TINNOX address, and Google sign-in will be registered against it. On the test pool, add `auth-test.tinnox-one.com.au` by the steps of section 4.8: the certificate in US East, the two DNS records, the second address on the pool. Restart the test API. Sign in, sign out, force a fresh sign-in. Read the page's headers from Australia and, if possible, from overseas. Then take Amazon's address off the test pool and repeat the sign-in checks; put it back if anything breaks | That the organisation's region rule lets Cognito create its CloudFront front. How long it really takes. That the API finds the new address by itself. Which edge answers, as far as the headers show. Whether Amazon's address can be removed without harm, so that the production pool has one sign-in page only | Sections 4.7 and 4.8; decisions 3 and 36; residual 17 |
| T18 | The holding manifest on real players. Give a held test screen the holding manifest of section 6.5, on each released player from `player-web/0.3.0` to 0.8.0 in Chrome and on a Linux device. Leave it for a day. Then make the screen licensed again. Repeat with long video on a slow line, with the screen offline across the hold date, and with a player older than 0.3.0. Show the holding screen on an outdoor LED wall, by day and by night. List the player version of every device in the field | That a released player shows a manifest whose id is not a stored publication, reports it, and does not loop. That the heartbeat change heals a player that still reports an old holding id. How long the second download takes. What an old player does (expected: it keeps its content; it may ask again every 2 seconds). That the colours and size read well on a wall. That no device in the field is older than 0.3.0 | Section 6.5; decision 37; residual 15 |
| T19 | **Google sign-in through Cognito. Required since Michael's decision 36. It must pass before the phase 4 build spec is final.** On a scratch pool with a sign-in address like the one of trial T17, add Google as a provider, with `email` and `email_verified` mapped, and let the client read `email`. (1) Sign in with a Gmail account, a Google Workspace account, and a Google account made on some other address. Read the whole sign-in token each time: `amr`, `acr`, `auth_time`, `identities`, `cognito:username`, `email`, `email_verified`. (2) Do it with self-registration off and with it on. (3) End the person's sessions and send the browser back with `prompt=login`, as "Sign out everywhere" does. Is the person asked anything by Google? Does `auth_time` move? Or does the app end at `reauth_failed`? (4) Sign out of the app, and sign in again on the same browser. (5) Read Google's screen before and after Google's check of our name. Note what Google asks for and how long it takes. (6) Link a Google identity to a local person who has an authenticator app, and sign in with Google. (7) Give the API's check a token from some other provider that carries `fed`, and one that carries `swk` or `hwk`. Apple and Microsoft are not in the first version. Add them here only if that changes | What `amr` a Google sign-in carries (expected: `fed`), and so what the rule per provider must let through. Whether the provider can be read from the token with the client's read list. What `email_verified` says for each kind of Google account. Whether a Google person can be put out and made to sign in afresh. Whether a linked Google sign-in skips the local authenticator (expected: yes; it is the reason not to merge). What Google's screen shows. That Google alone is excused from proof of a second step | Sections 4.7, 4.9 and 8.2; decisions 36, 39 and 40; residuals 20 and 21 |
| T20 | **The duplicate block as a function inside the sign-in service (decision 41, option (a)).** On the scratch pool of T19, add a pre sign-up function. It lists the pool's users by e-mail address and refuses a new account when one exists with the other way to sign in. (1) A password account first, then "Continue with Google" with the same address. (2) Google first, then a password sign-up. (3) The same address with other capital letters, and a Gmail address written with dots or a plus sign. (4) Two sign-ups for one address at the same moment. (5) An unconfirmed password sign-up, then Google. (6) Make the function fail, and make it slow. What does each of these meet: a new password person, a new Google person, a person who already has an account, and staff creating an account? (7) After each refusal, read what the person sees and where they land. (8) Note the rights the function needs, what it costs and where its logs go | That the function runs at a first Google sign-in and can refuse it. That our own words reach the person. Whether Cognito's list of users is up to date fast enough. What a broken function stops. What the project's first such function costs to own | Section 4.9; decision 41; residual 22 |
| T21 | **The duplicate block as a keyed fingerprint in the database (decision 41, option (b)).** On a branch, with a throw-away database: add the fingerprint to draft versions of `sec.signup_org_create` and `sec.invite_accept`, as section 4.9 describes, and feed them the tokens of T4 and T19. (1) A password person joins. Then a Google person with the same address tries to create an organisation, and to accept an invitation. (2) The other way round. (3) The same address with other capital letters, and a Gmail address written with dots or a plus sign. (4) The address of a removed member. (5) Say where the key lives and what changing it means. (6) Work out how a member who joined earlier gets a fingerprint. (7) Run the catalogue test and the audit row scan. Write the words DEC-35's owner would be asked to accept | That the refusal works at joining, both ways round. What the stored value and its key cost under the repo's rules. Whether earlier members can be covered. What exactly would change in DEC-35 | Section 4.9; decision 41; DEC-35; residual 22 |

### 13.2 Acceptance tests of each phase (these test the product code, so they come with it)

| # | Test | Phase |
|---|---|---|
| A1 | Two pairing claims at the same instant with one licence left. The extra screen is parked and receives nothing. A broken player replaced on a licensed screen stays licensed | 1 |
| A2 | A webhook through the real edge server: the signature check on the exact bytes; messages out of order and twice end in the same rows; the time the sync takes; nothing of the body in the logs | 3 |
| A3 | Two syncs for one organisation at the same moment, one with an older answer: the version check keeps the newer one. A burst of ten messages: at most two reads of Stripe | 3 |
| A4 | Test clocks: a year of renewals; a failing card through the 3-week window to cancellation; pay again; cancel at period end; resume; the deferred start after an included period | 3 |
| A5 | Stripe-style ids in a test audit row, through the row scan | 3 |
| A6 | A removed member invited again, and a person from another identity system with a matching address: both get the general answer | 4 |
| A7 | The daily ceiling: the function refuses past it whatever the API passes | 5 |
| A8 | **The lapse, end to end.** This is the proposed new body of ENT-01, which its owner must rewrite. One TINNOX player, one Linux device and a simulated clock. (1) Grace: a banner in the app only. (2) Locked: publishing, upload and invitations refused; notice 1 recorded; the banner shows the hold date. (3) Screenshots through grace and the first 30 days of the lock: both screens keep playing the last publication; no overlay, watermark, flashing image or blank frame. (4) Notices 2 and 3 on their days. (5) On the hold date both screens show the holding screen, inside working hours only; the screen list says "Holding screen". (6) With notice 1 not sent, no screen is held. (7) An emergency message shows above the holding screen and clears. (8) Payment: within minutes both screens play the customer's own publication again, with no pairing and no new publish, and never a blank frame in between. (9) A screen offline across the hold date keeps its content, and shows the holding screen when it reconnects. (10) A staff grant pushes the date back. (11) A heartbeat that names another screen's holding id, or any id that is not a publication of this screen, is still refused. (12) **A second lapse:** lapse, pay, lapse again gives a new notice 1 and a new 30 days; the notice of the first lapse does not count. (13) **A staff grant that ends:** the organisation locks again with a new notice 1 and a new 30 days. (14) **The mail server refuses notice 1:** no notice record and no audit row are written, no screen is held, and the notice goes out on a later run. Each notice record has its `entitlement.notice_sent` audit row. (15) If decision 6 is (d), **a second reduction:** a screen that is parked and already held stays held when the licence count falls again; a newly parked screen gets its own notice and its own 30 days | 1 for the routes; 2 for the notices |
| A9 | With passkeys on: a passkey sign-in is accepted with the API setting of section 4.6 and refused without it. `infra/aws/verify-identity.sh` fails when either pool setting is loosened, or when the client allows any sign-in provider but the pool's own and Google. **A token signed in through an outside provider that carries `swk` or `hwk` is refused** (the rule per provider is built in phase 4 with Google; this case joins the test on the day `swk` and `hwk` join the list) | When passkeys are switched on, after the first version |
| A10 | **Google sign-in and the second-step rule.** A local token without `mfa` is refused, as today. A token whose provider is Google is let through without `mfa`. A token from any other provider is refused, whatever its `amr` says, `fed` included. `fed` is not in `OIDC_MFA_AMR_VALUES`. Production refuses to start without the list for local sign-ins. An invitation is accepted by a Google person whose address matches and is marked verified. It is refused with the general answer when `email_verified` is false, or when the provider is neither the pool nor Google. A Google person whose sessions were ended meets what trial T19 found, and the test pins it | 4 |
| A11 | **One e-mail address, one way to sign in**, built the way decision 41 settles. A password account first, then Google with the same address: refused, with the one message. Google first, then a password: the same. Other capital letters: the same. Staff move a membership to the other way to sign in, and the person signs in | 4 |

### 13.3 Things nobody can test, which need a person's answer

- Whether DEC-13's "customer data" covers billing contacts (decision 12).
- Where exactly Stripe keeps Australian accounts' data. No Stripe page promises a region.
- The duties in the enacted 2027 subscription law, and the other points of the lawyer's list (11.3).
- Whether PayTo's listed prohibition of "software" applies to this product. Ask Stripe before offering it.
- Stripe's dispute fee in Australia, and the international card rate after 1 April 2027.
- Whether the Linux player is ready to be sold to a stranger for an unattended screen, which is DEC-36's own build plan and not this design's.
- Whether a holding screen a fixed number of days after the lock, with a warning e-mail and two reminders to one contact address, is fair notice under the unfair contract terms rules and the 2027 subscription law; and the same for hardware the customer owns (lawyer's list, items 11 and 12).
- Whether sign-in traffic that passes through AWS's edge network meets DEC-13. This is TINNOX's own reading to give in writing. Where those edges are, and whether an edge keeps anything, no AWS page says.
- Whether Michael accepts that a person who signs in with Google has no second step from us at launch (decision 40). No test can answer it.
- What TINNOX may say in public about two-step sign-in while that is so (lawyer's list, item 14).

### 13.4 Things the checks of 16 December could not confirm

Each is marked **unverified** where the text uses it. The ones the design leans on have a trial above. The rest are listed here so nobody takes them as fact.

| What | Where the text uses it | Settled by |
|---|---|---|
| What a passkey sign-in's token says, and whether a passkey-only person can be reached through the mailbox | Section 4.6 | T6, steps 5 and 6 |
| Whether Cognito's pages turn on the passkey switch on a person's account (`WebAuthnMfaSettings`), and whether the authenticator app still works beside it | Section 4.6 | T6, step 13 |
| Whether Cognito's pages have any screen where a person can remove a passkey; whether switching a person's passkey switch off as staff stops the passkey; that a passkey outlives a password change and an authenticator reset (expected) | Sections 4.4, 4.6 | T6, steps 9 and 14 |
| Whether Amazon's address can stay as the passkey address beside a TINNOX address. AWS's API page says no; its developer guide offers a "third-party domain" entry | Sections 4.6, 4.8 | T6, step 15. Not relied on: the TINNOX address comes first |
| Whether Amazon's address can be taken off a pool without harm | Section 4.8 | T17 |
| Whether a person can switch off Apple's e-mail forwarding, and how SES's MAIL FROM is set for mail to an Apple relay address | Section 4.7 | Only matters if Apple is ever added. It is not in the first version |
| Whether the production pool reports sign-in methods yet. AWS's announcement says every region has the feature; its developer guide says it is still being rolled out | Section 4.6 | T6, last step |
| When AWS released the setting that lets a passkey count as the second step. No dated AWS note was found | Section 4.6 | Not needed to build; ask AWS support if it matters |
| What Cognito does with a passkey that did not check the person, when the setting is left at `preferred` | Section 4.6 | Avoided by setting `required`; T6, step 8 |
| Whether a parent domain could be the address a passkey is tied to. AWS's pages disagree | Section 4.6 | Not relied on: the full sign-in name is used |
| Safari and Firefox passkey behaviour, and Apple's own pages on passkey sync and on its sign-in token. Apple's pages could not be read | Sections 4.6, 4.7 | T6, step 3; read Apple's pages by hand |
| Whether the organisation's region rule lets Cognito create its CloudFront front | Section 4.8 | T17 |
| Where AWS's edges are for the sign-in front, and whether Cognito checks the parent's address record again later | Section 4.8 | T17 in part; otherwise AWS support |
| The request and e-mail counts per person, the engineer's hourly rate, and today's exchange rate | Section 4.8 | Guesses. The totals stay small either way |
| What each single sign-on provider and each password manager does when the sign-in address changes | Section 4.8 | Only matters for option (c) of decision 3 |
| What a real Google, Apple or Microsoft sign-in carries through Cognito; whether a linked Google sign-in skips the authenticator; what Google's screen shows; whether Cognito's issuer check passes for Microsoft's shared sign-in; Microsoft's rules for apps shown to strangers. (Google's own page now settles one point: it does not offer a forced fresh sign-in) | Section 4.7 | For Google: T19, which is now required. For Apple and Microsoft: only if they are ever added |
| Whether the token's `identities` and `cognito:username` reach the app with the client's read list, so that the API can tell a Google sign-in from a local one | Section 4.7, row 2 | T19, step 1 |
| What happens to a Google person after their sessions are ended: let back in without being asked anything, or stuck at `reauth_failed` | Section 4.7, row 9; residual 21 | T19, step 3 |
| Whether `email_verified` true is enough for the invitation rule when the Google account is neither Gmail nor Google Workspace | Sections 4.7 and 8.2 | T19, step 1, then the phase 4 build spec |
| How long Google's check of our name takes, and whether it passes before the selling site has a published privacy policy (expected: no) | Sections 3.1 and 4.7 | T19, step 5 |
| Where a person lands, and what they read, when a pre sign-up function refuses a first Google sign-in. Whether Cognito's list of users is up to date at once. What a broken function stops | Section 4.9 | T20 |
| What Google sends for a Gmail address written with dots or a plus sign | Section 4.9 | T20 and T21, step 3 |
| How a member who joined before the fingerprint existed would get one, and where its key would live | Section 4.9 | T21 |
| Whether Yodeck or the other vendors can require a second step from social sign-in users | Section 4.7 | Not needed |
| That released players (0.3.0 to 0.8.0) show the holding manifest without looping; how long the second download takes; the look on an LED wall; that every device in the field runs 0.3.0 or later | Section 6.5 | T18 |
| OptiSigns' on-screen notice, which the first wording of decision 5's option (b) named. It was not read again | Decision 5 | Not needed: the decided wording does not lean on it |

---

## 14. Review findings not applied, and why

Four reviews read the first draft: security, Stripe, customer and business, and simplicity and phasing. Each finding was checked again in the code or on the vendor's page. Most were applied, and section 0 lists the main changes. These were not, or only in part.

| # | Finding (review) | What was done instead, and why |
|---|---|---|
| 1 | Count licences in use inside `sec.pairing_claim`, and let that function read the grants itself (security) | The count runs in the route, before the claim (simplicity made this point too). Parked screens make an over-count harmless, so the strict count buys nothing. It would cost a changed `SECURITY DEFINER` function and a second copy of the licence rule in SQL. The part about deciding before the code is compared was applied |
| 2 | Take a database lock in the sync's own transaction and call Stripe inside it (simplicity) | Not applied. The security review showed the cost: a pool of 10 connections held across calls to Stripe. The version check needs no connection while Stripe is asked. The same review's point that the session lock does not fit was applied |
| 3 | Drop the copy of a booked reduction from `billing_account` until a later phase (simplicity) | Kept. Without it the app cannot warn a customer that a booked reduction will park a screen, which the customer review rated high |
| 4 | Replace the daily sync job with a staff command (simplicity) | Kept as a job in the API. A staff command that asks Stripe would put the Stripe key on a staff computer. The job follows a pattern the repo already has |
| 5 | Offer invoice payment on Essential as a Stripe subscription paid by invoice, with a PO field (customer) | Applied as a way to pay, but through a staff grant and TINNOX's own invoice. A Stripe-invoiced subscription starts active before any money arrives and follows none of the card rules. It needs its own design (phase 6) |
| 6 | Sell the TINNOX player in the same Checkout at launch (customer, option a) | Deferred to phase 6. It needs stock, shipping and returns, and Stripe does not allow a one-off price in a Checkout with a deferred start. The player question itself was applied: decision 27 and a gate on phase 5 |
| 7 | Bring the hardware licence code forward to phase 1 or 2 (customer) | Placed in phase 5. Before public sign-up, staff create every organisation and write its grant in the same command, so a code has nobody to type it |
| 8 | Let an unpaid organisation connect one screen for a few days (customer) | Not applied. That is a trial, which Michael deferred. A 30-day money-back promise on the first payment, monthly included, was applied instead |
| 9 | Let the Owner of an unpaid organisation delete it themselves, to free their sign-in for an invitation (customer) | Not applied at launch. Membership rows are never deleted, so the person would still be tied. The staff path of section 8.6 covers it, and the sign-up form now warns invited people off |
| 10 | Past the daily sign-up ceiling, hold sign-ups in a queue for staff release (security) | Not applied. It adds a queue and a new state. The ceiling moved into the database function, sits behind the per-address limits, alerts staff, and can be raised |
| 11 | Set Stripe to cancel on a dispute, and check that setting at start-up (security) | A runbook step for now. The setting itself was not confirmed on Stripe's page (trial T16). The risk messages and the flag were applied |
| 12 | One-time recovery codes shown at sign-up (security, one option) | Not applied. Cognito's pages offer none, so it would be ours to build and store. The phone call-back and the three-day wait were applied |
| 13 | Use Stripe's "thin" messages now (security, Stripe) | Pending trial T13. The page that recommends them shows them only for one unrelated message type. Meanwhile the body is never stored or logged, and a test proves it |
| 14 | Read the Owner's address from Cognito when a notice is sent, instead of storing one (customer, one option) | Not applied. The API would need AWS rights it does not have. One stored contact address is decision 30 |
| 15 | Make increases through our own API with Stripe's pending-update setting at launch (Stripe, one option) | Phase 6. The rule "the count cannot go up while payment is due" was applied now, and the leftover risk is residual 12 |
| 16 | Recommend "one active organisation per person" and build it with invitations (first draft; the simplicity review objected) | The simplicity review was followed: keep the rule as built at launch, with a staff path and a count |
| 17 | Track the fresh sign-in (SCR-24) outside the money phase (simplicity) and treat it as due before money (security) | Both are true. It is listed as its own gate before the first external customer in 11.2, not as a phase 3 build item |

### 14.1 The four checks of 16 December: what was not taken as written

Four checks were made after Michael's answers: social sign-in, the sign-in address, passkeys, and the holding screen. Their findings are in sections 4.6 to 4.8 and 6.5. These points were changed on the way in.

| # | What the check said | What this note says instead, and why |
|---|---|---|
| 1 | Passkeys: open with the authenticator app only and switch passkeys on after launch (passkey check) | In the second round: "Switch on when the test has passed on both pools and the address is final; opening does not wait for it" (decision 38). One of the check's four reasons was that the address might still change. The address check answers that if decision 3 is a TINNOX address from the start. The other reasons are the test itself. **Third round: Michael's answer goes back to what the check advised.** The first version has the authenticator app only (section 14.3) |
| 2 | The sign-in address: "do it now" (address check), and "passkeys do not force the address now" (passkey check) | Both are kept. The recommendation is a TINNOX address from the start, because it costs nothing each month. Amazon's address for good is named as a real choice. Only "Amazon's now, TINNOX's later" is advised against |
| 3 | The holding screen also covers parked screens, and decision 5 is "answered: 30 days" (holding check) | Michael decided option b for an unpaid organisation and said nothing on parked screens. "Say 30 days" was an example. So parked screens are decision 6, option (d), and the days are decision 37. Both stay PROPOSED |
| 4 | The holding screen needs "no new table" and "no job" (holding check) | True for the hold itself. But the same check's rule "no notice, no hold" needs a record of notices sent and a daily job that sends them. Both are counted here as new (section 0), with the list of organisations the job needs (section 10.1) |
| 5 | Apple could be the first social button, because Apple requires two-factor itself (social check) | Listed as a form of option C, not recommended. The second step would rest on Apple's policy, which the app cannot see at sign-in, and Apple's hidden e-mail addresses break invitations and notices |
| 6 | The two checks read one detail differently: how browsers class Amazon's shared sign-in domain | Not used. Both agree on what matters: a passkey made on Amazon's address belongs to that exact name and cannot be carried to a TINNOX name |

### 14.2 The review of the second round (16 December): findings not applied as written

Two reviewers read the second round's edit. One read it against the repo's rules and made 12 findings (1 high, 6 medium, 5 low). One read it against the vendors' pages and made 9 (1 high, 2 medium, 6 low). Each finding was checked again, in the code or on the vendor's own page, before anything was changed. **All 21 held, and none was refused.** Both high findings changed the text: a passkey that nobody can take away (sections 4.4 and 4.6, residual 19, decision 38), and the switch on each person's account (section 4.6, trial T6, decision 38). The findings below were applied with a change, or only in part.

| # | What the finding asked for (reviewer) | What this note says instead, and why |
|---|---|---|
| 1 | Say plainly: "If someone gets into an account once and adds a passkey, TINNOX cannot take it away" (rules) | It says "TINNOX cannot delete it". The other reviewer found, on AWS's pages, that staff can see that a passkey exists and can switch off "passkey counts as the second step" for one person. Whether that stops the passkey is unverified (trial T6, step 14). So "cannot delete" is certain, and "cannot take away" may turn out too strong |
| 2 | Write the staff runbook for a suspected take-over with passkeys on (rules) | The steps are written in section 4.4 as a proposal. The runbook is another document with its own owner, and this round may change only this note |
| 3 | Work out a parked screen's day from the history of the limit: "the dated audit rows, or a small per-screen date" (rules) | The notice record carries it: one open record for each parked screen, written with that screen's warning e-mail (section 6.5). Audit rows are a record, not something the product should read to decide what a screen shows. And the record is needed in any case, so that "no notice, no hold" has a meaning for a parked screen |
| 4 | "Either make the hold wait for all three notices, or say one warning is guaranteed, and two more are sent" (rules) | The second. A hold that waits for all three lets one failed reminder move the date, and needs a rule for a reminder that goes out late. It is listed as an option in decision 37, so Michael can choose it |
| 5 | Write the "sent" time only after the mail server has accepted the message (rules) | Applied, and its price is stated: if the record cannot be written after the mail went out, the same notice is sent again on the next run (section 6.1). A warning sent twice is the safe mistake |
| 6 | Audit the notice record, or list a new exemption for Michael (rules) | Audited. The exemption is not offered to Michael as an option: an audit row costs one line, and without it the audit log could not explain the day a screen changed |
| 7 | "Move decision 30 to group C, or add a pointer there" (rules) | A pointer. Rows and numbers stay where the first round put them, so earlier references to them still work |
| 8 | "Either give a real reason for keeping Amazon's address or recommend removing it once the TINNOX one is proven" (rules) | Removal, on the production pool, after trial T17. The test pool keeps both while the trial runs. Whether removal is harmless is unverified until then |
| 9 | "If managed login does not turn [the switch] on, say who will (a staff tool or a new API right)" (facts) | Not chosen here. Both are put to Michael in decision 38, with "staff, for each person who asks" recommended first, because it gives the API no AWS right. The answer is only needed if trial T6, step 13, shows that Cognito does not do it |
| 10 | Add: "relay mail needs SES's MAIL FROM and DKIM on a registered TINNOX domain" (facts) | Added as what follows from Apple's page. How SES is set for this today was not read, so that half is marked unverified. It only matters if decision 36 ever adds Apple |

**What the second round's own check could not confirm.** The CloudFormation page was read for the passkey address rule only. Apple's support page on two-factor and Stripe's pages were not read again. Everything about what Cognito really does with a passkey is still from AWS's pages and not from a trial: that is what trial T6 is for.

### 14.3 The third round (16 December): Michael's answers, and what was not written as first put

This round records Michael's further answers. Nobody reviewed it as a second reader. These are the places where an answer went against a recommendation, or where this note says something a little different from the answer as it was put.

| # | Point | What this note says, and why |
|---|---|---|
| 1 | Decision 36. The recommendation was no social sign-in at launch | Overridden by Michael: Google only, in the first version. The reasons for the recommendation stay in section 4.7, as the record of what he was told. Nothing in this note says that he accepted the gap in the second step. That is decision 40 |
| 2 | Decision 38. The second round said: switch passkeys on as soon as trial T6 has passed, and opening does not wait | Replaced by Michael's answer: the authenticator app only at launch. That is what the passkey check first advised (section 14.1, row 1). The conditions of trial T6 stay as they were |
| 3 | The invitation rule for Google was put as "Google with `email_verified` true" | Written so. The second round's caution is kept beside it: Google's own page names Google as the authority for Gmail and Google Workspace addresses only. Which of the two forms is built is left to the phase 4 build spec, after trial T19 |
| 4 | "One e-mail address, one way to sign in" | Recorded as decided, with Michael's words "Yes, do all three" and what they answered. The way it is built is not decided, and no recommendation is made before trials T20 and T21 |
| 5 | Every other recommendation | Marked "accepted for now", and never "DECIDED". The word PROPOSED was left in place in sections 1 to 11, with a rule at the top for how to read it, so that a later final answer has one place to change: section 12 |
| 6 | The pre sign-up function was put with one AWS page as its source | Two pages are named in section 4.9. The first says the function runs at a first sign-in through an outside provider and can deny the new user. The trigger source `PreSignUp_ExternalProvider`, the 5 seconds and the error text are on the second |
| 7 | The selling site's legal pages are unpublished in stage 1 | Said plainly in sections 3.1 and 11.1: real money in phase 3 and Google's check of our name both need pages that wait for the lawyer's text. The site itself is not designed here |

**What the third round read, and did not.** Two AWS pages on the pre sign-up function were read on 16 December. Nothing else was read again on the web. Everything about Google sign-in through Cognito comes from the vendors' pages as the second round's check recorded them, and from no trial. That is what trial T19 is for. The sign-in code was read again at commit `697d54f`.
