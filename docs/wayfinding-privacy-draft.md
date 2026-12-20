# Wayfinding map page: the privacy paragraph and the "About this map" text (DRAFT)

**Draft for a lawyer's read before the first external customer.** Neither text is in force or agreed with a lawyer. This is step 2.5 of `docs/wayfinding-plan.md` (section 9), which says the CMS privacy statement gains a paragraph on the map page (section 7.4, decision DEC-16).

The repository has no privacy statement yet (DEC-16 says the CMS gets its own; none is written), and no folder for legal texts, so this draft sits beside the plan. When the statement exists, the paragraph below moves into it.

## 1. The paragraph for the privacy statement

> **Map pages.** Some organisations that use TINNOX publish a map of their site, which you open by scanning a QR code or following a link. The map page does not ask for your name, contact details, a password or a payment, and it sets no cookie, stores nothing on your phone (your browser's history may keep the address you opened, as for any page), and uses no analytics or advertising. If you tap "Show my position" or "Use my position (GPS)", your phone works out where you are and the page uses that on the phone to show you the way; the position is not sent to TINNOX or to anyone else. Where you start, where you are going and what you search for stay on your phone as well. When you open a map link, TINNOX's servers record that the link was opened and add it to a daily count for that link; the count holds no address and no identifier. They do not record who you are. As with any website, the service sees the network address your phone connects from. It holds that address in memory for up to ten minutes, to limit repeated requests. If a link from your address does not open a map, the service also writes a security record, with the time, the number of failures so far and a scrambled (keyed) form of the address; it writes at most two for one address in ten minutes (when its failures start and when they pass the limit), and the address itself is not stored. These security records are not deleted on a schedule today. The map is the publishing organisation's: it chooses what the map shows and its title.

## 2. The "About this map" text on the page

This is the text in `apps/wayfinding-web/index.html`, shown to the visitor as a panel headed "About this map". `apps/wayfinding-web/src/core/about.test.ts` holds the two to each other.

> The organisation that gave you this link or code published this map and chose the title at the top of the page. TINNOX provides the page for them. To check where you are, look at your browser’s address bar: the line under the title is written by the page itself.
>
> This page never asks for your name, a password or a payment. If a page that looks like this one asks for any of them, do not enter them.
>
> This page keeps nothing on your phone. It sets no cookie, uses no storage and has no analytics. Your browser’s history may keep the address you opened, as it does for any page; delete that entry if other people use your phone. What you search for, where you start and where you are going stay on your phone.
>
> Your location is used only after you tap "Show my position" or "Use my position (GPS)". It is used on your phone to place the dot, and it is never sent anywhere. You can stop sharing it at any time in your phone's settings.
>
> As with any website, the service that runs this page sees the network address your phone connects from. It counts that the link was opened, and when, in a daily count with no address in it. It does not learn your name or where you are. If a link from your address does not open a map, the service keeps a record with a scrambled form of that address, and no more, so that it can stop someone guessing links.

(The page writes the quotation marks as curly ones; the test compares the words.)

## 3. What each sentence rests on

| Statement | Where it is true |
|---|---|
| No cookie, no storage, no service worker, no analytics, nothing loaded from another site | The page's policy (`default-src 'none'`, `connect-src 'self'`) in `apps/wayfinding-web/index.html`; plan sections 6.4 and 7.4; lint refuses the web-storage globals in browser code. |
| The page asks for no name, password or payment | Its only fields are the search of places and the vehicle's height, and nothing is submitted: the policy has `form-action 'none'`. |
| The position stays on the phone | The route is worked out in `apps/wayfinding-web/src/core/session.ts`; the one request the page makes carries the token alone (`openMap` in `apps/wayfinding-web/src/platform/map-source.ts`). |
| The position is used only after a tap | The position is asked for from the buttons (`watchPosition` in `apps/wayfinding-web/src/app.ts`), as Safari requires, and again only while the visitor has already turned it on. |
| The server counts that a link was opened, and when | Opens are counted per link and day with no address or identifier (plan 6.3, "Counts"). |
| The service sees the address, holds it in memory for up to ten minutes, and keeps only a scrambled form in a security record | The failure guard (`apps/api/src/auth/failure-guard.ts`, window `WAYFINDING_OPEN_FAILURE_WINDOW_MS` of 10 minutes, counts per address, IPv6 per /64) is in memory. `auditRejected` in `apps/api/src/routes/map.ts` writes `wayfinding.link_rejected` when an address first fails in a window and when it crosses 30: the detail is `clientFingerprint` (a keyed HMAC of the address, 16 characters, `apps/api/src/security.ts`), the failure count and a throttled flag, never the token. Request logs carry the path, never a body or an address (`apps/api/src/logger.ts`). No retention purge for audit events (`docs/security/control-matrix.md`, B11). |
| The edge keeps no address | The edge in front of the map host, the portal and the player (`infra/deploy/Caddyfile`) writes no access log, and its one global log takes the request's address fields (`remote_ip`, `client_ip`, `remote_port`) and all its headers (an `X-Forwarded-For` from the visitor's own network included) out of every line it does write, such as the error line of a request it failed (a 502 while the API is down), and blanks a signed media address's `sig`. Such a line keeps the time, the host, the method, the path and the error. `apps/wayfinding-web/src/build-checks.test.ts` holds both; tried against Caddy 2.11.9 on 2026-12-20 (plan section 14.11). |
| The browser's history may keep the address | A fragment is part of the address a browser stores for its history; the page cannot prevent it. |
| The line under the title is not a proof of where you are | The page prints its own host as text (`page-host`); a copy of the page could print another. The panel points at the browser's address bar. |
| The title is the organisation's | `publicTitle` of the map, written in the portal (plan 6.1). |

## 4. For the lawyer, and for whoever owns the rest

- **Which law.** Plan 7.4 says collecting no personal information is the simplest compliance under the Australian Privacy Principles, and that a customer that is a Victorian public body (Monash) brings the Privacy and Data Protection Act 2014. Not checked by a lawyer.
- **The address fingerprint (new in the review of this step).** The security record keeps a keyed fingerprint of the address of anyone whose link fails to open a map (one failed link is enough; at most two records an address in ten minutes), indefinitely, because audit events have no retention purge. It is not the address, but whoever holds the key (`pairingClientKeySecret`) can test a known address against it; a lawyer should say whether it counts as personal information, how long it may be kept, and whether the retention (not decided) needs a limit before the first customer. The server's behaviour is unchanged by this step; the texts say what it does.
- **"Does not learn who you are".** True of what the application keeps (an address is seen, and kept as above). The edge in front of the map host keeps none either: step 2.6 settled it on 2026-12-20 (Michael: strip the address from the edge's lines rather than change this text), and section 3 says what the edge writes for a failed request. What AWS itself records of a connection (for example VPC flow logs, which `infra/aws/environment.yml` does not switch on) is outside these texts.
- **Hosting in Australia.** The paragraph does not name a place. DEC-16 says CMS data stays in Australia; naming the region is for the lawyer and the deployment.
- **Who "the organisation" is.** The open answer carries the map's public title and no organisation name (plan 6.3), so the page says "the organisation that gave you this link or code", and the title is theirs. If a customer wants its legal name on the page, that is a change to the contract and the portal, not to this text.
- **Not covered.** The kiosk's session (phase 4), staff-only maps (phase 6), and any later page that keeps something (a favourite, a language) need their own paragraph.
