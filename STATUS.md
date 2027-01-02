---
contract: status/v2
repo: tinnox-au/tinnox-cms
initiative: TINNOX CMS
key: CMS
next_id: 341
phase: Not written yet: one sentence on what this project is and where it stands
gate: -
seeded: 17 Nov 2026 by status init
reviewed: never
---

<!-- Change this file only through the status CLI (one card per call). Every row is a card with a permanent id;
     the section it sits in is its column. No hashes, no counts. Dates are AEDT. -->

## You decide

None.

## Waiting on others

None.

## Backlog

| Id | Card | Agreed | PR | Since |
|---|---|---|---|---|
| CMS-38 | Player push channel for instant commands (reload, restart, screenshot): the player only polls today; add when a customer needs faster than the 15 s poll | proposed | - | 24 Nov 2026 |
| CMS-72 | Device player: downloads go to the supervisor in parts, no blob (cause was memory, not free space). Review PR 122; merge after PR 121; then try on the Pi | proposed | - | 7 Dec 2026 |
| CMS-76 | Proxy support on the Linux image (TR-34), deferred: optional setup line for Chromium, Node, fetcher and clock; firewall allows proxy port; address list | proposed | - | 8 Dec 2026 |
| CMS-81 | Screen off reads as a hung page: watchdog restarts the browser, update trials can't confirm and roll back (bench, release 4). Decide what a dark screen reports | proposed | - | 10 Dec 2026 |
| CMS-89 | LED image hook, next image batch, after the bench: wlr-randr in field image; kiosk-browser applies TINNOX_DISPLAY_MODE setup key. No supervisor pin | proposed | - | 11 Dec 2026 |
| CMS-92 | LED bench MC-B fixes: top-left 'Unregistered' on the revoked page for LED walls; supervisor logs a client leaving mid-stream as client_closed, not a 500 | proposed | - | 12 Dec 2026 |
| CMS-99 | Open sign-up: open a Stripe account for TINNOX (legal entity, ABN, bank account, statement name); Michael's own step | proposed | - | 16 Dec 2026 |
| CMS-108 | Open sign-up: lawyer and accountant list: terms, refund wording, privacy statement naming Stripe, GST invoices, the July 2027 subscription law | proposed | - | 16 Dec 2026 |
| CMS-146 | Directory: player release and end-to-end test (plan slices 4 and 7), then turn on DIRECTORY_APPS_ENABLED; waits for wayfinding step 3.3 | proposed | - | 22 Dec 2026 |
| CMS-167 | Wayfinding: database indexes for the link and map counts, the closures list and the publish history, before many customers use it (needs a migration) | proposed | - | 24 Dec 2026 |
| CMS-170 | A device in the field reports when its read-only root or its firewall is not in force (supervisor and CMS contract; from the image review, hardening-F2) | proposed | - | 24 Dec 2026 |
| CMS-177 | Wayfinding bench check, put off: restart the Pi with no network; the map must come back (run sheet S13) | proposed | - | 25 Dec 2026 |
| CMS-182 | Wayfinding on screens: the designer's look at the map page (names in narrow shops, unused space, font, long directory) | proposed | - | 26 Dec 2026 |
| CMS-196 | Linux player: update the system without a visit (two-copy image), before any card goes to an unattended site; takes over CMS-95, its RES-105 fix and web gate | proposed | - | 26 Dec 2026 |
| CMS-220 | Wayfinding gap 3b: a place kind for emergency exits and emergency phones (format change and a player release) | proposed | - | 27 Dec 2026 |
| CMS-221 | Wayfinding gap 4a: opening hours and a short description of a place on the phone (migration and a public answer change) | proposed | - | 27 Dec 2026 |
| CMS-222 | Wayfinding gap 4b: shop logos on the phone, PNG first (upload, migration and a public route; short design first) | proposed | - | 27 Dec 2026 |
| CMS-223 | Wayfinding gap 4c: open or closed now, and dated offers and events on a place, on the phone (after 4a) | proposed | - | 27 Dec 2026 |
| CMS-225 | Wayfinding gap 5b: import a CAD floor plan (DXF) to trace and turn into rooms (after 2d and 2e) | proposed | - | 27 Dec 2026 |
| CMS-226 | Wayfinding gap 6: opening hours and logos on screens and kiosks, in one player release (after 4a and 4b) | proposed | - | 27 Dec 2026 |
| CMS-227 | Wayfinding gap 7a: the phone page in a second language, checked by a native speaker | proposed | - | 27 Dec 2026 |
| CMS-228 | Wayfinding gap 7b: place names, and the touch kiosk, in a second language (after 7a) | proposed | - | 27 Dec 2026 |
| CMS-229 | Wayfinding gap 8a: the map inside a customer's website (changes the page's framing rule) | proposed | - | 27 Dec 2026 |
| CMS-231 | Wayfinding gap 8c: keep the map on the phone for a second visit with no internet (changes 'the page keeps nothing') | proposed | - | 27 Dec 2026 |
| CMS-232 | Wayfinding gap 8d: staff-only maps behind sign-in | proposed | - | 27 Dec 2026 |
| CMS-233 | Wayfinding gap 8e: a public read-only API for a customer's developers (needs service tokens) | proposed | - | 27 Dec 2026 |
| CMS-234 | Wayfinding gap 8f: an evacuation view on kiosks and screens (after 3b; reverses text-only emergency messages) | proposed | - | 27 Dec 2026 |
| CMS-235 | Wayfinding gap 9a: reports of the places visitors ask for (only when a customer asks, after a privacy review; W8) | proposed | - | 27 Dec 2026 |
| CMS-236 | Wayfinding gap 9b: live room booking and calendar connections (first customer's system only) | proposed | - | 27 Dec 2026 |
| CMS-237 | Wayfinding gap 9c: a kiosk on a customer's own Windows PC (after the touch screen test; W15) | proposed | - | 27 Dec 2026 |
| CMS-238 | Wayfinding gap 9d: speech on the kiosk for visitors who cannot see it (K11; needs hardware and a design) | proposed | - | 27 Dec 2026 |
| CMS-239 | Wayfinding gap 9e: a live position indoors, as a paid pilot (W6; needs an app and equipment on each floor) | proposed | - | 27 Dec 2026 |
| CMS-241 | Linux screens read manifest version 8 (event dates, text styling): small third pull request after CMS-199 and CMS-200, then two device releases | proposed | - | 27 Dec 2026 |
| CMS-252 | Licence payment, full version: an Owner's Billing page, card payment in the portal and renewal that the customer turns on (payment items 36 to 38) | proposed | - | 29 Dec 2026 |
| CMS-253 | Schedules: the default of a schedule may be a layout too (third part of CMS-203: a migration and one new column permission) | proposed | - | 29 Dec 2026 |
| CMS-263 | Wayfinding phone page: when a closure makes another defibrillator or first aid point the nearest, say so and keep naming the one behind the closed path | proposed | - | 30 Dec 2026 |
| CMS-271 | Touch kiosk, 15.6 inches: a route over three or more levels has no room for its steps on the first page | proposed | - | 31 Dec 2026 |
| CMS-302 | Reflash the bench and pilot devices with the new image once it passes on the bench (each is paired again), before any unattended site | proposed | - | 1 Jan |
| CMS-307 | Map editor: the tests that stop a hurried tap from showing a hidden room depend on the computer's speed | proposed | - | 1 Jan |
| CMS-329 | Audit: tag.delete can record a wrong removedFrom count when a screen edit adds or removes the tag while the delete waits (found in the review of PR 535) | proposed | - | 2 Jan |
| CMS-330 | Tags: two hard media deletes and two tag deletes can still deadlock (reproduced in the work on PR 535); one lock order for a media delete and its tags | proposed | - | 2 Jan |
| CMS-332 | Portal: a banner above the page (emergency, licence, end of session, new build) pushes an open row menu down, so a click can land on another action | proposed | - | 2 Jan |
| CMS-333 | Late tags still move rows or cards: Screens list on a phone, playlist editor library, Media library on a desktop, and after Try again in the library | proposed | - | 2 Jan |
| CMS-334 | Phone: screens in the picker and the emergency panel move when the text Last report gets longer, for example from 9 to 10 seconds | proposed | - | 2 Jan |
| CMS-335 | Playlist library: Refresh, Retry and the notice that a list failed still move cards someone is about to press | proposed | - | 2 Jan |
| CMS-338 | Release tool: refuse the 14 weak Ed25519 key encodings and an off-curve key when it builds or signs a key set or a roots file (found by the table test, PR 541) | proposed | - | 2 Jan |

## To do

| Id | Card | Agreed | PR | Since |
|---|---|---|---|---|
| CMS-45 | Poteto step 37: add End-to-end to the ruleset on main once 20 nightly runs pass at first attempt, each job under 30 min (D14) | Michael 29 Nov 2026 | - | 29 Nov 2026 |
| CMS-191 | Production AWS account of its own: people's access, action record first, Melbourne allowed, deploy stack, and a deploy workflow for a second environment | Michael 26 Dec 2026 | - | 26 Dec 2026 |
| CMS-107 | Open sign-up: production sign-in pool: e-mail sign-in name, authenticator app required, pages on auth.tinnox-one.com.au (with CMS-37) | Michael 26 Dec 2026 | - | 26 Dec 2026 |
| CMS-194 | Keep daily play totals 25 months for every customer: a migration and a setting, within about 90 days of the first customer's first play | Michael 26 Dec 2026 | - | 26 Dec 2026 |
| CMS-260 | After a database restore: update the restored database without starting the service (a migrate-only release), before the first real customer deletion | Michael 30 Dec 2026 | - | 30 Dec 2026 |
| CMS-318 | Build one new device image after the shrink work (CMS-164): it carries the updater fixes (PRs 512, 514, CMS-311, 312, 313); bench run first, then CMS-302 | Michael 1 Jan | - | 1 Jan |

## In progress

| Id | Card | Agreed | PR | Since |
|---|---|---|---|---|
| CMS-37 | Deploy the CMS to production: agree the deployment plan first (data stays in Australia, stability, scalability, security), then the first production release | Michael 25 Nov 2026 | - | 25 Nov 2026 |
| CMS-42 | Native Linux player (Epic F): media on disk outside browser storage, boot start, crash recovery, read-only root, remote update, offline wipe on revoke | Michael 3 Dec 2026 | - | 3 Dec 2026 |
| CMS-59 | Linux player, remaining: first-boot setup (step 14), player updates code (15), the CM5 (17), hardware tests T1 to T5 | Michael 3 Dec 2026 | - | 4 Dec 2026 |
| CMS-17 | Audio and PDF media (stage C): the Planned Audio and Documents entries in Media | Michael 9 Dec 2026 | - | 9 Dec 2026 |
| CMS-84 | LED bench round 1: Pi 5 into a NovaStar MCTRL300 (EDID, signal lock, RGB range, content rectangle, hotplug, soak), then TB40/TB50 | Michael 10 Dec 2026 | - | 10 Dec 2026 |
| CMS-18 | Web pages on screens (stage C): sandboxed, off by default per organisation; needs the P2-06 threat review first, like CMS-3 | Michael 13 Dec 2026 | - | 13 Dec 2026 |
| CMS-112 | Wayfinding milestone: indoor and outdoor maps on touch kiosks, phones and screens (docs/wayfinding-plan.md, decisions W1 to W17) | Michael 18 Dec 2026 | - | 18 Dec 2026 |
| CMS-113 | Wayfinding phase 0: stage 1A landed; Michael's phone walk with his private test map (step 0.4) still to do | Michael 18 Dec 2026 | #201 | 18 Dec 2026 |
| CMS-114 | Wayfinding phase 1: format 2 and the engine landed, with the look step; Michael's measurements on a phone and the Pi 5 (step 1.7) still to do | Michael 18 Dec 2026 | #202 | 18 Dec 2026 |
| CMS-116 | Wayfinding phase 2: maps in the CMS, the public link, the test site (plan steps 2.1 to 2.8) | Michael 18 Dec 2026 | - | 18 Dec 2026 |
| CMS-106 | Open sign-up phase 2: e-mail in production, contact address per organisation, warning e-mails for the holding screen (extends CMS-35, CMS-27) | Michael 21 Dec 2026 | - | 21 Dec 2026 |
| CMS-117 | Wayfinding phase 3: maps on screens | Michael 21 Dec 2026 | #256 | 21 Dec 2026 |
| CMS-118 | Wayfinding phase 4: the touch kiosk | Michael 22 Dec 2026 | - | 22 Dec 2026 |
| CMS-154 | Touch kiosk image: lockdown checks, touch feature and the test image for the panel test (kiosk note K4) | Michael 23 Dec 2026 | - | 23 Dec 2026 |
| CMS-164 | Linux player image: review, fix and shrink (smaller download, flashed image and root), with a boot test and guards first; bench Pi checks before any release | Michael 24 Dec 2026 | - | 24 Dec 2026 |
| CMS-102 | Open sign-up phase 3, smaller version: staff write an offer, the customer pays a Stripe invoice, and the licence switches on by itself | Michael 26 Dec 2026 | - | 26 Dec 2026 |
| CMS-3 | Apps that use outside data (weather and similar); needs the P2-06 threat review first | Michael 27 Dec 2026 | - | 27 Dec 2026 |
| CMS-206 | Wayfinding: close the gaps with Mappedin, in nine stages, easy and not security critical first | Michael 27 Dec 2026 | - | 27 Dec 2026 |
| CMS-242 | Sound on screens: videos play with sound, with volume and mute set in the CMS (research and scope first, then build) | Michael 27 Dec 2026 | - | 27 Dec 2026 |
| CMS-243 | Wayfinding phone page: fix the 12 accessibility problems of the CMS-218 audit (comment on pull request 390), then a person's VoiceOver and TalkBack passes | Michael 28 Dec 2026 | - | 28 Dec 2026 |
| CMS-192 | Our own encryption key for the production database and the server's data disk: a setting in database.yml and environment.yml, before either is created | Michael 26 Dec 2026 | - | 29 Dec 2026 |
| CMS-35 | Provider review for alert e-mail: name the reviewed SMTP host; production sends no alert e-mail until then (poteto D23) | Michael 29 Dec 2026 | - | 29 Dec 2026 |
| CMS-168 | Touch kiosk: ask about closures about once a minute, before any customer gets a touch kiosk; until then touch stays off at real sites | Michael 30 Dec 2026 | - | 30 Dec 2026 |
| CMS-216 | Wayfinding gap 2e: draw rooms and shops in the map editor | Michael 28 Dec 2026 | - | 30 Dec 2026 |
| CMS-224 | Wayfinding gap 5a: draw and change walking paths in the map editor (the largest piece; design note first) | Michael 28 Dec 2026 | - | 31 Dec 2026 |
| CMS-193 | Production's own numbers before the first customer: database disk limit, low-space warning, days of backups, days of server logs | Michael 26 Dec 2026 | - | 31 Dec 2026 |
| CMS-251 | Listen to the portal with VoiceOver or NVDA before customers rely on it; start with the schedule editor | Michael 28 Dec 2026 | - | 31 Dec 2026 |
| CMS-313 | Device update: a release below the floor is never started as the fallback; a withdrawn release does not run again (frozen code, same new image) | Michael 1 Jan | - | 2 Jan |
| CMS-339 | Layout editor: a nudge of a zone's corner can give a value below zero; the property test found it on main's CI (seed and case in the card's note) | Michael 2 Jan | - | 2 Jan |

## In review

| Id | Card | Agreed | PR | Since |
|---|---|---|---|---|
| CMS-75 | Wi-Fi recovery (CMS-74): check the 2025 brcmfmac SAE kernel fix first; then stuck-WPA3 recovery in tinnox-wifi-backstop, 50+ boot bench run | Michael 8 Dec 2026 | #127 | 8 Dec 2026 |
| CMS-77 | Card wear round 2: Chromium profile in RAM; journald SyncIntervalSec 1min to 5-15min; measure on Pi (now 1.96 MiB/min, aim under 0.5) | Michael 8 Dec 2026 | #129 | 8 Dec 2026 |
| CMS-185 | Wayfinding on screens: prepare a large map about three times faster, same routes; its time on the Pi 5 still to measure | Michael 26 Dec 2026 | #356 | 26 Dec 2026 |
| CMS-195 | Tool that deletes a departed customer's data (90 + 90 days, started by staff): design first, then build, before the first external customer | Michael 26 Dec 2026 | #485 | 1 Jan |
| CMS-331 | Emergency message: a status request that never answers stops every message, even to all screens; Review says the screens are not loaded yet | Michael 2 Jan | #544 | 2 Jan |
| CMS-340 | Emergency message on an iPhone: a double tap on Review may send at once, before the confirmation is read; try it on a real iPhone, then guard it | Michael 2 Jan | #544 | 2 Jan |

## Done, last 14 days

| Id | Date | Outcome | PR |
|---|---|---|---|
| CMS-337 | 2 Jan | Release gates: recorded planted faults for deploy-guard and the workflow shape checks; the image tag's test job runs without the npm cache | #542 |
| CMS-336 | 2 Jan | Frozen readers: a table test where every field of a signed release and key set is removed, replaced by odd values or doubled, against a written specification | #541 |
| CMS-328 | 2 Jan | Update tool: channel-move refuses, unless confirmed, when no other channel already offers that release | #534 |
| CMS-327 | 2 Jan | Tags: lock the tags to add before deleting a screen's join rows, so a tag delete and a screen edit cannot deadlock; one example test | #535 |
| CMS-326 | 2 Jan | Review router: rules for device code, shell files and changed pins; a does-it-hold-less question for checks; a test that every named command runs in CI | #533 |
| CMS-325 | 2 Jan | Deploy: a check-only migration run before the API stops; kill tests for the outage window; release.sh crash sweep Deploy needs; deploy.yml shape test | #530 |
| CMS-324 | 2 Jan | One run by hand of zizmor and cfn-lint on the signing and deploy workflows and the templates; a gate only if it finds something | - |
| CMS-323 | 2 Jan | API: a deadlock victim (40P01) answers 503 with Retry-After, not 500 (reverses one sentence of the step 26 ruling) | #531 |
| CMS-322 | 2 Jan | Shell: rewrite the fail-open guards and bootstrap.sh:253; ShellCheck on in actionlint; npm run check:shell; narrow RES-51 | #529 |
| CMS-321 | 2 Jan | Isolation: catalogue test reads the crossOrg flag; cross-org test compares headers; no never in a type assertion; enterOrg once only (closes RES-07) | #532 |
| CMS-320 | 2 Jan | Wire pins: the JSON Schema of each answer a released player parses strictly, pinned per answer and version, in the unit job | #528 |
| CMS-319 | 2 Jan | Device update: in repair mode a release folder that stays unreadable is moved aside and fetched again (changes the rule that it is kept); before the new image | #540 |
| CMS-317 | 2 Jan | Playlist library and layout dialog: a web page or map card moves when apps answer later, so a click can add the wrong item | #537 |
| CMS-316 | 2 Jan | Screens list: a notice that appears above the table pushes an open row menu down, so a click can land on another action | #536 |
| CMS-315 | 2 Jan | Screen picker and emergency message: tags that arrive late move the rows of screens while someone is about to tick one | #538 |
| CMS-314 | 2 Jan | Media library: while files are processed the list sorts itself again every 2 s, so an open row menu moves and a click can land on another action | #539 |
| CMS-312 | 2 Jan | Device update: a release whose release.json is damaged on the card can be installed again, fixed in the same new image | #523 |
| CMS-311 | 2 Jan | Device update: a release started after lost files has the next installed release behind it as its fallback, worse case recorded as a residual (new image) | #522 |
| CMS-310 | 2 Jan | Screens list: rows change places by themselves while a row's menu is open, so a click can land on another action of that row | #526 |
| CMS-309 | 1 Jan | CI downloads every npm package again in most jobs: the secret scan saves an empty package cache first | #524 |
| CMS-308 | 1 Jan | Layout dialog: with no filter on, the files move up when apps, web pages or maps arrive late, as the dialog grows from its middle | #525 |
| CMS-306 | 1 Jan | Flaky test: org-delete-plays.test.ts expects no deleted play rows left after the clean-up; failed once on main | #513 |
| CMS-305 | 1 Jan | Playlist library: files move down when the note about apps appears with a folder or tag filter on | #516 |
| CMS-304 | 1 Jan | Menus: when the page cannot scroll, an open menu stays put while its button moves | #517 |
| CMS-303 | 1 Jan | Wayfinding web: a quick second arrow press can focus a place hidden under the zoom buttons | #519 |
| CMS-301 | 1 Jan | Linux updater dead end, part 2: the fix (three changes), the case fault in the release reader, the pin moves; launcher protocol stays 1 | #512 |
| CMS-300 | 1 Jan | Deploy script: the data fetcher's temporary settings file (it holds the weather key) is removed after an interrupted release, as the API's now is | #520 |
| CMS-299 | 1 Jan | Component tests that fail by chance on a busy Mac: five in four files, seen in one full run for CMS-289 and green in the run before | #518 |
| CMS-298 | 1 Jan | Device update: a held release refused as revoked gives way to a verified copy of the same release (stage.ts); goes in the new image with the dead-end fix | #514 |
| CMS-297 | 1 Jan | Linux updater dead end, part 1: the search of the updater's decisions, the missing tests for frozen code, and the candidate fixes with a question sheet | #508 |
| CMS-295 | 1 Jan | Key revocation: runbook step and tool check, so devices are not stranded until their releases are signed again; due before the first image tag | #501 |
| CMS-294 | 1 Jan | Device image release waits for green CI on its commit; due before the first image tag | #502 |
| CMS-293 | 1 Jan | Deploy script: release.sh removes its leftover temporary settings files, before the first production release | #503 |
| CMS-292 | 1 Jan | Web player: complete the clean-up when a screen is unregistered (detail in the pull request once merged) | #509 |
| CMS-291 | 1 Jan | Catalogue test pins the definition of app_org_id(), the function every tenant policy calls | #499 |
| CMS-290 | 1 Jan | User guide: explain an event's first and last day, and a heading's text size, weight and alignment (text only) | #497 |
| CMS-289 | 1 Jan | Portal: buttons with the same name get different names for a screen reader (zone media, Cancel in Move to folder, Dismiss) | #500 |
| CMS-288 | 1 Jan | Portal: customers no longer read the internal words 'Planned for stage B' and 'stage C' | #507 |
| CMS-287 | 1 Jan | Screens list and playlist library: no wrong count while the rest is still loading (for example '0 of 5 screens') | #504 |
| CMS-286 | 1 Jan | Screen page: the 'Change content' menu can still close by itself (browser test 12-layouts-portal, 'Push to this screen', failed once on PR 494) | #505 |
| CMS-285 | 1 Jan | Flaky phone map test on a busy Mac: markers.browser.test.ts, 'is not between the line for no internet and the foot of the map', passed on rerun | #506 |
| CMS-284 | 1 Jan | Media library: a tablet keeps the Kind and Modified columns when files are from last year | #489 |
| CMS-283 | 1 Jan | Wayfinding: 'sharper left' can turn into 'gentler left' when a path is drawn the other way and two paths share their first points (random test, CMS-272) | #515 |
| CMS-282 | 1 Jan | LED install guide: add what the bench test on real LED modules found, and correct what is out of date (text only) | #488 |
| CMS-281 | 1 Jan | Portal: keyboard focus stays in place after 'Try again' on a file's preview, and two search and error messages reach a screen reader | #492 |
| CMS-280 | 1 Jan | Playback report: say when the chosen dates are older than the playback we keep (93 days), so an old period does not read as if nothing played | #494 |
| CMS-279 | 1 Jan | CI: the shipped-image check fails when ffmpeg.org drops the connection while the image downloads ffmpeg (PR 480, 31 Dec) | #487 |
| CMS-278 | 1 Jan | After Assign only, the result says how many screens were newly assigned and how many had the content already | #483 |
| CMS-275 | 1 Jan | Playlist editor: a screen reader hears which copy of an item a control belongs to; and two small texts are corrected (open findings of PR 425) | #482 |
| CMS-272 | 1 Jan | Random test 'reversing the direction a path is drawn in' fails by chance, 1 run in 2,000: allow for the rule on two equally near points; engine stays | #491 |
| CMS-250 | 1 Jan | Wayfinding: tell two places of one name on the same level apart in the touch kiosk's list, with the next player release | #493 |
| CMS-277 | 31 Dec 2026 | Portal: correct three sentences: 'The file is 200 MB; the upload limit is 200 MB', 'All 1 screens', and 'Fix the file' when the file is not the problem | #479 |
| CMS-276 | 31 Dec 2026 | Schedule editor: a screen reader hears when an event is moved, added or removed, and what each 'Open' link opens (open findings of PR 425) | #480 |
| CMS-274 | 31 Dec 2026 | CI: integration part 2 reaches its 25-minute limit; cancelled twice on 31 Dec with every test passed (PR 473 and the CMS-216 branch) | #478 |
| CMS-273 | 31 Dec 2026 | Flaky browser test: 26-wayfinding-portal, 'an Editor makes a link': it looks for the link's name while the code window still closes (seen on PR 475) | #481 |
| CMS-270 | 31 Dec 2026 | Two phone page browser tests fail on a busy computer: they read the map after a fixed second, not once it is at rest | #473 |
| CMS-269 | 31 Dec 2026 | Flaky component test: pages.a11y.test.tsx, 'at 768 px, /schedules/:id: schedule editor (light)', passed only at the second try (seen on PR 453) | #470 |
| CMS-268 | 31 Dec 2026 | Push to one or many screens in one press (Push this playlist), with ticked screens always visible | #477 |
| CMS-267 | 31 Dec 2026 | Wayfinding directions: a random test said a turn to the wrong side once in CI. Make CI keep the case, then find out if it is real (PR 452's run) | #471 |
| CMS-266 | 31 Dec 2026 | Flaky browser test: 24-web-pages-player, 'the emergency message covers a frame': 'the web layer went away' (seen on PR 452) | #475 |
| CMS-265 | 30 Dec 2026 | Flaky browser test: LayoutEdgeOffer.test.tsx, 'waits until typing stops or the field is left' (CMS-259), passed only at the second try on PR 450 | #456 |
| CMS-264 | 30 Dec 2026 | Flaky browser test: 12-layouts-portal, 'assigning a playlist to the screen': the Change content menu redraws as it is clicked (PR 449, a docs change) | #456 |
| CMS-262 | 30 Dec 2026 | Wayfinding map editor and publish dialog: fix what the review of removing a place found (435), first the defibrillator nobody is told about | #448 |
| CMS-261 | 30 Dec 2026 | Wayfinding phone page: fix what the review of several stops and several buildings found (430, 434) | #445 |
| CMS-259 | 30 Dec 2026 | Layout editor: typing an edge can move the zones that touch it, as dragging does (Editor trial, 29 Dec) | #438 |
| CMS-258 | 30 Dec 2026 | Layout editor: the preview shows a zone's picture as the screen will, with bars (Contain) or cut to fill (Cover) (Editor trial, 29 Dec) | #437 |
| CMS-257 | 30 Dec 2026 | Layouts: small wording and size fixes from the Editor trial of 29 Dec (five points in the card) | #439 |
| CMS-256 | 30 Dec 2026 | Screen page: the content preview draws all zones of a layout, not the main zone over the whole screen (Editor trial, 29 Dec) | #440 |
| CMS-255 | 30 Dec 2026 | Layouts: assign a layout to screens and push it from the layout itself, as a playlist can; today only from each screen's page (Editor trial, 29 Dec) | #441 |
| CMS-230 | 30 Dec 2026 | Wayfinding gap 8b: read the directions aloud on the phone, with voices on the phone only | #455 |
| CMS-217 | 30 Dec 2026 | Wayfinding gap 2f: remove places in the editor, and add places from a CSV list | #443 |
| CMS-254 | 29 Dec 2026 | Test server: the release of 29 December is live, with event dates and text styling switched on; layouts in schedules stay off | - |
| CMS-249 | 29 Dec 2026 | Media library: add several selected files to a playlist at once, in one save | #428 |
| CMS-213 | 29 Dec 2026 | Wayfinding gap 2b: several stops in one route on the phone, one leg at a time with a Next stop button | #430 |
| CMS-212 | 29 Dec 2026 | Wayfinding gap 2a: maps of several buildings, floors grouped by building on the phone (up to today's 30 floors) | #434 |
| CMS-205 | 29 Dec 2026 | Media worker: try our own smaller ffprobe (MP4 reader and H.264 only), with a weekly check for new ffmpeg fixes | #391 |
| CMS-203 | 29 Dec 2026 | Schedules: an event can show a layout (design first, then build after manifest version 8 is on main) | #393 |
| CMS-189 | 29 Dec 2026 | Media worker hardening: refuse uploads if the sandbox fails, limit ffprobe, fix the PDF library, scan image and C helper; then plan a Rust trial | #376 |
| CMS-148 | 29 Dec 2026 | Triage the SAST discovery alerts (password hash, property injection, clear-text logging, file races): fix, dismiss with a reason, or promote | #269 |
| CMS-79 | 29 Dec 2026 | Before the first production release: rehearsal run of the Player release workflow, signing through KMS against throwaway trust | #368 |
| CMS-78 | 29 Dec 2026 | Playback report daily totals (play_day): needed before a fleet near 100 screens; until then a too-large report is refused clearly | #285 |
| CMS-27 | 29 Dec 2026 | Ask TINNOX whether DEC-13 (data stays in Australia) allows alert e-mails to mailboxes outside Australia (poteto D23) | #433 |
| CMS-248 | 28 Dec 2026 | Duplicate a schedule from the Schedules list: the copy keeps the default playlist, events, days, times and dates, and is assigned to no screen | #426 |
| CMS-247 | 28 Dec 2026 | User guide for customers: step-by-step help for the portal, with screenshots of invented data; where it is published is decided later | #411 |
| CMS-246 | 28 Dec 2026 | Playlists: a preview in the portal that plays the playlist in order, with its real times, at the shape of a chosen screen | #412 |
| CMS-245 | 28 Dec 2026 | Schedules: a week calendar in the schedule editor (view only): what plays when, overlaps, and events that can never play | #413 |
| CMS-244 | 28 Dec 2026 | Wayfinding directions: say which way to set off where a step now says 'look at the map' (audit finding F1), on the phone and the kiosk | #408 |
| CMS-219 | 28 Dec 2026 | Wayfinding gap 3a: report of how often each link is opened, by day, with a CSV (nothing new is collected) | #418 |
| CMS-215 | 28 Dec 2026 | Wayfinding gap 2d: a floor plan picture to trace over in the map editor; it stays in the browser and is never sent | #409 |
| CMS-214 | 28 Dec 2026 | Wayfinding gap 2c: a 3D look of the map on the phone; a half-day trial first (reverses the plan's 'no 3D') | #400 |
| CMS-209 | 28 Dec 2026 | Wayfinding gap 1c: an automatic accessibility check of the phone page on every change | #390 |
| CMS-208 | 28 Dec 2026 | Wayfinding gap 1b: the phone page says when there is no internet and that the open map still works, with a test that cuts the network | #388 |
| CMS-207 | 28 Dec 2026 | Wayfinding gap 1a: a Share this route button on the phone page | #384 |
| CMS-181 | 28 Dec 2026 | Wayfinding: tell two places of one name on the same level apart in the kiosk's and the phone's lists | #424 |
| CMS-180 | 28 Dec 2026 | Wayfinding: settle the open points of plan 14.55 before the IMDF import is offered to anyone | #415 |
| CMS-6 | 28 Dec 2026 | Screen-reader listening pass (VoiceOver or NVDA) on the portal before customers rely on it; start with the schedule editor | #425 |
| CMS-240 | 27 Dec 2026 | Player: a push no longer cuts the first picture of its own playlist short | #387 |
| CMS-218 | 27 Dec 2026 | Wayfinding gap 2g: accessibility audit of the phone page (WCAG 2.2 AA) with a report; a person does the VoiceOver and TalkBack passes | - |
| CMS-211 | 27 Dec 2026 | Wayfinding gap 1e: add a place in the map editor (not a defibrillator, first aid or assembly point yet) | #389 |
| CMS-210 | 27 Dec 2026 | Wayfinding gap 1d: a link and QR code that lead to one room or shop, for calendar invitations and signs | #386 |
| CMS-204 | 27 Dec 2026 | Wayfinding phone page: four faults found on the iPhone and iPad (results under the bar, autocorrect, names over each other, a lift shown as stairs) | #383 |
| CMS-202 | 27 Dec 2026 | The create dialog offers eight starting shapes, each with a drawing; merged to main, not deployed by this change | #371 |
| CMS-201 | 27 Dec 2026 | Merged on Michael's word, CI green, reviewed; not tried in Safari, Firefox, a real screen reader or on a touch screen | #373 |
| CMS-200 | 27 Dec 2026 | Text app: size, weight and alignment, in manifest version 8; switched off until the screens read it | #385 |
| CMS-199 | 27 Dec 2026 | Schedules: optional start and end dates on an event (manifest version 8 with its base) | #375 |
| CMS-197 | 27 Dec 2026 | Wayfinding: fix three review findings: kiosk keeps a visitor's choice, closure check runs out of memory, layer order can choose the route | #369 |
| CMS-179 | 27 Dec 2026 | Wayfinding tests left over: over 100 emergency signs on one level, a whole site west of Greenwich, float noise in nearerJunction | #399 |
| CMS-169 | 27 Dec 2026 | CI: npm run lint reached its 6 GB memory limit on a runner (kiosk pull request, 24 Dec); measure what lint needs and fix it before it stops every pull request | #401 |
| CMS-163 | 27 Dec 2026 | Portal delete dialogs show an old refusal again when opened a second time on the same row (e.g. DeleteAppDialog); fixed in the four wayfinding dialogs already | #398 |
| CMS-198 | 26 Dec 2026 | Layout editor: fill a zone with media or an app without leaving the editor | #372 |
| CMS-190 | 26 Dec 2026 | Wayfinding: 43 route questions with answers as plain JSON, so another route engine can be held to them; the interface stays as it is | #362 |
| CMS-188 | 26 Dec 2026 | Layouts: duplicate a layout from the list | #360 |
| CMS-187 | 26 Dec 2026 | Layout editor: separate the look from the logic, so a new design replaces only the visible part | #359 |
| CMS-186 | 26 Dec 2026 | Player requests cost the database about half: PostgreSQL reuses the plans of the statements screens send all day; not yet measured on RDS | #358 |
| CMS-184 | 26 Dec 2026 | Layout editor: swap two zones by dragging, and from a zone's menu | #357 |
| CMS-183 | 26 Dec 2026 | Layout editor: playlist pictures inside the zones on the preview (narrows SH-36) | #354 |
| CMS-176 | 26 Dec 2026 | Wayfinding: drag and drop a map file onto the import window, as Add media does | #353 |
| CMS-174 | 26 Dec 2026 | Wayfinding on screens: refine the look after the bench test (label size and overflow, unused space, hidden signs, long directory) | #351 |
| CMS-162 | 26 Dec 2026 | Licence quality swarm: Opus 5.6 reviews, fixes and simplifies every licence part, merged and unmerged | #355 |
| CMS-178 | 25 Dec 2026 | Portal: a notice 10 minutes before the 8-hour session limit, so unsaved changes can be saved in time | #349 |
| CMS-175 | 25 Dec 2026 | Portal: cancelling the file picker closes the window behind it (Import map file, Add media); it should stay open | #344 |
| CMS-173 | 25 Dec 2026 | Layout editor: fix what the usability test found (failed save out of view, lost edits at session end, gaps, handles, warnings, preview in view) | #341 |
| CMS-156 | 25 Dec 2026 | Wayfinding quality swarm: Fable reviews, fixes and simplifies every part (engine, format, API, phone page, portal, screens and kiosk) | #350 |
| CMS-155 | 25 Dec 2026 | Wayfinding phase 5: customers keep their maps (place editing, closures, history, export, emergency places, place list as CSV) | #336 |
| CMS-172 | 24 Dec 2026 | Layout editor: optional zone names and zone edges in pixels (plan question 7) (docs/portal-v2/layout-canvas-editor-plan.md) | #328 |
| CMS-171 | 24 Dec 2026 | Player: no black line between two video zones that touch on a turned, scaled screen (found in the review of #305) | #326 |
| CMS-166 | 24 Dec 2026 | Portal: alert confirm page takes up a second link in the same tab and keeps the focus; polls go on after the computer's clock is set back | #327 |
| CMS-165 | 24 Dec 2026 | Portal keyboard focus: dismissing a notice, or Clear search in an empty list, no longer drops focus to the page body; error summaries show the focus ring | #318 |
| CMS-161 | 24 Dec 2026 | Editor review C: the layout editor's UI, its pointer, keyboard and save paths | #304 |
| CMS-160 | 24 Dec 2026 | Editor review D: the layout server side (API route, contract, domain, player boxes), security review, fixes and refactor | #305 |
| CMS-159 | 24 Dec 2026 | Editor review B: the layout draft model (apps/portal/src/lib/layouts.ts), review, fixes and refactor | #303 |
| CMS-158 | 24 Dec 2026 | Review, fix and refactor the layout editor's geometry and Undo history (area A of the editor quality round) | #306 |
| CMS-157 | 24 Dec 2026 | Flaky YubiKey PIN terminal test: the harness reads what the child left after it exits (Linux race), blocked PR 280 | #302 |
| CMS-138 | 24 Dec 2026 | Sign-in: after a "no access" answer, Sign in returns the same account at once (Cognito's session), so the person cannot switch account | #275 |
| CMS-134 | 24 Dec 2026 | Alert confirm page: confirm only on a button press, as the licence page does; activity words 'Alert address confirmed from its link' | #280 |
| CMS-111 | 24 Dec 2026 | Portal phone and tablet follow-ups: Playback notes line on phones, iPhone notch insets, emergency form focus, /licence at phone width | #287 |
| CMS-153 | 23 Dec 2026 | Schedule editor: true save toast (same sentence as the layout editor) | #278 |
| CMS-152 | 23 Dec 2026 | Layout editor: true save toast (plan question 8, option b) | #276 |
| CMS-151 | 22 Dec 2026 | /review-change command: changed paths mapped to their local checks, AGENTS.md section and human judgements (SAST plan step 11) | #271 |
| CMS-150 | 22 Dec 2026 | GitHub settings: shipped-image check required on main; secret scanning, push protection, Dependabot alerts and security updates on | - |
| CMS-149 | 22 Dec 2026 | Layout editor slice 4: warn about screens that use the layout; default preview shape (stacked on CMS-147) | #272 |
| CMS-147 | 22 Dec 2026 | Layout editor slice 3: Fill width and Fill height in a zone's actions menu (stacked on CMS-145) | #267 |
| CMS-145 | 22 Dec 2026 | Layout editor slice 2: drag zone edges on the preview, select, snap (stacked on CMS-144) | #266 |
| CMS-144 | 22 Dec 2026 | Layout editor slice 1: zone edges by number, 2 to 4 zones, Undo (docs/portal-v2/layout-canvas-editor-plan.md) | #261 |
| CMS-143 | 22 Dec 2026 | SAST step 7: promote the triaged queries into a required Semantic SAST job in ci.yml, registered in controls.json (ci-step) | #264 |
| CMS-142 | 22 Dec 2026 | Directory app: a built-in app type for tenant directory boards, edited like a spreadsheet (docs/portal-v2/directory-app-plan.md) | #263 |
| CMS-136 | 22 Dec 2026 | Sign-in: password reset by e-mail, a lost authenticator reset by staff with a one-day temporary password, and the sign-in page's guide | #253 |
| CMS-129 | 22 Dec 2026 | Downloader tests wait on the downloader's own signal (its attempt report, its part bytes), not vi.waitFor's 1 s over real I/O | #242 |
| CMS-141 | 21 Dec 2026 | Test: the worker liveness test takes the job's start from its marker, not a poll loop (flaked on PR 257) | #258 |
| CMS-140 | 21 Dec 2026 | SAST: storage paths from request or manifest data (object keys, device files), dropped if noisy, SAST plan Phase 1 step 6 | #257 |
| CMS-139 | 21 Dec 2026 | SAST: cross-module SQL text that tinnox/sql-fragments misses (forged SqlFragment, query off its handle), SAST plan Phase 1 step 5 | #255 |
| CMS-137 | 21 Dec 2026 | SAST: media-tool arguments come from the worker, not the upload (ffprobe, pdfinfo, pdftoppm option slots), SAST plan Phase 1 step 4 | #254 |
| CMS-135 | 21 Dec 2026 | CI check: a pull request may not change STATUS.md (check:board in the quality job) | #252 |
| CMS-133 | 21 Dec 2026 | SAST: player request destinations come from configuration only, not a network answer or an unchecked fetcher request (SAST Phase 1 step 3) | #251 |
| CMS-132 | 21 Dec 2026 | Expiring SAST baseline (sast-baseline.json, check:sast): fails on a new finding, expired entry, scan error or missing SARIF (SAST Phase 0 step 2) | #249 |
| CMS-131 | 21 Dec 2026 | Nightly mutation runs: CI re-proves a rotating share of docs/security/mutations.json each night on main, every entry within a week (CI/CD plan 11) | #247 |
| CMS-130 | 20 Dec 2026 | Wayfinding e2e publish check matches the public title exactly: e2e part 2 failed on every PR since PR 232 | #244 |
| CMS-128 | 20 Dec 2026 | Dependabot offers no major PostgreSQL, Node image or @types/node updates; a runtime major stays a decision | #238 |
| CMS-127 | 20 Dec 2026 | Dependabot version updates: weekly grouped PRs for npm, actions, base and compose images, with a 7-day cooldown on new releases | #230 |
| CMS-126 | 20 Dec 2026 | Report-only CodeQL (sast.yml): SQL, path and request-forgery queries on every PR, security-extended weekly (SAST plan Phase 0 step 1) | #229 |
| CMS-125 | 20 Dec 2026 | Integration halves balanced by run time: part 1 the five slowest files, part 2 the rest, so a new file still needs no entry | #227 |
| CMS-124 | 20 Dec 2026 | Integration tests in two parts on separate runners; the merged reports count the floor over both and fail when a part's report is missing | #224 |
| CMS-123 | 20 Dec 2026 | Quarantined unit flakes fixed, register empty again: the YubiKey PIN read no longer races a stop signal; two supervisor tests wait on events | #223 |
| CMS-122 | 20 Dec 2026 | Portal list pages draw their create button only once the list is known; an empty list no longer swaps away a focused one (e2e Clock flake) | #222 |
| CMS-121 | 20 Dec 2026 | Flaky-test quarantine: CI retries Vitest tests; one that passes only on a retry is red unless the register lists it with an owner and a date | #219 |
| CMS-105 | 20 Dec 2026 | Open sign-up phase 1: licences set by staff and enforced, with the holding-screen code and a staff licence tool; build spec first | #206 |
| CMS-64 | 20 Dec 2026 | Before any site beyond the pilot: hardware root keys (U2, three YubiKey 5C NFC) replace the development root in trust/roots.json (closes RES-110) | #231 |
| CMS-120 | 19 Dec 2026 | Quality job in three parallel parts behind a summary of the same name (about 6 minutes instead of 12 to 14) | #218 |

## Parked

| Id | What | Decided |
|---|---|---|
| CMS-91 | HDMI-CEC display power for TV/LCD screens (Yodeck Turn monitor ON/OFF); deferred, after CMS-81 and a half-day bench spike | Michael, 11 Dec |
| CMS-85 | LED output report, deferred: window size, pixel ratio first in a later heartbeat version, Overview line, mismatch warning. Before first unattended LED site | Michael, 11 Dec |
| CMS-90 | Output mode per screen from the CMS, deferred: reopen when a named site needs a remote mode change and a faster device poll exists | Michael, 11 Dec |
| CMS-103 | Open sign-up phase 5: public sign-up, licence codes for hardware, organisation deletion tool; opens with the website's pricing page | Michael, 17 Dec |
| CMS-119 | Merge queue on main, deferred: needs Enterprise Cloud once the repo is private (deployment plan 8.2); board commits to main may restart queued runs | Michael, 19 Dec |
| CMS-98 | Open sign-up: design merged with Michael's decisions (docs/self-serve-signup-and-billing-design.md) | Michael, 29 Dec |
| CMS-101 | Open sign-up: decide how a self-serve customer orders a TINNOX player; it gates the day the product opens | Michael, 29 Dec |
| CMS-20 | Self-service sign-up with payment (like Yodeck): new customers sign up and pay, invites complete without TINNOX | Michael, 29 Dec |
| CMS-104 | Open sign-up phase 4: invitations by e-mailed link without TINNOX, Google sign-in, one e-mail address one way to sign in | Michael, 29 Dec |

## Settled

| Id | Fact | Decided |
|---|---|---|
| CMS-55 | Decide U1 to U12 of docs/linux-player-update-design.md (signing keys, hosting) before…: All recommendations of docs/linux-player-update-design.md section 1.… | Michael, 4 Dec |
| CMS-56 | Device supervisor on Debian's Node 20 (as built) or Node 22 from the Node project (as the…: Node 24 LTS, official arm64 binaries pinned by checksum, not… | Michael, 7 Dec |
| CMS-57 | Device Wi-Fi: Ethernet by default at sites; for a Wi-Fi site a per-device WPA2-only line in tinnox-setup.txt; automatic SAE recovery only if installers get it… | Michael, 8 Dec |
| CMS-74 | Revise CMS-57: Yes: Ethernet by default; Wi-Fi keeps WPA3 with automatic recovery (reconnect, driver reload), WPA2 fallback only after repeated failure on… | Michael, 8 Dec |
| CMS-100 | Open sign-up: Yes: a named exception to DEC-13 for billing data held by Stripe outside Australia, stated in the privacy statement; a customer who cannot… | Michael, 26 Dec |
| CMS-296 | Linux updater: Fix it in a new image, before the first unattended site | Michael, 1 Jan |

## Cards

### CMS-3

**Notes**
- 27 Dec: Design and threat review: docs/portal-v2/stage-c-outside-data-apps.md. Michael's answers: a separate data fetcher may fetch, on the test server only until its firewall is proven there.
- 27 Dec: WeatherAPI.com's free plan now, the paid plan after the first confirmed customer. RSS starts with sites TINNOX staff approved.
- 27 Dec: One migration; refreshes are not audited. Only pause, resume and a feed's address go live without a push. No sandboxed frame: these apps draw plain text and numbers only.
- 28 Dec: Merged, switched off, not deployed: the data fetcher's box (pull request 379) and the fixes of its review (392): only a unit of the server starts it, after its firewall proof.
- 28 Dec: Before weather goes on at the test server: the small points of the last check of PR 392 (two timing gaps of the two-minute job, a log line, a health check test, runbook sentences).
- 29 Dec: Not built yet: the manifest part, migration, API, player and portal pages of weather, then RSS. The version 9 base they waited for is on main.

### CMS-6
from: CMS-1

**Notes**
- 29 Nov: From the poteto group D review (29 Nov): small text over the frosted page header (subtitle, Saved status, back link) can fall below 4.5:1 when dark content scrolls under it; a design choice. axe also cannot decide contrast on some scans; see plan section 6.5.
- 28 Dec: Agreed for the outside agent's part: check the portal by accessibility tree and keyboard, at most 10 small fixes (branch outsource/cms-6-screen-reader-check). A person's VoiceOver or NVDA pass stays open here.
- 28 Dec: Review of pull request 425: ten keyboard and live-message fixes hold. Clear on the lists now keeps the person's place, on Playlists too. 37 smaller observations are listed in the pull request. A person's VoiceOver or NVDA pass stays open.
- 28 Dec: Keyboard and live-message fixes merged in pull request 425. What is left: a person's VoiceOver or NVDA pass, and the open observations listed there.

**Evidence**
Keyboard and live-message fixes merged with all checks green; the listening pass is CMS-251

### CMS-17

**Notes**
- 9 Dec: Design note in PR 140 (docs/portal-v2/stage-c-documents.md): PDF as page images, audio deferred. Michael chose option a for A to E (DEC-43).
- 10 Dec: Section 5 and DEC-43 E revised in PR 149. Steps 1 (#141), 3 (#154) and 6 (#143) merged.
- 10 Dec: Step 2 (#155) merged; Michael accepted its six choices (seccomp filter, corrupt PDFs, no retry, pages folder 0777, fonts, 120 s ceiling).
- 11 Dec: Step 4 (#158, e90439d) merged; Michael accepted its four choices (quota after storing, strict switch value, RES-46 size, DEC-43 B8).
- 11 Dec: Step 5 (#163): Michael accepted choices 1-4; choice 5 fixed at his request (one document name across the report), plus two report tests.
- 11 Dec: Left: step 7, and the step 2 self-test on test after the next release.
- 11 Dec: Step 5 PR 163: Michael's five choices answered (4 accepted, report page naming changed); fixes and tests pushed at 763ad91. Coordinator merges on green.
- 11 Dec: Step 5 merged (#163). Left: step 7, and the step 2 self-test on test after the next release.
- 13 Dec: 13 Dec: step 7 PR 172 ready: self-test passed on test, documents on in test only, PDF end to end on the simulator and bench Pi; queue-deadline fix
- 13 Dec: Step 7 merged (#172) with Fable's refinements. Left: documents on in production (Michael's call).

### CMS-18
from: CMS-3

**Notes**
- 13 Dec: 13 Dec: Michael agreed option a for decisions A to J, with C as two modes (separate browser window for full-screen pages on the Linux device; sandboxed frame in zones and the Chrome-tab player). H goes to TINNOX with CMS-27. Step 0 is the P2-06 review and design note.
- 13 Dec: 13 Dec: step 0 design note and P2-06 review in PR 177 (DEC-49; residuals RES-128 to RES-135 pending Michael's acceptance; CMS-95 added for browser updates). Bench results still to fill section 5.7.
- 13 Dec: 13 Dec: bench record PR #179 (docs only, not merged): Pi not reachable; measured in a container with the image's Chromium 156 and on Mac Chrome 158; runbook for the Pi in section 9
- 13 Dec: Step 1 contracts in PR 180, stacked on PR 177: address validator, manifest v6, webPages capability, publish codes, pending org.feature_set, supervisor web route schemas. Player reads v1-5 until step 4; step 2 must widen publication_manifest_shape to 6.
- 13 Dec: Step 2 migration 0024 in PR 181, stacked on PR 180: web_pages_enabled flag (tinnox_app read-only), app type web, fallback image key, manifest v6; one grant. Awaiting Fable review.
- 13 Dec: 13 Dec: step 7 portal PR 182 open (stacks on PR 180): Web pages page, add/edit/delete dialogs, switched-off state, playlist item, layout notices, push reasons; endpoints assumed of step 3 in apps/portal/src/api/webPageContract.ts and design note 9.2. Awaiting review.
- 16 Dec: Pi bench runs recorded in PR 196 (docs only); RES-133's condition met.

### CMS-20
from: CMS-13

**Notes**
- 19 Nov: Needs the production sign-in service (A3), an e-mail service and a payment provider. Reverses DEC-27 (no self-serve sign-up in release 1) for a later release. See DEC-35.
- 19 Nov: Placeholder only (Michael, 19 Nov: no clear info yet). Unknown: pricing and plans, payment provider, trial or not, what a new sign-up gets.
- 16 Dec: Design written: docs/self-serve-signup-and-billing-design.md (on its way to main under CMS-98). Stripe is the only payment provider; the free trial is deferred. The work is split into the Open sign-up cards CMS-98 to CMS-108

### CMS-27
from: CMS-23

**Notes**
- 29 Dec: 29 Dec: Michael's answer is yes, for the address the customer names, wherever the mailbox is hosted. The exception still has to be written into DEC-13; Michael sees its final text first.
- 29 Dec: Michael approved the text of the exception ("Yes to both"). It is written into DEC-13 on a local branch, not merged yet.

**Evidence**
The exception is in DEC-13 on main, with the text Michael approved; whether TINNOX's own Google mailboxes are covered stays open with the data rule

### CMS-35
from: CMS-27

from: CMS-27

**Notes**
- 24 Nov: Production refuses any mail host that is not in REVIEWED_SMTP_HOSTS (apps/api/src/config.ts). Related question for TINNOX: CMS-27.
- 29 Dec: Michael chose Amazon SES in Sydney, and support@ on the product domain as the sender. The domain is verified in SES. Merged with pull requests 432 and 433.
- 29 Dec: Michael: "we just keep going forward, for the data rule, we figure out later". The data-location questions stay open.
- 29 Dec: The test mail user may send only as the sender address. Notices of undeliverable mail go to Michael's own mailbox for now.
- 29 Dec: Michael approved RES-114's new text: the data-location review is finished before the first e-mail to a customer or a held customer screen; until then only the test site sends, to TINNOX's own addresses.
- 29 Dec: Mail works on the test site (Michael: "Yes, it worked"). SES still lets us write to confirmed addresses only.
- 30 Dec: Licence notices are on for the test site. The first run sent one confirmation link, with no failure, and the contact is confirmed (Michael: "Yes, confirmed").
- Open: the data-location review, SES for any address, a mailbox for the sender address.

### CMS-37

**Notes**
- 24 Nov: Michael, 24 Nov: media is served direct from Sydney storage, no CDN, if possible. Michael is the incident owner for now. Native players: Linux only for now, Windows 11 set aside.
- 25 Nov: Michael, 25 Nov: the product domain is tinnox-one.com.au, bought; hostnames are app. and player. under it (app.test. and player.test. for stage 0). Stage 0 keeps the API on tsx (compiled image is CMS-39).
- 25 Nov: Michael, 25 Nov: stage 0 goes in the existing AWS account Tinnox Production, not a new account.
- 25 Nov: Michael activated AWS advanced features (cannot be undone). TINNOX now administers the organisation and its policies. The region policy still allows Sydney only.
- 25 Nov: stacks created in Sydney (server, RDS PostgreSQL 17, Cognito, image delivery); billing has started. First release to test succeeded; TINNOX Internal created; sign-in and sign-out work. CloudTrail and a US$250 budget warning set.
- 26 Nov: the edge did not forward /player to the API, so a player got no pairing code. Fixed and released (pull request 53); each release now checks both API prefixes from outside. Next: pair the Pi.
- 27 Dec: Michael, 26-27 Dec: eight launch choices answered; pull request 363 merged (plan section 9, DEC-55). Two Opus reviews replaced the Fable check. Work: CMS-107, CMS-191 to 195.

### CMS-38
from: CMS-37

### CMS-42
from: CMS-4

**Notes**
- 26 Nov: Plan: docs/implementation-backlog.md Epic F (F1-F7). Evidence, CMS-4 round 1, 26 Nov: on the Pi 5 the browser player's storage is not persistent (Chromium refused), so cached media can be evicted.
- 26 Nov: Offline removal: a revoked or stolen offline device keeps its last content until it reconnects; consider encryption at rest and an optional max-days-offline rule.
- 26 Nov: A player plan revision (DEC-36, PROPOSED 21 Nov) sits uncommitted in the main checkout on branch docs/player-runtime-plan.
- 27 Nov: 27 Nov, CMS-4 R6: a power cut wiped the browser player's IndexedDB (pairing) and media cache; Chromium recreated an empty store, so the screen needed re-pairing. 2 of 5 cuts needed a site visit.
- 3 Dec: Plan: docs/linux-player-build-plan.md. Done: CMS-49 to CMS-53. In progress: CMS-54. To do: CMS-58, CMS-59, CMS-48. Decisions: CMS-55, CMS-56, CMS-57. Hardware: CMS-44.
- 4 Dec: Handover for the rest of the initial phase: docs/linux-player-initial-phase-handover.md
- 6 Dec: From CMS-14, 6 Dec: emergency messages take heartbeat version 2 and ship first; the phase 4 device telemetry becomes heartbeat version 3. No supervisor or image change is needed; please add no alive phase for it.
- 7 Dec: 7 Dec, seen from CMS-14 CI: apps/player-supervisor/src/launcher/launcher.test.ts has a flaky timing test that failed the quality job on PR 113 (which does not touch it) and passed on rerun; reported as also failing on main at times.

### CMS-45
due: 9 Jan 2027
from: CMS-32

**Notes**
- 6 Dec: The nightlies of 4 and 5 Dec each failed one job (FCU-02 renderer bug, B5 helper race; fixed in #99 and #100), so the count started again.
- 19 Dec: PR 217 runs the End-to-end suite in parts on separate runners, so its slowest job meets D14's time limit (about 22 minutes on 28 Dec). D14 amended there.
- 19 Dec (UTC): one Clock test failed in one nightly copy (fixed in #222). This was after the split into parts, so the count started again and earlier runs no longer matter.
- 28 Dec: 8 of 20 scheduled runs in a row green at first attempt since then. If every night passes, the twentieth is on the morning of 9 Jan 2027 (Melbourne). The commands are in tests/README.md, "End-to-end in CI".
- 29 Dec: PR 427 merged: every pull request now runs pinned actionlint over all workflow files (npm run check:workflows). CI-5 is settled and RES-51 is narrowed.
- 29 Dec: Left: the 20 green nights, Michael's change to the ruleset, then the documents that say End-to-end is not required yet.

### CMS-59
from: CMS-42

from: CMS-42

**Notes**
- 4 Dec: Step 14 (first-boot setup) merged (PR 89): name, time zone, Wi-Fi and environment from tinnox-setup.txt.
- 5 Dec: Step 15 (player updates) pieces 1 to 12 merged (PRs 90 to 96); laptop tests pass. Updates are TINNOX-staff-only (DEC-39).
- 6 Dec: Bench Pi: pi-checks 40/40; setup file works and a bad one is refused; black screen after a name change fixed (#101). Two-card check passed on one Pi.
- 6 Dec: Pilot trust files in main (#103), test file host live (CMS-69), update route deployed (CMS-67).
- 7 Dec: Image with the real keys and file host on the Pi: pi-checks pass.
- 7 Dec: First content took 4-5 min after pairing. Card zeroing cut in #119; still open: Pi Wi-Fi drops in the first minutes after boot. Next: a first boot on Ethernet.
- 7 Dec: Piece 13 on the Pi: updated to release 2 over the air (verified in 4 s, playing 12 s after the switch, trial 43 s); 4 hard resets each back on the old release, whole; black time 2.1 s (#120).
- 7 Dec: Still open: step 17 (CM5), T1 to T5, the field image on the Pi.
- 7 Dec: Card writes (77 GB a day while looping videos): PR 121 streams media instead of a blob per play; not yet measured on the Pi.
- 7 Dec: Downloads: the cause was memory, not free space (one blob took 4-5x the file). PR 122 sends them to the supervisor in parts; not yet on the Pi.
- 8 Dec: 8 Dec: release 4 on the Pi: card writes 45 to 2 MiB/min (PR 121, measured in PR 128).

### CMS-64
from: CMS-59

**Notes**
- 18 Dec: 18 Dec, Michael: root keys made on each YubiKey, never exported, no backup copies (2 of 3 is the backup). Michael holds all three, each in a separate place, PINs apart. KMS key's only environment: https://app.tinnox-one.com.au.
- 18 Dec: 18 Dec: three root keys made in PIV slot 9c of YubiKeys A, B, C (Ed25519, PIN and touch always); each attestation checked against the key's own F9 certificate. Public halves and attestations in ~/tinnox-keys/roots. Next: YubiKey signing in the release tool.
- 18 Dec: 18 Dec, Michael: accepts RES-139 (what the YubiKey roots leave, design 18.7), review 18 Mar 2027; NFC off on all three keys; before the real key set, find a USB setup that sees two YubiKeys at once and test a two-key run. B and C signed through the tool; wrong PIN and missed touch shown.
- 19 Dec: 19 Dec: two-key run shown on hardware. Michael chose key set version 1 (the test host keeps the dev root's keyset-1) and OTP off on all three keys. PR 213 puts the hardware roots and the signed set in infra/player-image/trust. Then: reflash pilots, destroy pilot-root.pem (ends RES-110).
- 20 Dec: bench Pi 5 reflashed and playing; pilot-root.pem destroyed. Michael: "Remove the switch": PR 231 ends RES-110. Open: RES-111, Michael's call.
- 20 Dec: Michael: "End RES-111 here": PR 231 ends RES-111 too (a field image refuses the launcher's test limits by its own gate).

**Evidence**
PRs 212, 213, 231 merged; bench Pi on the YubiKey roots

### CMS-72
from: CMS-59

**Notes**
- 31 Dec: Checked in the code on 31 Dec: PRs 121 and 122 are merged. Left: a try on the Pi with a file larger than 58 MB.

### CMS-75
from: CMS-74

**Notes**
- 8 Dec: 8 Dec, step 1 done: the 2025 kernel fix for this fault is already in the image's kernel 6.18.65 (it went into Linux 6.17), and the fault persists there (raspberrypi/linux issues 7825 and 7730). Next: the recovery.
- 10 Dec: 10 Dec: PR 159 (ready, not merged) fixes the WPA2 lock-in (back to WPA3 after 4 to ~32 min off the network, never while connected) and adds T21, RES-125, DEC-45. Fable reviewed, all fixed. Unverified on the Pi; WPA3-only case needs the bench AP on WPA3 only.
- 11 Dec: WPA3 return fix, T21, RES-125 and DEC-45 merged (#159, 485f966). Still to show on the Pi: forced reloads and the WPA3-only case.
- 11 Dec: 11 Dec bench Pi, WPA3 image bc580ec: systemctl start tinnox-wifi-driver@reload from a transient unit with the backstop's sandbox works on systemd 257.13; reload 0.8 s, wlan0 rejoined SAE 17.5 s after it
- 11 Dec: 10 Dec WPA3 boot run, 50 boots (25 power, 25 warm): 50/50 joined SAE alone, 42 within 13 s, 8 at 21-36 s after one SAE auth timeout and retry; backstop never acted. Chip firmware is 7.45.265, not 7.45.286

### CMS-77

**Notes**
- 9 Dec: T2 9 Dec: each power cut leaves an unclean journal file (8 MiB .journal~); with SystemMaxUse=64M only the last 5 boots are kept
- 10 Dec: 10 Dec bench Pi, image bc580ec (#129), 17.9 check 8 (a) baseline 30 min on the 58.6 MB loop: 6/6 pass, card 51.2 KiB/min flushed (8 Dec 1.96 MiB/min, aim <512). journald 25.0, jbd2 24.5, supervisor 1.1, Chromium 0. Left: (b) 1min A/B, (c) line cost, (d) restarts
- 11 Dec: 11 Dec A/B (17.9 check 8 b): SyncIntervalSec=1min gave 49.3 KiB/min over 15 min, against 51.2 for the 5min baseline over 30 min. 5min saves under 0.05 MiB/min (nothing measurable), so by README 742 it goes back to 1min in a follow-up. 6/6 pass.
- 11 Dec: Line cost (c): 15 probe lines/min gave 1284 KiB/min, journald 1087: about 72 KiB (18 pages) per line, as the README's model said. The 512 KiB/min aim allows about 6 lines a minute; a quiet Pi logs almost none. Check 3 failed on the probe's own lines.
- 11 Dec: Restarts (d): 10 browser restarts, each back to playing with the profile in RAM; 1196 KiB to the card per restart on average; 16/16 pass. Not done: (d)'s follow-up checks 6 and 9, and (e) a video well over 58 MB.
- 11 Dec: PR #164: journal back to SyncIntervalSec=1min per the A/B rule; (a) to (d) recorded in README 17.10, UPD-04's real power cuts in acceptance-tests.md. Left for CMS-77: (e) larger video, checks 6 and 9 after (d).

### CMS-78
from: CMS-16

**Evidence**
PR 285 merged 23 Dec: running totals per quarter hour and day (migration 0032); the summary of 100 screens over 31 days takes about 1 s instead of 10. Not released yet. One view by day can still be refused on a busy machine

### CMS-79
from: CMS-68

**Notes**
- 26 Dec: The workflow takes only the committed roots and the key set on the production file host, so the rehearsal signs a real production release, checked and not published. Host: player-releases.tinnox-one.com.au.
- 26 Dec: Rehearsal run approved by Michael and signed through KMS; the device's own check accepts the release. Not published; sequence 1000000 is spent. The production file host serves key set 1. Left: the doc updates, not yet in a pull request.

**Evidence**
Rehearsal release built, approved and signed through KMS, accepted by the device's own check, not published; the documents followed in PR 368, merged. Not shown: a device installing a release this key signed

### CMS-84

**Notes**
- 10 Dec: Plan in PR 157 (docs/hardware-test-mctrl300-round-1.md), not yet run: stage A needs only Pi, MCTRL300, monitor; stage B adds one receiving card, module and 5 V supply
- 10 Dec: MCTRL300 round 1 stage A: the box's EDID offers 1440x900@60 only (DVI, no 1920x1080); Pi takes it, RGB 8-bit full range, RUN locks. Pairing code outside a 768x448 LED area (gap 2). Results in PR 157
- 11 Dec: 11 Dec: design note docs/led-wall-design-note.md added to PR 157; decisions A to G (screen type, canvas vs signal, mode report, mode pinning, LED pairing, adapters, Windows for NovaLCT) await Michael
- 11 Dec: DEC-45: B to H decided (H, CEC, deferred as CMS-91); A open on kiosk naming. Build items carded CMS-85 to CMS-90
- 11 Dec: Decision number is DEC-46 (DEC-45 is taken by PR 159)
- 11 Dec: DEC-46 simplified after a complexity review (Michael: Yes, apply it): order CMS-86, 87, 88, then CMS-89 after the bench; CMS-85, 90, 91 parked
- 11 Dec: 11 Dec: PR 157 merged (stage A results, design note, DEC-46). MC-10a, MC-11, MC-12 and stage B results go in a later docs PR
- 11 Dec: 84-15 and 84-4 ready for review: PR 165 draws the player's system screens in true black #000 (was #060a09; MC-01/MC-05). PR 166 is the TB40/TB50 round 1 test plan (docs/hardware-test-tb40-tb50-round-1.md); Michael to choose the unit and firmware (its section 0.2).
- 12 Dec: Stage B part 1 merged (PR 169). Later with Michael: MC-B3, cable pull/reboot, MC-11, MC-12 (spare cable), MC-10a (NovaLCT password)

### CMS-85
from: CMS-84

### CMS-89
from: CMS-84

### CMS-90
from: CMS-84

### CMS-91
from: CMS-84

### CMS-92
from: CMS-84

**Notes**
- 12 Dec: PR 171 open (not merged), led by Opus 5.5 at Michael's request relayed by the bench session; needs Michael's agree to move to review. Reset without a pointer: options a-d in the PR body
- 14 Dec: 14 Dec: PR 171 merged 13 Dec and released to test 13 Dec. Left: the fixes reach Linux devices only in the next player release; the corner not yet seen on the cabinet; Michael's choice a-d (resetting a revoked player without a pointer, PR 171 body)
- 31 Dec: Checked in the code on 31 Dec: both halves are built and merged (PR 171). Left: a look at a real LED cabinet.

### CMS-98
from: CMS-20

**Notes**
- 16 Dec: Draft PR 199 is open and must not be merged yet (Michael, 16 Dec: "don't merge this pull request yet"): he is choosing between this open-subscription pathway and licence keys granted by TINNOX
- 29 Dec: Parked with CMS-103: open self sign-up is deferred. Draft pull request 199 keeps the design and stays open

### CMS-99
from: CMS-20

### CMS-101
from: CMS-20

A self-serve customer needs a TINNOX player for each screen, and there is no way for a stranger to order one today. Design: docs/self-serve-signup-and-billing-design.md decision 27.

**Options**
- a) Order TINNOX players through the selling site; the browser preview player is for trying out only
- b) A player as a line in Stripe Checkout
- c) Open sign-up only to customers who already hold TINNOX hardware

**Recommend** a) at opening, b) later

### CMS-102
from: CMS-20

**Notes**
- 29 Dec: Merged, not released (pull requests 417 and 429). Stays open until it has been tried in Stripe's test area; that waits for a mail provider (CMS-35) and the Stripe account (CMS-99)

### CMS-103
from: CMS-20

**Notes**
- 17 Dec: Parked 17 Dec: Michael chose the licence-key pathway and deferred open self sign-up ("we have decided to go for the other license key pathway and defer this self signup"). Design kept on draft PR 199

### CMS-104
from: CMS-20

### CMS-105
from: CMS-20

**Notes**
- 16 Dec: Build started on branch claude/licence-key-pathway-ee917f as the staff-approved licence pathway. Spec: docs/licence-phase-1-build-spec.md there (PROPOSED). The holding-screen code moves to the e-mail phase. The database slice waits for Michael's yes (spec section 10).
- 16 Dec: Michael, 16 Dec: "Yes to all" to the recommended choices of spec section 10: the licence table, the app's read right, the counting function, the read-only rule, staff commands in the provisioning tool, and the limits accepted for this phase.

**Evidence**
merged (PR #206, and the browser test PR #209); live since the deploy run of 18 Dec; Michael tested a licence there on 19 Dec

### CMS-106
from: CMS-20

### CMS-107
from: CMS-20

**Notes**
- 26 Dec: 26 Dec: auth.tinnox-one.com.au is final (DEC-55 D; pull request 363, plan 9.1). Try it on the test pool first; in place before the first person outside TINNOX signs in.
- 26 Dec: Test host: auth.test.tinnox-one.com.au, with an address record on test.tinnox-one.com.au. It moves every test sign-in at the API's next restart. Change SignInPages and verify-identity.sh in the same step.

### CMS-108
from: CMS-20

### CMS-111
from: CMS-110

**Notes**
- 18 Dec: Playback report on phones: show the time note as a full-width second line under the row (needs a DataTable row option); item names are still cut at 320 px.
- 18 Dec: iPhone notch: add viewport-fit=cover only together with safe-area insets for the shell, drawer, centred dialogs (dialog.css) and selection bar (table.css).
- 18 Dec: SendEmergencyDialog focuses its Heading field on open, which raises the keyboard on a touch screen; decide whether it should.
- 18 Dec: /licence arrived from main after the CMS-110 audit: check it at 320-430 and 768-1180 px.

**Evidence**
merged to main 23 Dec

### CMS-112

**Notes**
- 18 Dec: Michael's decisions before phase 2 (W3, W4, W8, W11, W17, W10's test name) are recorded in the plan's section 14.8, in pull request 211, open. Phase 2 waits on his go.
- 22 Dec: test now has its map host for releases (stack tinnox-cms-test updated, api/MAP_ORIGIN set). Left: DNS A record for map.test.tinnox-one.com.au (Michael).
- 22 Dec: DNS A record for map.test.tinnox-one.com.au added at GoDaddy; it resolves to the test server.

### CMS-113
from: CMS-112

### CMS-114
from: CMS-112

### CMS-116
from: CMS-112

**Notes**
- 21 Dec: Notes condensed on Michael's word. The full record is docs/wayfinding-plan.md, sections 14.9 to 14.17.
- 21 Dec: Steps 2.1 to 2.8 are merged. 2.1 migration 0027 (PR 214); 2.2 operator routes (PR 216); 2.3 the public route (PR 215); 2.4 portal pages (PR 221, PR 225); 2.5 the page through the link (PR 220); 2.6 the edge and the image (PR 226).
- 21 Dec: Also merged: 2.7 threats, controls, residuals and the journey (PR 232); the review records of 2.2, 2.4 and 2.5 (PR 243); 2.8 the review of the whole phase and its fix to the publish dialog (PR 246); the small items the reviews left (PR 250).
- 21 Dec: Every step was reviewed by a model other than its builder; every Critical, High and Medium finding is fixed. Michael accepted residuals RES-140 to RES-143 on 20 Dec (review 19 Mar 2027). The whole-phase review (2.8) was Fable's alone, by reading.
- 21 Dec: Not done: the test site map.test.tinnox-one.com.au is not deployed (Michael's, from CloudShell; plan section 14.11 gives the steps), so nothing has run on a real host or a real phone (Safari, iPhone and Android untried).
- 21 Dec: Open with Michael: public links after a licence ends; a live probe of the built edge image in CI; the production host name (W10); a lawyer's read of the privacy texts.

### CMS-117
from: CMS-112

**Notes**
- 21 Dec: Step 3.1, first part (manifest version 7, the wayfinding item, migration 0030, the backup check for maps) is up for review as PR 256 with two Opus reviews and their fixes; not merged. Second part (app routes, push, player file routes) not started.
- 21 Dec: PR 256 (step 3.1 first part) is merged. The second part's first slice (the Wayfinding app's five routes) is up for review as PR 259 with its Opus review and fixes; not merged. Next: playlists that take the app, the push, the player's file routes.
- 22 Dec: PR 259 (the Wayfinding app's routes) is merged. Step 3.1's last slice (a playlist takes a map, the push writes it into manifest version 7, the player downloads it; maps in one zone of a layout, Michael 22 Dec) is up for review as PR 262 with its Opus review and fixes; not merged.
- 22 Dec: PR 265 (step 3.2) is open: prepareWayfindingScreenV2 in packages/domain, renderWayfinding in packages/app-render (contracts only, plan 6.9), the portal preview component, and record 14.21. Fable reviews how map text reaches the page.
- 22 Dec: Step 3.3 in PR #270: player reads manifest v7, downloads/checks/keeps/draws maps offline, directory plays in v7, map play records; first device release of stored-state level 3 (reads 3, writes 2, still takes v6); record 14.22.
- 22 Dec: Step 3.4 open as PR 274; plan 14.23.
- 25 Dec: 24 Dec: Player 0.10.0 (release 8) installed on the bench Pi 5 at 02:00 and was confirmed. Michael: 'Add the note'.

### CMS-118
from: CMS-112

**Notes**
- 23 Dec: Step 4.1: the touch kiosk's design note is written and open for review in pull request 283; nine open points (K1 to K9) wait for Michael, and K2 is needed before release 0.10.0 is built.
- 23 Dec: Kiosk software merged (PR 296, holds 289 to 295). Left: the test on a real touch panel (4.5), flags and restart after it (4.6), the pilot (4.8). Five risks must be settled before a customer site: plan 14.38.

### CMS-119

**Notes**
- 19 Dec: Michael chose to defer the queue on 19 Dec. Revisit when choosing Team or Enterprise Cloud for going private, or if main goes red from two PRs that each passed alone. Until then a broken combination shows on main's own CI run and the deploy guard refuses to release it.

### CMS-120

**Evidence**
PR 218 CI: the slowest part, the unit tests, took 6m31s against 12 to 14.5 minutes for the one job; the summary check passed and the ruleset is unchanged

### CMS-121

**Evidence**
Merged with all 15 checks green. Full CI=true npm test passed 11,816 tests. A throwaway flaky test was red when not listed and green when quarantined. Three entries owned by Michael, review 18 Jan 2027.

### CMS-122

**Evidence**
Merged with all 13 checks green, including the four e2e parts. The new component test fails on all eight pages without the fix and passes with it; npm run test:component passed 1,783 tests.

### CMS-123
from: CMS-121

**Evidence**
PR 223 merged 20 Dec; the flaky-test register is empty again

### CMS-124

**Evidence**
Merged with every check green. The summary merged both parts: 103 files and 1,993 tests, floor checked, no findings. Parts took 4.6 and 10.2 minutes against 11.6 in one job; the backup and restore test bounds part 2.

### CMS-125

**Evidence**
Merged with all 15 checks green. Integration halves took 5.4 and 6.8 minutes (were 4.6 and 10.2); the merge held 103 files and 1,994 tests with the floor checked.

### CMS-126

**Evidence**
sast.yml runs report-only on every PR since 20 Dec; PR 241's CodeQL checks ran and passed

### CMS-127

**Evidence**
Merged with every check green. Dependabot accepted the config: all four ecosystems ran on main and opened five grouped PRs within seven minutes, Dockerfile.web included.

### CMS-128

**Evidence**
Merged with all 17 checks green; Dependabot now ignores major updates of @types/node, the images' node and postgres.

### CMS-129
from: CMS-123

**Notes**
- 20 Dec: PR 242 open (claude/downloader-test-waits); moves to review once Michael agrees

**Evidence**
Merged 22 Dec with every check green, including the unit tests and all four e2e parts; the downloader tests' waits end on the downloader's own signal

### CMS-130

**Evidence**
Merged with every e2e part green; part 2 ran all five wayfinding journey tests, including the three that had never run on CI.

### CMS-131

**Evidence**
Merged with every check green; mutations.yml runs a seventh of the register nightly on main, first run 15:41 UTC

### CMS-132

**Evidence**
Every check green, e2e included; the PR's own targeted CodeQL run held its results against the baseline and passed

### CMS-133

**Evidence**
Every check green, e2e included; the PR's CodeQL job ran the new query with no result on real code, and its planted-flow test passed

### CMS-134

**Notes**
- 21 Dec: From the e-mail phase's E4 decisions (decision sheet section 16, point 6): a mail filter that runs the page's script can confirm an alert address on load. Also update the threat model's T6 residual sentence (threat-model.md section 15) and shorten the no-draft lint comment to one case.
- 24 Dec: PR 280 merged after an independent review; two small faults left are CMS-166: a second link pasted in the same tab, and focus after the press. Not deployed yet

**Evidence**
merged to main 24 Dec

### CMS-135

**Evidence**
check:board ran in the pull request's quality job in branch mode and passed; every check green, end-to-end included

### CMS-136

**Notes**
- 21 Dec: Merged is not done: Cognito side untested. Next: update tinnox-cms-test-identity from the PR's template, run verify-identity.sh test, try both resets with a throwaway account (infra/aws/README.md section 9). The one-day expiry takes a day to show.
- 21 Dec: Test pool trial 21 Dec: stack updated, verify passes, both resets work with a throwaway account (results in infra/aws/README.md section 9). Left: the one-day expiry (try the temporary password after 22 Dec evening), delete the throwaway account, check the portal guide once released.
- 22 Dec: day-old temporary password refused on the test pool (expired, must be reset by an administrator); throwaway account deleted. Left: see the guide on test after release; residual decision.
- 22 Dec: RES-147 registered for the one-day mailbox window (accepted by Michael); PR set to merge when CI is green. Left: Deploy to test, then see the guide on the sign-in page.

**Evidence**
Released to test 22 Dec; Trouble signing in? seen open on app.test in dark mode; expiry and both resets tried on the test pool; RES-147 registered

### CMS-137

**Evidence**
On the pull request Semantic SAST ran tinnox/media-tool-argument clean on the real code and its query test passed; trial plants reported, stock queries silent

### CMS-138
from: CMS-136

**Evidence**
Merged and released to test 23 Dec. On test the login link with prompt=login redirects to Cognito with prompt=login and prompt=none answers 400. Cognito's own form after no access was not tried by hand; Michael closed it on 24 Dec.

### CMS-139

**Evidence**
On the pull request Semantic SAST ran tinnox/sql-text clean on the real code and its query test passed; trial plants that lint and js/sql-injection missed were reported

### CMS-140

**Evidence**
On the pull request Semantic SAST ran tinnox/storage-path clean on the real code and its query test passed; trial plants that js/path-injection missed were reported

### CMS-141

**Evidence**
The test reads the job's start from the worker's marker; its mutation was recorded again and fails with the timer off; every check green

### CMS-142

**Evidence**
PR #263 merged 22 Dec; migration 0031_directory_app on main; off in production behind DIRECTORY_APPS_ENABLED until players read v7

### CMS-143
due: 4 Jan 2027

**Notes**
- 22 Dec: Merged: Semantic SAST is a job of ci.yml that Deploy's guard requires, controls S20.1 to S20.6. Left: add Semantic SAST to the required checks of the ruleset on main, so a merge waits on it too.

**Evidence**
Semantic SAST is a job of ci.yml that Deploy's guard requires, and the ruleset on main now lists it among its required checks; controls S20.1 to S20.6

### CMS-144

**Evidence**
Merged to main 22 Dec, CI green

### CMS-145
from: CMS-144

**Notes**
- 22 Dec: Merged into the slice 1 branch (#266, 22 Dec); reaches main with #261

**Evidence**
Merged into the slice 1 branch, which reached main with #261 on 22 Dec

### CMS-146
from: CMS-142

### CMS-147
from: CMS-145

**Evidence**
Merged to main 22 Dec

### CMS-148
from: CMS-143

**Notes**
- 22 Dec: 22 Dec: PR #269 fixes alerts 1 (js/redos) and 29 (js/remote-property-injection); the other 27 are dismissed in code scanning with a reason each; none promoted. Alerts 1 and 29 close on the first discovery run on main after the merge.
- 22 Dec: 22 Dec: the relay fix for alert 29 is dropped from PR #269, since fetcher/relay.ts is frozen into the device image; alert 29 is dismissed, to be fixed with the next fetcher change. PR #269 now fixes alert 1 only; it closes on the first discovery run on main after the merge.

**Evidence**
PR 269 merged; code scanning shows alert 1 fixed on main, the others dismissed with a reason, and no open alert (checked 29 Dec)

### CMS-149
from: CMS-147

**Evidence**
PR #272 merged to main 22 Dec; typecheck, lint, docs checks, unit and layout component tests green

### CMS-150

**Evidence**
Read back from GitHub after the change: the ruleset on main lists the shipped-image check, and the repository's security settings show all four on

### CMS-151

**Evidence**
npm run review:change prints the plan and its tests guard the AGENTS.md headings and package.json scripts it names; every check green

### CMS-152
from: CMS-149

**Evidence**
PR #276 merged to main; layout save toast now says Nothing changes on a screen until you push.

### CMS-153
from: CMS-152

**Evidence**
PR #278 merged to main; schedule save toast now says Nothing changes on a screen until you push.

### CMS-154
from: CMS-118

**Notes**
- 27 Dec: For the panel test, from CMS-197 (PR 369): on a real kiosk, search for a place, choose it, then end the visit by Done, by the idle time and by an interruption. The next visitor must see nothing of it. So far only tests check this.

### CMS-155
from: CMS-112

**Notes**
- 24 Dec: Michael, 24 Dec, 'Accept all': staff may close a path or lift after a licence lapses; a publish that makes a closure cut places off warns and is not refused; a room follows its hidden or renamed place
- 24 Dec: Michael, 24 Dec, 'Accept all': closures on touch kiosks are a notice and a sign for now; call 000 is a button on the phone map
- 25 Dec: PR 297 merged (with 298, 299 and 300): place editing, history, export, emergency places and the place list. Three models reviewed it (Opus 5.5, Opus 5.6, Sonnet 5.6) and agreed. Left: PR 301, closures, with the same three reviews
- 25 Dec: PR 301 merged: closures of a path, lift or door. All of phase 5 is in main; the three models agreed on both pull requests. Not on the test site yet. Left: a room follows its hidden or renamed place, and the Call 000 button on the phone map
- 25 Dec: Michael, 25 Dec, 'Yes, show both': when a hidden place is shown again, its room is shown with it. Being built as its own PR; the portal part waits for PR 333

**Evidence**
All of phase 5 is in main, the room rule and the Call 000 button included, each reviewed and with green CI. Not on the test site yet: it goes there with the next deploy

### CMS-156
from: CMS-112

**Notes**
- 24 Dec: Michael, 24 Dec: no customer ever had a format 1 map, so format 1 goes; 'Accept all': much longer from 50 m and half as long again; upright 15.8 to 17.4 inch panels at 830 mm; long forms ask before discarding; Wayfinding instead of Maps in the playlist editor; indexes later.
- 24 Dec: First round merged, each part checked by a second model: 307 to 316, 319, 320, 321, 324, 325 and 330.
- 25 Dec: Second round merged, each with an independent review: 332 and 340 server, 334 phone map, 333, 338 and 343 portal, 336 rooms follow their places, 339 screens (emergency list starts with the nearest place). Record: plan 14.54.
- 25 Dec: Left: the removal of format 1. It waits for Michael: his private trial map converted, or his word that he does not need it.
- 24 Dec: Later: route engine test with a farther place whose reference comes first, and the same float noise in nearerJunction; a test with over 100 emergency signs on one level.
- 25 Dec: On a small screen the step-free alternative can stand on the emergency list's second page.
- 25 Dec: 25 Dec: Michael on his own trial map in the old three-file format: "I don't need it". The removal of map format 1 has started: phone page and portal first, then the shared code.

**Evidence**
Map format 1 is gone from the portal, the phone page, the import and the shared code: 345 to 348 and 350, each reviewed independently with green checks. Record: plan section 14.55.

### CMS-157

**Evidence**
PR 302 merged: the harness reads what the child left; 12,000 runs without a failure on Linux by its author

### CMS-158

**Evidence**
merged to main 24 Dec; geometry and Undo fixes with their tests, then run with the editor UI changes in #321

### CMS-159

**Evidence**
Merged with PR 321 after an independent review; CI green

### CMS-160

**Evidence**
Merged with PR 321 after an independent review; CI green. Known: a thin line between video zones on a turned, scaled screen

### CMS-161

**Evidence**
Merged with PR 321 after an independent review; CI green. A small follow-up is on its way: Undo after a failed reload

### CMS-162
from: CMS-105

**Evidence**
Every main-line licence part was reviewed, fixed and simplified (331) and the licence e-mail part followed (355); copied players and Stripe get their own review when they are built

### CMS-163
from: CMS-156

**Evidence**
Both dialogs (apps and web pages) open clean on the same row and still show a new refusal; the two new tests fail without the fix; CI green. Not deployed by this change

### CMS-164

**Notes**
- 24 Dec: Michael, 24 Dec: release file becomes .img.xz; bootloader tools (rpi-eeprom, raspi-utils, raspi-config, sudo) leave the field build and stay on the test build, rewording the 2 Dec 'the packages stay'; no compressed root in this batch.
- 24 Dec: Michael, 24 Dec: Pi-only trims and smaller boot and data partitions go in, each revertible; a release is refused until a bench Pi pass is recorded. The build container's resolv.conf in the image and every confirmed review finding are fixed in this batch.
- 24 Dec: Michael, 24 Dec, on nine questions for the deferred findings and the resolv.conf fix: "Follow your recommendations for all". Each answer is in the build ledger (out/shrink-notes/LEDGER.md); the guard-check list in test-guards.sh is accepted by him.
- 27 Dec, Michael ("Accept with guard"): F41's eight unit-alias list lines are accepted as read, with a guard that NetworkManager's two dispatcher folders hold no script. Taking the dispatcher off the image is not decided.
- 28 Dec: PR 404 (part 1) merged. Michael, 28 Dec: finish the running lanes on Opus 5.6, then pause; resume when the Fable allowance resets on 3 Jan.
- 29 Dec: paused. All lanes finished, on local branches. Next: Fable reviews, join, documents, part 2 PR, bench run. Order in the build ledger.
- 1 Jan: 1 Jan: PRs 502 and 512 changed .github/workflows/player-image.yml on main (ci-guard job; deep updater search step). Five shrink lanes change that file: when joining, keep both.

### CMS-165
from: CMS-161

**Notes**
- 24 Dec: Built and in PR #318 (all three parts, 29 tests); waits for Michael to agree the card before it can move to review

**Evidence**
Merged after an independent review; CI green. Not tried with a screen reader

### CMS-166
from: CMS-162

**Notes**
- 24 Dec: Fixed on local branch claude/alert-confirm-second-link-clock-back, not pushed; waits for Michael's word. The page half conflicts with CMS-134's open pull request, which keeps both page faults: redo it on that version. The clock half is independent.

**Evidence**
Merged after review; CI green. A third place with the clock fault (the session refresh) fixed too. Not tried with a screen reader

### CMS-167
from: CMS-156

### CMS-168
from: CMS-155

**Notes**
- 30 Dec: Michael accepted all eight recommendations of the design (446, 'Accept all'; DEC-62). Built in steps 0 to 8, one pull request each.
- 30 Dec: Michael accepted ('Yes') that a dozen or more screens of two organisations that never stop asking can keep other kiosks from hearing of closures. RES-168, review by 30 March 2027.
- 30 Dec: Michael agreed ('Okay') to two kiosk sentences: 'This route leads to another one.' and 'A path on it was closed.'
- 30 Dec ('Accept all four') and 31 Dec ('allow'): 'Done clears this route from the screen.' may stand after the last step while a path is closed, or while the kiosk can't be sure. The Done button stays on every page; the lawyer is told.
- 30 Dec: Also accepted: 15.6 inches upright stays the smallest touch screen. Where page 1 shows no step, its button says 'Show the way'.
- 1 Jan: Steps 0 to 6 (450, 451, 452, 461, 468, 490, 495) are merged and on the test site. The player asks about once a minute; the device remembers the last answer over a restart of the page.
- 1 Jan: Michael agreed to step 7 ('Yes, use this plan'): A speed and video, C the touch test image, both on a spare card; then D, the device release, which he signs. Waits for his word that the card is ready.
- 1 Jan: Michael has the Pi again on 3 January ('we can defer it, I will have it two days after'); the Pi test starts then. The spare 64 GB card may be erased.

### CMS-169

**Notes**
- 24 Dec: Lint ran out of 6 GB in 4 of the last 14 CI runs, two on main. The limit goes to 8 GB with the joined pull request of the layout editor and kiosk reviews. Left: why lint needs so much, it was 4 GB until 9 Dec
- 24 Dec: Lint has 8 GB since PR 321. Left: why it needs so much

**Evidence**
Cause: each TypeScript project kept its own copy of shared files. One parser setting makes them share. Lint reports are the same with and without it, planted violations included; with a smaller heap the old setup runs out of memory and the new one finishes. The 8 GB limit stays

### CMS-170
from: CMS-164

### CMS-171

**Evidence**
merged to main 24 Dec; zone edges on whole pixels, two browser tests that failed before the fix

### CMS-172

**Evidence**
merged to main 24 Dec; optional zone names (migration 0033) and zone edges in pixels; plan question 7 answered

### CMS-173

**Evidence**
Merged; a Fable 5.2 usability test and review were fixed in it

### CMS-174
from: CMS-117

**Decided by Michael** (25 Dec)
- Keep the current design; fix the overflow only. The designer looks at the design later

**Fixed, in review**
- Names stay in their shops, on more lines or a little smaller; symbols no longer cover each other
- Cost: a shop too narrow for its name shows only its symbol; most seen in portrait

**For the designer**
- Names turned on their side in narrow shops; the narrower font the image already has
- The empty space around the map
- The long directory: 54 of the invented centre's 119 rows are single parking bays, 16 are lifts and stairs

**Notes**
- 25 Dec: bench Pi, 27 inch, player 0.11.0: what Michael saw is in docs/evidence/wayfinding-screen-overflow-landscape.png and -portrait.png; causes in the text of PR 339
- 25 Dec: Portrait needs the canvas set to Portrait 1080 x 1920 as well as the Rotation (run sheet 1.6). Check on larger screens too
- It reaches a screen with the next player release; then look at the bench Pi both ways up

**Evidence**
Names stay in their shops and signs are kept off one another; reviewed twice; reaches screens with the next player release, then look at the bench Pi

### CMS-175
from: CMS-117

**Notes**
- 25 Dec: Confirmed on the test site: a cancel event from the file input closes the window. Cause: ModalSurface's onCancel treats it as Escape. Fix: act only when event.target is the dialog itself, with a test; the directory and place list windows use the same component

**Evidence**
Merged after an independent review, all checks green; tests send the event the browser sends. A real press of Cancel on the test site waits for the next deploy.

### CMS-176
from: CMS-117

**Evidence**
A map file or a list of places can be dragged onto its window; reviewed twice, real files dragged in Chromium; on the test site after the next portal deploy

### CMS-177
from: CMS-117

**Notes**
- 25 Dec: Michael, 25 Dec: 'maybe we do offline test later, can defer this'. It needs the Wi-Fi off at the router, because the Pi turns its own Wi-Fi on again at every start
- 25 Dec: The ten-minute network-off check (run sheet S12) passed on 25 Dec in portrait, player 0.11.0: the map stayed and turned its pages, the portal said Not reporting, then In sync again. Only the restart with no network is left

### CMS-178
from: CMS-173

**Evidence**
Merged 25 Dec with CI green. Tried on a local stack with a short session: the notice came on time and a draft was kept. Not on production, which is not deployed yet (CMS-37).

### CMS-179
from: CMS-156

**Evidence**
Two tests added: over 100 emergency signs on one level, and a whole site west of Greenwich. Each was seen to fail with the code broken; CI green

### CMS-180
from: CMS-156

**Notes**
- 25 Dec: Also, from the review of 350: a broken file in which a room and a door share one id can leave the door without its entrance (wayfinding-imdf.ts:1965).
- 28 Dec: The 25 Dec note on a room and a door that share one id needs no fix: the import already refuses an archive that uses an id twice, in any of its files, so that case never reaches the doors. Points 2 and 4 of plan 14.55 are with an outside agent; points 1 and 3 are for Michael to decide
- 28 Dec: Points 2 and 4 of plan 14.55 are done in pull request 410: an error in the finished map now names the customer's file and feature, and a one-way or timed ramp, stairs or escalator no longer leaves its door a two-way entrance. Points 1 and 3 are still open and are for Michael to decide
- 28 Dec: Michael agreed to both recommendations on 28 Dec: a room, door or other feature that names the venue as its floor is refused with a clear message; one bad optional name no longer refuses the whole map, it is left out and counted in the import report

**Evidence**
Merged 28 Dec 2026 with all checks green: all four open points of plan 14.55 are settled, points 2 and 4 in #410 and points 1 and 3 in #415; only invented archives were tested, and the import has no caller yet

### CMS-181
from: CMS-156

**Notes**
- 25 Dec: Kiosk: rows show name and level only. Phone: also category and code. The screen directory already shows the walking time, which would be the simplest difference.
- 28 Dec: 28 Dec: the phone half goes to an outside agent (branch outsource/cms-181-same-name-places): 'near <place>' on places the page would list identically, emergency places left out. The kiosk half stays open here and needs a player release.
- 28 Dec: Review of pull request 424: the phone half holds against an independent judge on 6,000 random maps. Names that look the same now count as one. Kiosk half stays open and needs a player release.
- 28 Dec: Phone half merged in pull request 424. What is left: the touch kiosk's list, which needs a player release.

**Evidence**
Phone half merged with all checks green; the kiosk half is CMS-250

### CMS-182
from: CMS-174

**From Michael** (25 Dec)
- "we will have our designer to look into the design part later"

**For the designer**
- Names turned on their side in narrow shops; the narrower font the image already has. In portrait 7 of the invented centre's 11 ground-floor shops show only their symbol
- The empty space around the map
- The long directory: 54 of the invented centre's 119 rows are single parking bays, 16 are lifts and stairs
- Pictures: docs/evidence/wayfinding-names-in-shops-portrait.png and -landscape.png; what was fixed: plan section 14.56

### CMS-183

**Evidence**
Merged 26 Dec with CI green. Tried on a local stack with real pictures, Editor and Viewer. Not on production, which is not deployed yet (CMS-37).

### CMS-184

**Evidence**
Merged 26 Dec with CI green. Tried by drag on a local stack with real pictures. Not on production, which is not deployed yet (CMS-37).

### CMS-185
from: CMS-114

**Notes**
- 26 Dec: The work is in pull request 356, open for review. It goes to In review once Michael agrees the card.
- 26 Dec: PR 356 is merged. PR 362 corrected two faults it had on extreme maps. Open: the time on the Pi 5, and Fable 5.2's review of PR 356 (usage limit on 26 Dec).

### CMS-186

**Notes**
- 26 Dec: The work is in pull request 358, open for review. It goes to In review once Michael agrees the card. The play batch saves less, about a fifth.

**Evidence**
Merged on Michael's word, with every CI check of the pull request green; measured on a laptop, not on RDS

### CMS-187

**Evidence**
Merged to main with every check that ran passed: the editor's save flow, warnings, permissions, Undo and focus are in hooks with no component or stylesheet import, held by a lint rule

### CMS-188

**Evidence**
Merged to main with every check that ran passed: Duplicate in a layout's row menu makes a copy of the layout as stored now, for roles that may edit

### CMS-189

**Notes**
- 26 Dec: Pull requests 364 to 367 are open for parts 1 to 3, stacked, for review. Part 4 (plan for a Rust trial) waits for Michael.
- 26 Dec: PRs 364 to 367 are merged (parts 1 to 3), not released. PR 370 is open with the review fixes: a release then fails when the media worker refuses every upload. Merge it before the next release. The Rust trial plan waits for Michael's go.
- 26 Dec: For Michael: a) an alarm for a worker that starts to refuse after a weekly server restart, yes or no; b) keep the old audio decoders open, or close them and refuse files with such sound.
- 27 Dec: Michael, 27 Dec, on the alarm: "Prepare the alarm". PR 376 has it, on top of PR 370. It starts only once the environment's stack is updated with an e-mail address and a release has gone out. Still open for Michael: the old audio decoders.
- 27 Dec: PRs 370 and 376 are merged. The upload alarm starts only once the environment's stack is updated with an e-mail address and a release has gone out.
- 27 Dec: PR 377 has the Rust trial note for Michael to decide. It advises: no trial now, try a smaller ffprobe instead. If Michael agrees, that also settles the old audio decoders. Merging the page starts nothing.

**Evidence**
Hardening merged (PRs 364 to 367, 370, 376); the Rust note is answered: the smaller ffprobe instead (CMS-205). Not released yet. The upload alarm needs an e-mail address set on the environment's stack (infra/aws/README.md)

### CMS-190
from: CMS-185

**Notes**
- 26 Dec: PR 362 is open: the cases, plus two corrections to the route finder from the Opus review of PR 356 (a very long path on a small stack, and memory kept by the closure check). Fable 5.2 has not reviewed PR 356 yet: usage limit.

**Evidence**
Michael merged PR 362 with its checks passed: the route cases, the README with the engine's rules, and two corrections to the route finder

### CMS-191
from: CMS-37

**Notes**
- 26 Dec: 26 Dec: also the owner's approval of release signing, with a rehearsal, before the repository goes private (GitHub's Team plan drops it; plan 8.2), and Melbourne switched on for the new account.
- 26 Dec: 26 Dec reviews: before the repository goes private, the owner's approval of signing AND of the production deploy must hold without GitHub's reviewer; rehearse with another writer's run and re-run (plan 8.2).
- 26 Dec: Also: a first step in the sign job and the production deploy that fails on a private repository; and GitHub Code Security (US$30 per active committer a month) or a replacement for the required job Semantic SAST.
- 26 Dec: Michael 26 Dec, "Limit administrators": only people trusted to sign production releases are administrators of the existing account, where the signing key stays.

### CMS-192
from: CMS-37

**Notes**
- 26 Dec: 26 Dec: due before the production environment stack, which makes the data disk; the database stack comes after it. Check both key ids afterwards.
- 26 Dec: Michael 26 Dec, "Yes, every disk": the key covers the server's system disk too. Give the nightly snapshot role the right to use the key, and see one completed snapshot before the first customer.
- 26 Dec: Also: refuse a deletion wait under 30 days, alert when the key is disabled or scheduled for deletion, and settle the key of the database's master password and the key in Melbourne.
- 29 Dec: Michael 29 Dec, "Yes, agreed": the database's master password uses the same new key; Melbourne gets a key of its own when copies start; the alarm for a failed nightly snapshot is part of this card. Outside agent, branch outsource/cms-192-data-key. Not together with CMS-193.
- 29 Dec: Pull request 431 is merged: templates, tests and instructions only; nothing has run in AWS. The card stays open until Michael has done the owner's checks in infra/aws/README.md section 3, The data key. Its limits are accepted as RES-165, review by 29 March 2027.

### CMS-193
from: CMS-37

**Notes**
- 29 Dec: Michael 29 Dec: keep them cheap and small first, as there are no customers yet; scale up later. So today's defaults stay: 7 days of backups, 30 days of logs, 50 GB disk limit. Look again before the first external customer; the low-space warning is still to build.
- 31 Dec: PR 474 is open: an e-mail alarm at under 5 GiB of free database space, made only where there is a data key. Nothing is deployed. The card stays open for the stack update, the test mail and the look at the numbers before the first external customer.
- 31 Dec: PR 474 is merged: the low-space warning is in the template, not yet in AWS. Left for Michael: confirm the 5 GiB threshold, update the stack, send a test mail.

### CMS-194
from: CMS-37

**Notes**
- 26 Dec: 93 days limits a report's length, not its age. In the same release, the report, both exports and the portal refuse or mark a period older than what is kept. Test a Melbourne day and a daylight-saving change.
- 27 Dec: Michael 27 Dec, "B: local-day totals": days older than 93 days keep one total per screen, item and day on the screen's own clock. New table and a job that fills it; a short design first (plan 9.4).

### CMS-195
from: CMS-37

**Notes**
- 26 Dec: 26 Dec: CMS-103 (parked 17 Dec) also names an organisation deletion tool. This card takes that part, because the plan needs it before the first external customer.
- 26 Dec: The database ties each audit row to the organisation's row, so both stay while audit rows must stay. The design says what stays and where the deletion's own audit row goes. Question 7 for the lawyer (plan 9.3).
- 29 Dec: To be outsourced to a Fable model in two parts: a design note with questions for Michael, then a stop. The build starts only after Michael has answered every question in the note. Tests on invented customers only.
- 30 Dec: 30 Dec: Michael agreed all 16 recommendations of the design review ("Yes, agreed"). Pull request 436 is being corrected with his answers; part 2 starts only once it is merged. Still open for him: where the register of deletions is kept.
- 30 Dec: Pull request 436 was merged with the old design, all answers still open. The corrected note with Michael's 16 answers comes in a pull request of its own. Part 2 starts only after that one is merged.
- 30 Dec: Pull request 444 is merged: the design note on main holds Michael's 16 answers. Part 2, the build, can start on his word. No real customer is deleted before the five conditions on the note's first page are met.
- 31 Dec: Part 2 is built on a branch, reviewed and corrected; last test run and the pull request are next.

### CMS-196

Linux player: update the operating system without a visit (two-copy image, `docs/linux-player-image-update-design.md`, DEC-56, pull request 361), before any card goes to a site nobody visits.

- Decisions and what each costs to change later: section 2.1 of the design.
- All build work, the points of the reviews of 26 Dec included: section 11, pieces 1 to 11. Bench tests: section 12, B1 to B22. The layout is final only after a CM5 with 32 GB or more of built-in storage has run it.
- Took over CMS-95 (dropped 26 Dec): Chromium updates without a visit, the gate on web pages at sites nobody visits (DEC-49 E, RES-128), and the fix for RES-105, which needs a piece of its own.
- No residual is accepted: each comes to Michael with its test result before the piece that causes it is merged (section 10). Two are new questions: RES-139, widened by signing every production image with a root (before piece 2), and a dark picture the health check cannot see (before piece 4).
- The migration for a later heartbeat version (3 went to copied players) is agreed in principle only.
- CMS-164 changes the same recipe files: the layout piece starts from its result.

**Notes**
- 26 Dec: PR 361 is merged: the design (DEC-56) is on main, after reviews by Michael and by Opus 5.6 and 5.5. Nothing is built. Open for Michael, not accepted: RES-139 widened by I6 (before piece 2) and the dark picture (before piece 4).

### CMS-197
from: CMS-185

**Notes**
- 26 Dec: PR 369 is open with all three fixes, waiting for CI and review. Not checked: a kiosk on a real device. Fable's review of PR 356 is still open and should read PR 369 as well.
- 26 Dec: An Opus 5.6 agent reviewed PR 369 in place of Fable (Michael: 'if it's non security critical, we can skip Fable'). It found two faults, both fixed with tests in PR 369. Still open: Michael's review, a kiosk on a real device.
- 27 Dec: Not checked before closing: a kiosk on a real device (that nothing a visitor chose is kept from one visit to the next). It is checked by tests only.

**Evidence**
PR 369 merged to main on 27 Dec with CI green; not deployed. A kiosk on a real device is still untested.

### CMS-198

**Evidence**
Merged on Michael's word after an independent review found no faults, with every CI check of the pull request green; not tried in Safari, Firefox or with a real screen reader

### CMS-199

**Notes**
- 26 Dec: Version 8 base and the browser player's part built on claude/schedule-event-dates-e154d5 (local, no PR). For Michael, asked in that session: two migrations; what version 8 carries; a setting to hold it back in production; Linux screens learn it last. None of these is written yet.
- 27 Dec: First of two pull requests open: the base of manifest version 8, https://github.com/tinnox-au/tinnox-cms/pull/374. CMS-200 waits for it on main. The dates themselves follow in a second one, built on it. Agreed: one switch, off in production; layouts in schedules wait for a later version.

**Evidence**
Merged on Michael's word, both parts (374 the base, 375 the dates), CI green, reviewed; off until MANIFEST_V8_ENABLED is switched on; not deployed, not tried on a real screen, and Linux screens do not read version 8 yet

### CMS-200

**Notes**
- 26 Dec: Editor, drawing and API part built, tested and reviewed on claude/text-app-styling-820fad (local, no PR). Left: the version 8 part, after the CMS-199 branch may be merged in, then a player try and the PR. For Michael: a switch that keeps version 8 off until all players read it?
- 26 Dec: Michael said yes to one switch for version 8, shared with CMS-199 and off in production at first; CMS-199 builds it. CMS-200 waits until the first CMS-199 pull request is on main, then merges main and adds its version 8 part.

### CMS-203

**Notes**
- 27 Dec: Phase 1 done: the design is committed on branch claude/schedule-layouts-e89dff (docs/portal-v2/schedule-layouts.md), not pushed. It waits for Michael's answers to its decisions; nothing is built.
- 27 Dec: Michael said yes to the design and to building it: three small migrations with one new column permission, and the fallback may be a layout too.
- 27 Dec: The server counts a schedule's items before loading them. Leftover risks come to Michael one by one with their test result.
- 27 Dec: Second pull request open for review: an event can show a layout (steps 6 to 10), on top of the base. Nothing merged; the switch is off.
- 27 Dec: Base merged (pull request 378): manifest version 9 and the player's change of scene are on main, switched off, not deployed. Still to come: events (pull request 393, in review), the default as a layout, the Linux player. Leftover risks stay open.

**Evidence**
merged to main in two parts (378, 393), every check green, reviewed; switched off (MANIFEST_V9_ENABLED) and not deployed

### CMS-204
from: CMS-112

**Evidence**
Merged with green checks and an independent review; three of the four seen in Safari on the iPhone simulator. On visitors' phones after the next phone page deploy.

### CMS-205
from: CMS-189

**Notes**
- 27 Dec: Pull request 391 merged, all checks green. Not released yet: it goes live with the next release of the media worker.
- 27 Dec: Michael decided: "refuse them" (damaged Dolby videos that freeze); "Yes, build it" (count the sound pieces, so damaged files that would freeze a screen are refused as today).
- 27 Dec: Michael, "Yes to all": Michael updates our ffprobe when the weekly check goes red; videos with a second H.264 video as chapters are refused. "Merge when green": the newly accepted files are fine.
- 27 Dec: Not tested: a real Raspberry Pi, recordings straight from a phone, real DV, QDesign or AMR sound.
- 27 Dec: Before screens play sound (CMS-242), add the AAC decoder back: without it a damaged AAC header goes unnoticed.

**Evidence**
PR 391 merged, all checks green: our own smaller ffprobe with the weekly check for ffmpeg fixes. Not released yet; the AAC decoder has to come back before sound goes live (noted on CMS-242)

### CMS-206
from: CMS-112

**Goal.** Close the gaps with Mappedin found on 27 December, easy and not security critical first.
**Order.** Stage 1 easy: 1a to 1e. Stage 2 larger, not critical: 2a to 2g.
Stage 3 safety and a report: CMS-168 (closures on kiosks), 3a, 3b.
Stage 4 more about each place: 4a, 4b, 4c. Stage 5 customers draw maps: 5a, 5b, CMS-180 (IMDF import).
Stage 6 one player release: hours and logos on screens. Stage 7 languages: 7a, 7b.
Stage 8 needs Michael's decision first, each loosens a rule kept on purpose: 8a to 8f.
Stage 9 only when a customer asks or pays: 9a to 9e.
**Rule.** Phone page work goes one piece at a time (same files), map editor work too; the two can run side by side.
**Every piece.** Tests first, an independent review, CI green, then merge.

### CMS-207
from: CMS-206

**Evidence**
Merged inside pull request 390, checks green and reviewed: visitors share a route from the phone page. On the site after the next deploy.

### CMS-208
from: CMS-206

**Evidence**
Merged inside pull request 390, checks green and reviewed: the phone page says when there is no internet. On the site after the next deploy.

### CMS-209
from: CMS-206

**Evidence**
Merged, checks green and reviewed: an automatic accessibility scan of the phone page runs in CI. The problems a person's audit found are CMS-243.

### CMS-210
from: CMS-206

**Evidence**
Merged with green checks and two independent reviews. In the portal after the next deploy.

### CMS-211
from: CMS-206

**Evidence**
Merged with green checks and independent reviews: a member adds a place in the editor. In the portal after the next deploy. Not yet: defibrillator, first aid and assembly point for a new place.

### CMS-212
from: CMS-206

**Notes**
- 29 Dec: The first pull request here also puts the "Text for the plan" of pull request 430 (several stops, CMS-213) into docs/wayfinding-plan.md, as a section of its own after 14.71; it is not in the plan yet.
- 29 Dec: Agreed with its rules, outsourced (branch outsource/cms-212-several-buildings): phone page only; on a map of several buildings every floor name says its building; the page opens on the ground floor of the first building by name. Kiosk, screens and portal stay as they are.

**Evidence**
Merged with GitHub's checks green; reviewed, with the building's heading kept in sight beside its level button. Not tried on a real phone.

### CMS-213
from: CMS-206

**Notes**
- 28 Dec: First add four fixed tests that the last review of 408 found missing (the code is right). 1: a hidden place, or one on another level, never decides whether a room's name is the only one on its level.
- 28 Dec: The other three tests: the exit pays the work limit too; a thing pays only after its point tells the way; the corners of every room count, not only the first. Then the claim on tests in plan 14.68 is true.
- 28 Dec: The four missing tests of the notes above were added in 408 itself before its merge; nothing is left of them for this card.
- 29 Dec: Agreed rules: up to 5 stops in the order added; Next stop only by a press; an emergency place clears the later stops; sharing covers the current stop only; a reload forgets the stops. Goes to an outside agent, branch outsource/cms-213-several-stops. Not together with CMS-212.

**Evidence**
Pull request 430 merged with every check green: up to five stops, one route at a time, Next stop by a press. Not yet tried on a real phone with GPS or a screen reader

### CMS-214
from: CMS-206

**Evidence**
Trial made and looked at: keep 2D, defer 3D, because the tilt hides some shop names and the switch covers shops. Pictures and code are in the history of pull request 400; pull request 403 took it out of main again. Not tried on a real phone

### CMS-215
from: CMS-206

**Evidence**
Merged 28 Dec 2026 with all required checks green; the picture stays in the browser, held by a test that watches every request and store; not yet deployed or tried on a physical phone

### CMS-216
from: CMS-206

**Notes**
- 28 Dec: Design: docs/wayfinding-map-drawing-design.md, one note for CMS-216 and CMS-224.
- 30 Dec: Michael accepted all seven recommendations for drawing rooms and paths ('Accept all'), so building may start. For rooms: TINNOX prepares each floor; staff may change ordinary rooms TINNOX drew; shops that cut across each other are refused, one fully inside another is allowed.
- 30 Dec: Follows from it: TINNOX always works from the customer's latest map, and a prepared floor needs a price and a delivery time before drawing is offered to a customer. Box and free-shape tools are released together.
- 31 Dec: Merged: step 1, Inspect rooms (457, agreed by Michael); step 2, the publish window names every change (458); step 3 (463), a hidden room is asked about by name; step 4 (484), the map check runs in the background. Step 2b is on CMS-224. Nothing is released.
- 1 Jan: Step 5 (486), rename, hide or show an existing room, is merged after three independent checks. Next: step 6, draw and resize rectangles; it is not merged before step 7, free outlines, is ready, so that both come out together.

### CMS-217
from: CMS-206

**Notes**
- 29 Dec: Agreed, outsourced in two pull requests: remove, then add from a list. Reverses 'hidden, never removed' (plan 14.43). Emergency places can only be hidden; that a kind can be changed first is accepted. New rows need latitude and longitude and start hidden.
- 29 Dec: Pull request 435 is part 1 only, removing a place. Part 2, adding places from a list, has not started: the card stays open after the merge.
- 29 Dec: Part 1 (remove a place) is merged, Pull request 435. Part 2 (add places from a list) is next; the card stays open until it is merged.

**Evidence**
Pull requests 435 (remove a place) and 443 (add hidden places from a CSV list) are merged; all checks passed on 443. Rules in the wayfinding plan, sections 14.74 and 14.76.

### CMS-218
from: CMS-206

**Evidence**
Audit report posted as a comment on pull request 390: the phone page does not meet WCAG 2.2 AA yet, 12 problems (3 high, 9 medium), all older than that pull request as far as checked. The VoiceOver and TalkBack passes by a person are not done

### CMS-219
from: CMS-206

**Evidence**
Merged after review: the report and its CSV passed the isolation, role and page tests on the merged tree, and planted faults were caught

### CMS-220
from: CMS-206

### CMS-221
from: CMS-206

### CMS-222
from: CMS-206

### CMS-223
from: CMS-206

### CMS-224
from: CMS-206

**Notes**
- 28 Dec: Design: docs/wayfinding-map-drawing-design.md, one note for CMS-216 and CMS-224.
- 30 Dec: Michael accepted all seven recommendations ('Accept all'; DEC-63, 454), so building may start: a split of a corridor closed now waits as a draft; an Admin or Owner confirms each walk staff mark step-free; 'someone walked it' is asked, not stored.
- 30 Dec: Also accepted: publishing names every emergency place whose way changes, each with its own confirmation, and is refused if one loses every way on foot.
- 30 Dec: Michael accepted ('Accept all four'): up to ten new step-free walks on a floor get one tick each, above ten one tick covers the floor. Taking the last way not closed now to an emergency place needs its own confirmation, checked by the server.
- 31 Dec: Step 2b (462), the server's check, is merged. Michael accepted its six remaining risks ('accept other risks'); review by 30 March 2027. For very large sites TINNOX counts the places before quoting.
- 31 Dec: Steps 3 and 4 (463, 484) are merged. Step 5 is being built (CMS-216); the first steps for walks come after it. Nothing is released.
- 31 Dec: Michael ('Yes, allow it'): the portal may run background workers from its own files, for the map check in step 4. The worker gets its own strict policy: only the portal's scripts, no connections.
- 31 Dec: Michael ('Yes, add it'): the portal may list Playwright, the browser test tool, as a development tool for the test of that worker.

### CMS-225
from: CMS-206

### CMS-226
from: CMS-206

### CMS-227
from: CMS-206

### CMS-228
from: CMS-206

### CMS-229
from: CMS-206

### CMS-230
from: CMS-206

**Notes**
- 30 Dec: Outsourced, branch outsource/cms-230-read-aloud. Only on a press, only voices the browser says are on the phone, no voice for Vehicle, no change of the privacy text.
- 30 Dec: Michael: 'Yes, Android too'. The page cannot tell whether an Android voice uses the internet, so the privacy text gets one new line saying it may. This replaces 'no change of the privacy text' in the note before. A lawyer still has to read that text.

**Evidence**
Merged: 'Read aloud' on the phone page, all checks passed. Still to try on a real iPhone and Android phone, Android with the internet off first.

### CMS-231
from: CMS-206

### CMS-232
from: CMS-206

### CMS-233
from: CMS-206

### CMS-234
from: CMS-206

### CMS-235
from: CMS-206

### CMS-236
from: CMS-206

### CMS-237
from: CMS-206

### CMS-238
from: CMS-206

### CMS-239
from: CMS-206

### CMS-240

**Evidence**
Merged on Michael's word with every check green, the browser suite included; not deployed, not tried on a real screen

### CMS-241
from: CMS-199

**Notes**
- 29 Dec: 29 Dec: layouts in schedules (CMS-203) and weather need manifest version 9 on Linux screens too; plan both versions in the same device releases if possible.

### CMS-242
from: CMS-17

**Notes**
- 27 Dec: Michael agreed to all seven recommendations of the design (docs/sound-on-screens-design.md, section 12).
- 27 Dec: Michael, "Yes to all": one shared sound output in the player; a video behind the full-screen error screen is silent.
- 28 Dec: Merged, not released: design 394, Linux proposal 396 and 402, player groundwork 395, sound setting 397, the setting sent to the players 414. Every screen is muted.
- 28 Dec: Portal step (row 3), the Sound tab and Mute button: pull request 420, merged with all checks green, not released.
- 28 Dec: Player step (row 5), player 0.14.0: pull request 419, merged with all checks green, not released. Still to record: the two residuals of DEC-59, once Michael says so.
- 28 Dec: Still to do: the Linux image with sound (row 6a) and the end-to-end test (row 7).
- 27 Dec: On the bench Pi videos send sound to HDMI, also after a pulled cable (docs/linux-player-sound.md). Nobody has listened yet: needs a television with speakers or wired earphones.
- 27 Dec: Before sound goes live: add the AAC decoder back to our ffprobe (CMS-205), so that a damaged AAC header is noticed.

### CMS-243
from: CMS-218

**Notes**
- 28 Dec: Also from the last review of pull request 390, all Low: correct plan 14.62 (a destination's name can lie partly under the no-internet line on a wide screen); a test at 1366x768 with 150 % text; the pin under the level buttons on 2 routes.
- 28 Dec: 28 Dec: pull request 407 is merged. Its second review found one Medium (on a narrow screen with no internet, the arrow keys scroll the page away from the place they reach) and three Low: a small follow-up pull request is in work.
- 28 Dec: Pull request 416, the follow-up, is merged: all 12 problems and what the reviews found are fixed on main. Left on this card: a person's VoiceOver and TalkBack passes on real phones, after the next deploy.
- 29 Dec: The real phone pass also covers several stops in one route (CMS-213, pull request 430): walk two stops with GPS and press Next stop; add, remove and Next stop with VoiceOver and TalkBack. Never press Call 000.

### CMS-244
from: CMS-243

**Notes**
- 28 Dec: Two pull requests: 406 (the cues), then place outlines in the routing graph, so that a shop on both sides of a path is never a cue. Both before the next player release and before any customer's map.
- 28 Dec: 28 Dec: pull request 406 is merged (directions say which way to set off). The second part, 408 (a shop's shape), is in independent review. The card stays open until both are in; both go in before the next player release.
- 28 Dec: Review of 408: nothing wrong is new, but two ways to draw a shop are still said wrongly (two rooms of one name; its point in another area) and an extreme map could hang the page. Being fixed in 408 before it is merged.
- 28 Dec: Last review of 408 agrees to the merge: no false sentence in 19,965 on random maps, both centres equal. It is merged when its checks pass. Four missing tests are noted on CMS-213.

**Evidence**
406 and 408 are on main; the last independent review of 408 found no false sentence on random maps and both demo centres unchanged; all checks passed. Not deployed yet; kiosks get it with the next player release.

### CMS-245

**Evidence**
Merged 28 Dec 2026 with all required checks green; the calendar and its warning agree with eventCovers in property tests; not yet deployed, and the user guide needs a few lines on it

### CMS-246

**Evidence**
Merged 28 Dec 2026 with all required checks green; a real picture, video, app and web card played in order and on time in Chromium and nothing ran after closing; not yet deployed, and the user guide needs a few lines on it

### CMS-247

**Evidence**
Customer user guide in docs/user-guide on main: eleven pages with pictures of invented data, checked against the portal's code; live first sign-in steps not yet tried with a new account

### CMS-248

**Notes**
- 28 Dec: Scope: portal only, the list's row menu, with the existing read and create routes. No new route, permission, audit action or migration. Branch outsource/cms-248-duplicate-schedule.

**Evidence**
Duplicate in the Schedules row menu makes an unassigned copy; reviewed, tested with today's main and merged; planted faults caught

### CMS-249

**Notes**
- 28 Dec: Scope: portal only, the library's selection bar, one save of the playlist, all files or none. No new route, permission, audit action or migration. Branch outsource/cms-249-add-files-to-playlist.

**Evidence**
Pull request 428 merged with every check green: several files go to a playlist in one save, and the page stays where the person was working

### CMS-250
from: CMS-181

**Notes**
- 28 Dec: The kiosk's rows show name and level only. The phone's rule ('near <landmark>') is in docs/wayfinding-plan.md section 14.71. The screen directory already shows the walking time, which would be the simplest difference.

**Evidence**
The kiosk list says 'Level 1 · near Bean Theory' by the phone page's rule. A long landmark is cut, the level never. Rows were drawn and looked at. Every check was green, end-to-end included. Screens show it after the next player release

### CMS-251
from: CMS-6

**Notes**
- 28 Dec: A person does this. Pull request 425 has a five-step list of what to try first, and smaller observations still open; the first is that playlist and screen previews do not give the text of a message.
- 28 Dec: From CMS-6: small text over the frosted page header (subtitle, Saved status, back link) can fall below 4.5:1 when dark content scrolls under it; a design choice.
- 31 Dec: PR 472 is merged: focus after saving, stale field errors and the playlist counts are corrected. The Pairing tab is left out on purpose.
- 31 Dec: Listen for three things: the playlist heading may also speak when the list loads; the error summary is read again when a field is corrected; Enter in an empty Name that already has focus gives no new focus.
- 31 Dec: Schedule editor (PR 480). Listen: is 'Moved event 3 ...' cut off when the error summary is showing? After Add event, are 'Added event 4' and the calendar's message both heard?
- 1 Jan: Playlist editor (PR 482). Listen: is the position said twice after a move (button and announcement)? In Preview, is there a pause in 'Item 1 of 1, 10 s', and is the time joined to the item's name?

### CMS-252
from: CMS-102

### CMS-253
from: CMS-203

### CMS-254

**Evidence**
Deploy green; eight of nine checks passed, the ninth had nothing to open

### CMS-255

**Notes**
- 29 Dec: Seen: the layout's page only has a link: Open a screen in Screens, then choose Assign layout. A playlist already has Assign to screens in its row menu and on its page.

**Evidence**
Merged to main on 30 Dec; not yet on the test server

### CMS-256

**Notes**
- 29 Dec: Seen: for a layout the preview shows the main zone's first picture over the whole frame, with a sentence saying so. The layout editor already draws all zones; use the same drawing.

**Evidence**
Merged to main on 30 Dec; not yet on the test server

### CMS-257

**Notes**
- 29 Dec: 1 Create layout keeps the hint about the band for shapes without a band. 2 Create layout says Top right zone, the editor says Zone 2. 3 The Layouts list has a Band column that says Custom for every layout without a band.
- 29 Dec: 4 The Playlists list says Screens 0 for a playlist that plays through a layout or a schedule. 5 The preview is about 360 px wide in a 1512 px window, and names of small zones are cut.

**Evidence**
Merged to main on 30 Dec; not yet on the test server

### CMS-258

**Notes**
- 29 Dec: Seen: the preview filled every zone, the screen showed black bars, because a new screen plays Contain. With the screen's Default fit on Cover, screen and preview were the same. The plan (4.14) knows that fit and crop differ, but no text says so.
- 29 Dec: Also worth having: the fit choice inside a zone's Choose media or apps. Today it is only on the playlist's page.

**Evidence**
Merged to main on 30 Dec; not yet on the test server

### CMS-259

**Notes**
- 29 Dec: Seen: main zone's right edge typed as 1400 px. Zones 2 and 3 then overlapped it, and Save was refused until 1400 was typed in both as well.
- 29 Dec: Typing must not move neighbours by itself: it passes through 8 on the way to 80 (plan, section 4). So for example a button beside the overlap message: Move the zones that touch it.

**Evidence**
Merged to main on 30 Dec; not yet on the test server

### CMS-260
from: CMS-195

### CMS-261

**Notes**
- 30 Dec: 1: while adding a stop, searching for defibrillator or first aid says 'No place matches that' though the map has one. 2: Next stop goes away indoors when a GPS trip's position is rougher than 50 m, or when Avoid steps is turned on at a stop.
- 30 Dec: 3: a double tap on Next stop skips a stop, on Remove takes two away, with no undo. 4: adding a stop before a start is chosen closes 'Where are you?', and a tap on the map then replaces the destination.
- 30 Dec: 5 (older): the keyboard focus is lost when arrival hides the directions. 6 (older): back from 'no route', no step is chosen. Found on main on 30 Dec, each checked by a second reviewer.

**Evidence**
Merged 30 Dec: all six findings fixed, each with a test; two independent reviewers agreed, their two small findings corrected before the merge; 16 checks passed. Not tried on a real phone or with a screen reader.

### CMS-262

**Notes**
- 30 Dec: 1 (Medium, partly older): kind changed in one save and removed or hidden in the next, a defibrillator visitors see goes and the publish dialog does not say it was one; past ten lost places it is not named. Say it at the first save too.
- 30 Dec: 2: undo or remove pressed while a lost save is checked leaves the old version shown as Saved (new with 435). 3: 'Visitors could already see the room' is said of a room no visitor has seen.
- 30 Dec: 4: removing or hiding one of two kiosks makes links and codes with no start, or an unknown one, begin at the kiosk left; nothing says so. 5 (older): 'can no longer be reached' is said falsely on maps with separate paths.
- 30 Dec: Small: two places of one name are not told apart in a removal; hiding the last place of a category is not said. The files are in use by CMS-217 part 2: fix after it, or together with it.

**Evidence**
Merged 30 Dec: the publish dialog names every emergency place visitors would lose or see as another kind, whatever saves led there; the other findings of the review fixed too. Two independent reviewers agreed; their small findings corrected; 16 checks passed.

### CMS-263
from: CMS-168

### CMS-264

**Notes**
- 30 Dec: Outsourced with CMS-265 as one pull request, branch outsource/cms-264-265-unreliable-tests.

**Evidence**
Merged. A real fault: the Change menu shut when the layout preview arrived. The button now stays where it was pressed; new tests failed before the fix.

### CMS-265
from: CMS-259

**Evidence**
Merged. A fault of the test only: Vitest moved the false clock while text was typed. The test now moves the clock itself; the editor is unchanged.

### CMS-266

**Notes**
- 31 Dec: PR 475 is open. The cause is proven in CI: with a one second delay in the player the old test fails with the same error, and the new one passes. It was the test, not the player.

**Evidence**
With a one-second delay added, the old test failed with the same message as on PR 452 and the corrected test passed; the merged change passed all of its checks.

### CMS-267

**Notes**
- 31 Dec: PR 471 is open: the random test draws 800 cases instead of 600, so its own minimum no longer fails by chance. PR 470 makes CI print the first error. A search found no turn to the wrong side in about 3.4 million cases.
- 31 Dec: PR 471 is merged. Answer to the question: no turn to the wrong side was found; the test could fail by its own minimum. Left: PR 470 (CMS-269), which makes CI print the first error; this card is done when that is merged. CMS-272 has the other random test.

**Evidence**
No turn to the wrong side was found in a search of over three million cases; the test could fail by its own minimum and now draws enough cases. CI prints the first error and its seed since PR 470.

### CMS-268

**Notes**
- 31 Dec: Michael asked for a code review by GPT-6.3-Astra of each step before it merges.
- 31 Dec: Michael decided: a push also names the content it is for, and the server leaves out a screen that was given something else meanwhile. No database or permission change.
- 31 Dec: Merged: step 1, ticked screens always in view (459); step 2, Push this playlist and Push this layout (464); step 3, the same press from a screen's page and the Screens list (466); a push names its content (469). Not tried on a real screen yet.
- 31 Dec: Step 4, Push this schedule to many screens, begins. It is the last step.
- 1 Jan: Live on the test server since 1 Jan, with CMS-278: the deploy was green and the served portal has the new code. Still to do: push a playlist, a layout and a schedule to two or more real screens.

**Evidence**
All four steps are merged with every GitHub check green, and GPT-6.3-Astra reviewed 464, 466, 469 and 477. Not tried on a real screen yet.

### CMS-269

**Notes**
- 31 Dec: Cause unknown: the CI log says only that the first try failed, not why. PR 453 does not touch the portal. Six local runs of this test alone, light and dark, all passed. First step: make CI print the first try's error.
- 31 Dec: Cause: an event with a last day was redrawn every second, which interrupted every scan on a slow machine. PR 470 redraws it only when its last run is over, and makes the CI log say why a flaky test failed first (also the seed CMS-267 needs).

**Evidence**
PR 470 is merged with every check passing; the page is drawn again only when an event's last run is over

### CMS-270
from: CMS-168

**Notes**
- 31 Dec: PR 473 is open: the test of the no-internet line now waits until the map is at rest. The second test (most likely the markers one) did not fail in 40 runs under load, and it has no fixed wait, so it is unchanged.

**Evidence**
Both fixed waits are gone: the test waits until the map is at rest. It passed 20 of 20 runs alone and 10 of 10 under load, and still fails when the map is moved on purpose.

### CMS-271
from: CMS-168

### CMS-272
from: CMS-267

**Evidence**
The test accepts one proven tie in a run and nothing else. The six known seeds pass, planted faults still fail it, and a printed failure no longer passes on replay. Every check was green. One other rare cause stays open as CMS-283

### CMS-273
from: CMS-116

**Notes**
- 31 Dec: Cause, from the CI log: the test looks for the link's name on the whole page and also finds the title of the code window, which is still closing. Likely fix, not tried: match the name exactly, or look in the list only.
- 31 Dec: An exact match of the name is not enough: the closing window also holds the link's address, which the next line reads. Better: wait until the address is gone. The same pull request can repair two tests that fail by chance and the doubled ids in the page scans' data.

**Evidence**
The proof run with a delay added fails with the old wayfinding test and passes with the new one; every check of the PR was green, end-to-end included

### CMS-274

**Notes**
- 31 Dec: All 2,621 tests passed in both runs; the job was cancelled within a second of finishing. Part 2 took 14 to 24 minutes in the other runs. Options: a third part, a new balance of the parts, or a higher limit.
- 31 Dec: The component job has the same fault: on 31 Dec it was cancelled on main at its 15-minute limit (after PR 473), as Chromium's packages were slow to install. Proposal: move six slow files to part 1; limits 25 to 35, 15 to 25, and unit tests 15 to 20 minutes.
- 31 Dec: Also on main on 31 Dec: integration part 2 was cancelled at 25 minutes after PR 466, this time before its tests had finished. That is four cancelled jobs in one day, two of them on main.

**Evidence**
The two integration parts of its own CI run took 15 and 14 minutes, under a limit that is now 35; before, one part could reach its 25-minute limit with every test passed

### CMS-275

**Evidence**
Every control of a playlist tile names its item and position, and a PDF with every page skipped shows a true total; tests hold both, and every check was green, end-to-end included. Not yet heard with a screen reader

### CMS-276

**Evidence**
Adding, moving and removing an event is announced, and the playlist link names its playlist; tests hold both, and every check was green, end-to-end included. Not yet heard with a screen reader

### CMS-277

**Evidence**
The three sentences are on main in the agreed words, each held by a test, and the user guide matches; every check was green, end-to-end included

### CMS-278
from: CMS-268

**Evidence**
Merged to main with every GitHub check on the pull request green, and GPT-6.3-Astra reviewed it with nothing to fix. Not tried on a real screen yet.

### CMS-279

**Notes**
- 31 Dec: apps/media-worker/Dockerfile fetches ffmpeg with a plain ADD, which failed here on one reset connection. Proposal: fetch it with retries, keeping the same checksum. The job on PR 480 is run again after this note; its code is not the cause

**Evidence**
Both downloads are tried again for about a minute; a wrong checksum stopped the build in a proof run, and the real build passed in CI. Every check was green, end-to-end included

### CMS-280

**Evidence**
The report says when the chosen dates are older than the playback we keep, and Refresh with no result keeps the focus. Every check was green; one end-to-end part needed a second run because of an unrelated test (CMS-286)

### CMS-281

**Notes**
- 1 Jan: In work: focus after 'Try again', and the number of screens a search finds. The error on a file's tags is left out: it needs more than 50 tags, which the list does not allow, and the change proposed would not help while the tag list is closed

**Evidence**
Focus stays on the preview after Try again, and the screen picker says how many screens a search found. Planted faults were caught by the new tests. Every check was green, end-to-end included. Not tried with a real screen reader

### CMS-282

**Evidence**
The LED installation guide is in docs/led-install-runbook.md and linked from the README. Its steps were compared with the bench record and the player's code. Every check was green, end-to-end included

### CMS-283

**Notes**
- 1 Jan: Not a fault customers can meet: it needs two paths drawn over the same stretch, and the map checker refuses every such map. The random test draws such maps, so it can still fail, seen once in 386,439 cases
- 1 Jan: Cause: two ways out of a junction have the same angle, and rounding in the 14th decimal decides which is 'sharper' (told() in wayfinding-directions-v2.ts). Likely fix: compare the angles with a tiny tolerance, or let the test draw no overlapping paths
- 1 Jan: Correction: customers can meet it. On a map the checker accepts, a short path and a slightly longer one round a pillar that meet again within 5 m have the same angle; drawing one the other way changed the words in a few of the cases tried. The fix covers both.

**Evidence**
Directions stay the same whichever way a path is drawn, also where two paths lead round a pillar. A path that joins the route again at once is no longer counted, so the words cannot lead into a dead end between the two. All checks and a long random run passed.

### CMS-284

**Evidence**
Merged with all checks passed; the layout test runs with a fixed date for files of this year and of last year

### CMS-285
from: CMS-270

**Evidence**
Merged with all checks green, end-to-end included: the phone map test now waits until the map has scrolled back before it measures a place. With the scroll event delayed on purpose the old test failed and the new one passes.

### CMS-286
from: CMS-264

**Notes**
- 1 Jan: 1 Jan: After a click on Change the item 'Choose a playlist…' did not appear for 15 seconds. PR 494 does not touch this page. First time seen; the test is from CMS-268. Cause not proven: likely the fault of CMS-264 again, by a page movement its repair does not cover

**Evidence**
Merged with all checks green, end-to-end included: the Change content menu stays open whatever arrives above it, also several answers at once or during a scroll, and a person's own scroll is left alone. Every planted fault was caught.

### CMS-287

**Evidence**
Merged with all checks green, end-to-end included: the screens list and the playlist library say a count only once every list has answered, files stay in place when it comes, and a loading look shows until then. Every planted fault was caught.

### CMS-288

**Evidence**
Merged with all checks green, end-to-end included: features that are not built yet now say "Planned. Not available yet." in the agreed wording, and the Audio page says what it will hold.

### CMS-289

**Evidence**
Merged with all checks green, end-to-end included: the buttons that choose what a layout zone plays, cancel a new folder and dismiss a message now each say which one they are to a screen reader.

### CMS-290

**Evidence**
The guide explains an event's first and last day and a heading's size, weight and alignment, each statement checked against the code. Every check was green. The picture of an event does not show the date fields yet

### CMS-291

**Evidence**
merged with every CI job green; the runner and the catalogue test refuse a changed definition (12 planted faults caught at review)

### CMS-292

**Evidence**
merged with every CI job green; every completion order of one update and one revocation is walked in the unit job; not yet deployed, and unproven on a physical device

### CMS-293

**Evidence**
merged with every CI job green, the shipped-image job included; leftover files, a stale migration container and a stop signal are held by tests (faults planted at review)

### CMS-294

**Evidence**
merged with every CI job green; guard and workflow shape held by tests (4 planted faults caught at review); the tag path itself is unproven until the first real tag

### CMS-295

**Notes**
- 1 Jan: Michael, 1 Jan 2027: the revocation order is the rule. Retire first; revoke only when every screen reports a release first published under a key the new set keeps.
- 1 Jan: Michael, 1 Jan 2027: only the owner decides to use --strand-devices. Releases are not signed with both the active and the spare key for now.

**Evidence**
merged with every CI job green; the key-set tool refuses a new revocation or a left-out key without the releases to keep; the runbook and design state the retire-first order (owner confirmed 1 Jan)

### CMS-297
from: CMS-296

**Evidence**
merged with every CI job green; the search and the launcher comparison run in the unit job; no frozen file changed

### CMS-298
from: CMS-295

**Evidence**
merged with every CI job green; a copy under a revoked key gives way only to a verified copy of the same release; reviewed twice, five planted faults caught; needs a new image, unproven on a device

### CMS-299
from: CMS-285

**Notes**
- 1 Jan: Files: wayfinding-closures.browser (221), listSummary.phone (153), PlaceEditor (3706 and 3814, T24), PlaylistPreviewDialog (319). Six sessions worked on this Mac at the time. Not seen in CI. Cause not looked into
- 1 Jan: Scope: five tests in five files, tests only. The tap tests in PlaceEditor (T24) are left out: they guard a privacy rule and have their own card. ScreensList 975 stays as it is until its first error is seen in full.
- 1 Jan: One more of this kind, seen in the full component run for CMS-305, green when run again: player-web app.browser.test.ts, 'asks at its start, draws the way round': the line about closed paths was there, '2 min' was not yet. Given to this card's session, cause first.

**Evidence**
Six tests that failed by chance on a busy computer no longer do: each was made to fail on purpose first and passes with the same delay now. An independent review checked that each still catches the faults it caught before. All checks passed.

### CMS-300
from: CMS-293

**Evidence**
merged with every CI job green; the temporary file is removed on a failed write or a stop, and the stop is logged; reviewed independently, nine planted faults caught; first real run at the next server release

### CMS-301
from: CMS-296

**Notes**
- 1 Jan: Michael, 1 Jan 2027 ('Yes to all'): a fourth change (onStart: a bad current release gives way to the previous one); the new start also applies when every confirmed release in the marks is bad.
- 1 Jan: Michael, 1 Jan 2027: the case that stays (two storage faults, a raised floor, the only good release below the floor) is recorded as a residual; the floor is not weakened.

**Evidence**
merged with every CI job green; four ways into the dead end closed in the frozen code, pins moved, RES-181 recorded; reviewed twice and ten planted faults caught; needs a new image, unproven on a device

### CMS-302
from: CMS-296

### CMS-303
from: CMS-285

**Notes**
- 1 Jan: Read in the code, not seen in a run: map-view.ts bringIntoSight leaves the map box scrolled until MapLibre's scroll event, so a key held on a slow computer measures shifted buttons. Likely fix: set the map box's scrollLeft and scrollTop to 0 right after scrollIntoView.

**Evidence**
A quick second arrow press no longer chooses a shop hidden under the zoom buttons: the map goes back to its place at once. An independent review compared many places in seven window sizes and found none less in sight. All checks passed.

### CMS-304
from: CMS-286

**Evidence**
An open menu or tooltip now follows its button whatever moves it, also where the page cannot scroll, and closes when the button leaves the window. Reviewed twice; an arrow key on the button of an open menu no longer upsets it. All checks passed.

### CMS-305
from: CMS-287

**Evidence**
The note about apps shows as soon as a folder or tag filter is on, so late lists no longer move the files. Measured on the full playlist page and in the layout dialog, on a desktop and a phone width: the files stay in place. All checks passed.

### CMS-306
from: CMS-195

**Notes**
- 1 Jan: Seen in main's CI right after PR 507, which changes only portal words. VACUUM kept every deleted row, as when another transaction is open; likely the server's own autovacuum or analyze (not proven). The command's message was right, the test is too strict.
- 1 Jan: Cause proven in a throwaway database: while PostgreSQL's automatic ANALYZE of another table runs, VACUUM keeps every deleted play row; a second VACUUM clears them. Failed twice on main. Suggested fix: repeat the clean-up a few times before warning; the test stays strict.
- 1 Jan: Correction: caught in a real run, the rows are gone; the count is wrong. The statistics add the last second's deletes after the VACUUM, so the warning is false. An automatic ANALYZE can hold rows back too, but was not the cause. The agreed fix covers both: clean up again before warning.

**Evidence**
After a customer's plays are deleted, the clean-up runs again a few times before it warns that rows are left, so the warning is true when it appears. All checks passed, and a test with an old transaction held open proves the warning still comes when rows really stay.

### CMS-307
from: CMS-299

**Notes**
- 1 Jan: Taken out of CMS-299: these T24 tests guard a privacy rule, so they get their own review. On a slow computer a tap can come after the half second in which taps are refused, and then counts as a yes. Wait for PR 496 and 510, which change the same file.

### CMS-308
from: CMS-305

**Evidence**
The layout dialog keeps one height and waits for the tags, so files, search field and buttons no longer move when apps, web pages or maps arrive late, at desktop and phone width. Tests caught every planted fault that moves a file. All checks green, two independent reviews.

### CMS-309

**Notes**
- 1 Jan: Seen on PR 517: a job failed on a lost connection while it installed packages, before any test. Cause: setup-node in the secret scan jobs keeps a cache by default but installs nothing. Likely fix: package-manager-cache: false in the jobs without npm ci (ci.yml, secret-scan.yml).

**Evidence**
The five CI jobs that install nothing no longer keep an npm cache; both secret scan jobs of the pull request saved nothing and still scanned everything. A unit test holds the rule for every workflow. All checks green, two independent reviews.

### CMS-310
from: CMS-304

**Evidence**
While a screen's menu is open, and until the next answer after it closes, rows and tiles keep their places and still show new values. Every planted fault turned a test red, and a random test found no row that an answer moved. All checks green, independent reviews done.

### CMS-311
from: CMS-301

**Evidence**
merged with every CI job green; after lost files the next installed release is behind the one started, repair mode goes on to a demoted one only after an unreadable target; RES-182 accepted three times; reviewed three times; needs a new image

### CMS-312
from: CMS-298

**Evidence**
merged with every CI job green; a held copy with a damaged or wrongly signed release.json gives way to a verified one; RES-183 accepted; reviewed twice, planted faults caught; needs a new image, unproven on a device

### CMS-313
from: CMS-311

**Notes**
- 2 Jan: 2 Jan: built on a branch, not merged. The search found a new holding page until a visit when the release that withdrew the others can never be read. Waits for CMS-319, then for Michael on what is left.

### CMS-314
from: CMS-310

**Evidence**
Merged after independent reviews, a second check of each finding and a recheck of the lead's fixes; all CI checks passed. The Media library stands still while a file's menu is open and for a second after it closes. Not deployed yet.

### CMS-315
from: CMS-308

**Evidence**
Merged after independent reviews, a second check of each finding and a recheck of the lead's fixes; all CI checks passed. Late tags no longer move screens in the emergency panel and the screen picker. Not deployed yet.

### CMS-316
from: CMS-310

**Evidence**
Merged after two independent reviews and a second check of each finding; all CI checks passed. Notices, first tag chips and status counts on the Screens list wait while a row menu is open. Not deployed yet.

### CMS-317
from: CMS-308

**Evidence**
Merged after independent reviews, a second check of each finding and a recheck of the lead's fixes; all CI checks passed. Files, web pages and maps in the layout library keep their places while late answers arrive. Not deployed yet.

### CMS-318
from: CMS-296

### CMS-319
from: CMS-312

**Evidence**
merged with every CI job green; option A accepted by Michael in RES-182 and RES-183; two independent reviews, 9 planted faults caught; no frozen file changed; not run on a device

### CMS-320

**Evidence**
merged with every CI job green; 19 pinned answers of released players, every player route pinned or exempt with a reason, a stated rule for a Zod upgrade; five planted faults of mine and 34 of the worker's caught

### CMS-321

**Evidence**
merged with every CI job green; enterOrg works once (RES-07 closed), cross-org test compares headers, no cast to never outside tests, the crossOrg flag is checked; reviewed twice; two planted faults of mine caught

### CMS-322

**Evidence**
merged with every CI job green; bootstrap and builder guards fail closed, ShellCheck runs in the required job on scripts outside the image recipe, RES-51 narrowed; reviewed independently; three planted faults of mine caught

### CMS-323

**Evidence**
merged with every CI job green on a head that includes the tag lock order; a deadlock victim answers 503 with Retry-After 2 on every route with a transaction, sign-out included, and is logged at error; reviewed independently

### CMS-324

**Evidence**
run by hand, offline: zizmor 1.34.0 on 10 workflows, two cache alerts judged not exploitable; cfn-lint 1.64.0 on 8 templates, none; no gate; report kept

### CMS-325

**Evidence**
merged with every CI job green; release.sh asks the migration runner to check before the API stops, the outage window is tested, Deploy needs a sweep of the script; reviewed independently; first real release unproven

### CMS-326

**Evidence**
merged with every CI job green; the review router has rules for device code, frozen and wire pins, shell files and weakened checks, and a test that every command it names is a CI step

### CMS-327

**Evidence**
merged with every CI job green; an edit locks the tags it adds and removes before it touches join rows, so the reproduced four-request deadlocks are closed; reviewed twice; hard media deletes stay as CMS-330

### CMS-328

**Evidence**
merged with every CI job green; channel-move refuses a first offer of a release unless --first-channel confirms, the check and the move share one lock and transaction; reviewed independently; first real use unproven

### CMS-329
from: CMS-327

### CMS-330
from: CMS-327

### CMS-331
from: CMS-315

### CMS-332
from: CMS-316

**Notes**
- 2 Jan: Found in the review of CMS-316: a waiting notice on the Screens list can also push the open More tags menu, and the line under the page title can wrap to a second row while a menu is open (18 px).

### CMS-333
from: CMS-315

**Notes**
- 2 Jan: Found in the review of CMS-315: in the screen picker a tag that was already chosen can stay on while the tags fail to load, so screens stay hidden with no chip to show why.

### CMS-334
from: CMS-315

### CMS-335
from: CMS-317

### CMS-336

**Evidence**
merged with every CI job green, the image's Node job included; a table test of 1,878 signed but wrong bodies for the frozen readers, a written specification, and a test that the image's Node refuses the 14 weak keys; reviewed independently

### CMS-337

**Evidence**
merged with every CI job green; 92 recorded planted faults for the deploy guard and the workflow shape tests under the new control S14.1; the npm cache is off on every release path; three planted faults of mine caught

### CMS-338
from: CMS-336

### CMS-339

**Notes**
- 2 Jan: Shrunk case: zones [{0,0,3,1},{3,0,9997,1},{0,1,4,9999},{4,1,9996,9999}] as x,y,width,height; zone 0, handle se, area 16x16, one press axis x px -10. Not caused by the pull requests merged that night; none touches the portal.
- 2 Jan: Main CI after the merge of PR 542: the test "nudged: any run of presses keeps a valid layout" in layoutGeometry.property.test.ts failed once, then passed on retry, which rule U-15 counts as red. It read: expected -1 to be >= 0. The seed is in that run log.
- 2 Jan: Reproduced on main: the press to the left moves the zone's right edge from 3 to 4, one unit the wrong way. No value goes below zero; the -1 in the log is the test's own direction figure.

### CMS-340
from: CMS-315
