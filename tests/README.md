# tests

Repository-level tests of TINNOX CMS prototype M0. All of them run against real
services; nothing is mocked except where a file says so in its header.

| Directory | What | Command (from the repository root) |
|---|---|---|
| `integration/` | Integration and security-boundary tests (vitest). Real PostgreSQL as the runtime role, the real API on a real listener, the real media-worker container image. | `npm run test:integration` |
| `e2e/` | Browser end-to-end tests (Playwright, Chromium). Real Keycloak sign-in with TOTP, real API process, production builds of the portal and the player in separate browser contexts. | `npm run test:e2e` |
| `bench/` | ENT-01's story for a person at a real screen (`licence-hold.ts`): seven stops, each ended by pressing Enter. No workflow runs it. It uses the browser suite's ports and database, so never beside that suite. | `node --import tsx tests/bench/licence-hold.ts` |
| `support/` | `dev-identity.ts` (generated development users, TOTP codes), `png.ts` (PNG writer and reader for synthetic images and pixel checks). | |

Development users (`support/dev-identity.ts`, `DevUserName`): `operator` (Owner of "TINNOX Internal"; every spec defaults to it), `secondOrgOperator` (Owner of the second organisation), and since stage C `admin` (Keycloak username `org-admin`), `editor` and `viewer`, the Admin, Editor and Viewer of "TINNOX Internal". `npm run setup` adds missing users to an existing credentials file; the Keycloak container must then be recreated (setup prints the command) and the database re-seeded.

Stage B slice 2 (built-in apps) added `e2e/07-apps-player.spec.ts` (apps drawn by a
paired player: the site's time zone, item order and index, a finished countdown, a QR
code, a ticker on a strip canvas and on a screen rotated 90°, reduced motion, text fit, a Text
app in the size, weight and side chosen for it (version 8, CMS-200), no CSP violation) and `e2e/08-apps-portal.spec.ts` (creating and editing an app through
the portal by keyboard, the contrast warning, adding an app to a playlist and pushing,
deleting an app in use, the still ticker preview, no CSP violation and no web storage).

Stage B slice 4 (layouts) added `e2e/12-layouts-portal.spec.ts` (creating a layout through the
dialog by keyboard; a band with no playlist refused, with the error summary leading to its
field; the band height stepped with the keyboard and the preview's pixel sizes on landscape,
portrait and a small LED shape; assigning the layout on a screen's page and pushing it; the
refusals to delete a layout a screen has and a playlist a layout uses; a playlist replacing the
layout; phone width; no CSP violation and no web storage) and `e2e/13-layouts-player.spec.ts`
(a main zone and a Ticker band on four canvases, rotation and a content rectangle included:
version 5, the zone boxes within 1 px, the ticker size, the reduced-motion wrap, a band-height
change, and back to version 1). `support/operator.ts` gains `bandLayout`, `createLayout`,
`replaceLayout` and `assignLayout`; `support/portal.ts` gains `createLayoutInPortal`,
`saveLayout` and `assignLayoutOnScreenPage`; `support/player.ts` gains `zoneBox`. The layout
canvas editor plan (question 5) added a test to `e2e/13-layouts-player.spec.ts`: four zones with
gaps between them and one inset zone, each in its box, the gaps black. Its slice 1 added a test
to `e2e/12-layouts-portal.spec.ts`: zones sized by their edge fields, split, made the main zone,
removed and brought back with Undo, and stored to the basis point. Its slice 2 added another:
a band resized by dragging the edge it shares with the main zone, both zones following, and the
stored basis points following the drag. Its question 7 added a third: a zone named and an edge
typed in pixels, both stored, the edges in per cent again after a reload. CMS-198 added a fourth:
apps chosen for a zone, no playlist before Save and one after it, the playlist the zone had as it
was.

Stage B slice 3 (schedules) added `e2e/09-schedules-portal.spec.ts` (creating a schedule
through the dialog by keyboard; an event with no playlist refused, with the error summary
leading to its field; events filled in, reordered and removed with focus kept in the
list; assigning the schedule on a screen's page and pushing it; the refusals to delete a
schedule a screen has and a playlist a schedule uses; a playlist replacing the schedule
on a screen, with the dialog saying so; phone width without sideways scrolling; no CSP
violation and no web storage) and `e2e/10-schedules-player.spec.ts` (a paired player in
Australia/Melbourne: an event that covers every moment plays its playlist from a
version 4 manifest; an event on another weekday leaves the default playlist on screen; a
schedule without events is pushed below version 4; the "Schedule picks" and "Build" rows
of the diagnostics panel; no CSP violation; an event with a first and a last day, on a
screen that is offline and whose page clock is moved over both days). Other event edges are
unit-tested only (`apps/player-web/src/core/playback.test.ts`): online, the player corrects
its clock from the server, so a faked browser clock would not move it. Both files pass in the
full suite.

`e2e/11-accessibility.spec.ts` runs axe (`@axe-core/playwright`, WCAG 2.2 A and AA, plus
the best-practice rules `region`, `landmark-one-main` and `aria-dialog-name`, enabled by id)
on every page of the portal's route table and on the schedule editor with errors, the
create-schedule and push dialogs, the screen page's tabs and its Change menu, in light and
in dark. It fails on every violation, at any impact, unless `a11y-allowlist.json` lists that
rule for that scan with a reason and the day it was added; an entry older than
`MAX_AGE_DAYS` (`scripts/lib/a11y-allowlist.ts`) fails `npm test`, and one for a scan that
no longer breaks its rule fails that scan; `npm run check:test-results` fails an entry that
names a scan the full run did not make. axe's `aria-dialog-name` matches only an ARIA dialog
role, not the native `<dialog>` the portal uses, so the helper also requires every open dialog
to have an accessible name (Playwright's role query and name computation,
`dialogNameProblems` in `scripts/lib/a11y-rules.ts`, which the component scans run too), and a
scan passed `{ dialogOpen: true }` fails when it finds no open dialog to check. Results axe cannot
decide (`incomplete`, mostly contrast over a background it cannot read) do not fail; each scan prints their count and records it as an
`axe-incomplete` annotation in the report (`e2e/support/a11y.ts`, which first waits for short
entrance animations so a dialog is not measured while it fades in). An automated check
finds a share of what a screen-reader user meets; a listening pass with a real screen
reader is still a manual step. Its page scans are keyed by `PagePath`, the pages of
`apps/portal/src/routes.manifest.ts` (imported as `@tinnox/portal/routes-manifest`), so a
page added there without a scan fails `npm run typecheck` (a redirect needs none).

The same spec then walks the route table once more as the seeded Viewer, in light mode, with
one sign-in (the Viewer walk, adoption plan section 4.5 item 6). `VIEWER_WALK` says for each
`PagePath` whether the Viewer meets the page or the Forbidden page, so a new page fails
typecheck until it says, and each test checks that against the manifest's guard. A page the
Viewer opens is scanned with the same rules, and must give no instruction the Viewer cannot
follow and no control they may not use (SCR-18 to SCR-20; `judgeViewerStep` in
`scripts/lib/viewer-wording.ts`): no sentence of the visible text may open with a word of
`INSTRUCTION_WORDS` unless `VIEWER_WORDING_ALLOWED` in the spec accepts that sentence on that
page with a reason, no enabled button, link or menu item it shows may open with one of
`CONTROL_WORDS` (those words and more; see `packages/domain/src/viewer-wording.ts`), and no field may be open to typing or choosing unless
`VIEWER_PAGE_CONTROLS` in the spec names it for that page (searches, sorts and filters). It
judges what is drawn, and a closed menu's items are not: of the menus a Viewer can open, it
opens the row menu of Settings, Tags (other menus are not opened yet). The walk also opens the
screen page's tabs, the grid view of each list that has one, a refused file and an app whose
colours fail the contrast check. It arranges its own folder, media tag and screen tag, and
fails, naming the part, when a page does not show them, so what it sees does not depend on the
spec files run before it. A page the Viewer does not open must show the Forbidden page, which
is scanned. The spec is not serial: a failure leaves the tests after it to run and report.
Its tests are counted with the spec's in `test-counts.json`; in the spec run alone on
2026-11-29, with the grid views and the row menu, they took about 33 seconds as Playwright times
them.

Two more scans use the same rule set, allow-list and verdict (`scripts/lib/a11y-rules.ts`), and
both run in CI's quality job. The component project scans the wayfinding phone page (the table
below) and the screens outside the
route table (`apps/portal/src/shellScreens.a11y.test.tsx`: each export of
`apps/portal/src/shell/Screens.tsx`, the page `RequirePermission` shows to a role a route does not
open, and each state of the alert confirmation page) in light and dark, through the browser
commands of `support/component-axe.ts` that `vitest.config.ts` gives the project; their scans are
named `component: <name> (<scheme>)` in the allow-list, and that test, not the e2e gate, fails an
entry naming a component scan it does not make. Component scans are made in that file and in
`apps/portal/src/dialogs.a11y.test.tsx` (`expectAccessible` in `apps/portal/src/a11y.test-support.ts`
says so): a scan in another file adds its names to that check first. The screens table is keyed
by the exports of `Screens.tsx` and by the screens `OUTSIDE_ROUTE_TABLE` of `routes.manifest.ts`
lists, so a new screen in either without a scan fails typecheck. The second file opens every
modal of the portal in its first state, at the frame's phone width, in light and dark, and runs
the dialog-name check on it (step 40): the phone-width navigation drawer, the kit's `Dialog` and
`ConfirmDialog`, and each dialog of a feature, from the table `DIALOG_SCANS` in
`apps/portal/src/dialogScans.test-support.tsx`. That table is keyed by source file, and a test
reads the files of `apps/portal/src` itself and counts the modals each renders: a file that
renders `<Dialog>`, `<ConfirmDialog>` or `<ModalSurface>` without an entry, or more of them than
its entry scans, fails with the path to add. Each scan names the dialog it shows, as the file
writes it; a dialog a page holds is exported as a component of its own or opened by the scan's
`act`, so no dialog's scan stands in for another's. `shell/modalFocus.test.tsx` presses Tab, Shift+Tab and Escape in Chromium
on the dialog and the drawer. The stackless layout run
(`playwright.layout.config.ts`) scans each of the player's information screens, drawn by the
player's own `Screens` class (`@tinnox/player-web/screens`) in its own `index.html` and stylesheet,
with the player profile, which leaves out `region` and `landmark-one-main` for the reason written
in `PROFILES`; `e2e/support/player-screens.ts` is keyed by the player's `ScreenName`, so a new
screen without a scan fails typecheck.

**The width each accessibility suite scans** (step 42; TST-9, FE-7). The widths are written
here because an axe result holds only at the width it was taken at.

| Suite | Scans | Width |
|---|---|---|
| `e2e/11-accessibility.spec.ts` (full stack) | the routed pages and the dialogs it opens, in light and dark; the Viewer walk, in light only | 1280 x 900, the viewport of the e2e contexts (`e2e/support/contexts.ts`) |
| `apps/portal/src/pages.a11y.test.tsx` (component project, no stack) | every page of `PAGE_ROUTES`, in the real shell with its navigation drawer, in light and dark, each opened on the small organisation of `pageScans.test-support.tsx`; also as an Editor and as a Viewer on each page that role may open, seven pages at 768 px (one of each layout), and three list pages with a row selected | the frame's width, 414 x 896 as measured on 2026-11-30 (Vitest's browser default; `vitest.config.ts` sets none); 768 px and the selected-row scans set their own viewport and put the frame back after |
| `apps/portal/src/shellScreens.a11y.test.tsx`, `dialogs.a11y.test.tsx` (component project) | the screens outside the route table; every modal, in its refused, unconfirmed, held and in-use states too, and the navigation drawer | the same frame |
| `apps/wayfinding-web/src/a11y.browser.test.ts` (component project) | the main states of the wayfinding phone page with its map, where it has one, in light and dark, with text as it is and at 200 % (`component: wayfinding <state> (<scheme>, <text> %, <width> px)`; no allow-list entry may name one, as the check for a stale entry does not know them) | 390 x 844, and 1280 x 800 in light at 200 %, which the test sets |
| `playwright.layout.config.ts` (stackless) | the player's information screens | 1920 x 1080 (the player is a full screen) |

The component width is measured, not assumed: each of the portal's three component scan files has a test
that calls `expectPhoneWidth` (`apps/portal/src/a11y.test-support.ts`), which fails when the frame
is wider than `PHONE_MAX_WIDTH` (480 px), so a Vitest upgrade or a viewport setting that moves the
frame to another width fails there instead of changing what the scans mean. Not scanned at all:
the shell screens (sign-in, session check, errors, alert confirmation) at a desktop width, and the
routed pages at a width between a phone and 1280 px. Of the shell screens only the Forbidden page
is also scanned at 1280 x 900, by the Viewer walk. The page scans are keyed by `PagePath` and read
`PAGE_ROUTES`, so a page added to `routes.manifest.ts` without one fails typecheck and the test
that lists the manifest's pages; a component scan's name in `a11y-allowlist.json` is
`component: page <name> (<scheme>)`.

`integration/` gained the schedule routes in `session-csrf.test.ts` and the schedule
probes in `cross-org.test.ts`; the API's own schedule tests are
`apps/api/test/schedules.integration.test.ts`, and the database's are
`packages/db/test/stage-b-schedules.integration.test.ts`.

Stage C (roles and people, `docs/portal-v2/stage-c.md` section 9) added `e2e/14-roles.spec.ts`
(passed in the full e2e run of the round 6 review on 2026-11-20; covers ISO-05: each role signed in through Keycloak, what it sees and what
the API refuses, an invite request and its cancellation, a demotion that ends a session, "Sign out
everywhere" and the forced sign-in with a fresh one-time code, and the seeded roles restored). New integration files: `integration/roles-matrix.test.ts` (every operator route of `integration/routes.ts` as
each of the four roles, against an oracle written in the test), `integration/reauth.test.ts`
(the cut-off, `auth_time` and the forced `prompt=login` round, with a stub provider),
`integration/provision-member.test.ts` (every `provision-member` command), the shared route list
`integration/routes.ts`, `apps/api/test/roles.integration.test.ts`,
`apps/api/test/members.integration.test.ts` and
`packages/db/test/migration-0013.integration.test.ts`. `session-csrf.test.ts` reads its route list
from `integration/routes.ts`; `cross-org.test.ts` gained the people routes and the role refusal
that is the same 403 for every id; `session-revoke-all.test.ts` gained the member cut-off.

Deleting a screen (CMS-41) added `e2e/16-screen-delete.spec.ts` (a screen deleted from the
Screens list's row menu, after which its paired player is refused and shows the unregistered
screen; a screen deleted from its page's "More actions" menu, which opens the Screens list; two
screens deleted at once from the list's selection bar, one `display.delete` audit row each; the
deleted ids answer 404 and leave the lists, the statuses and the push plan; no CSP violation and
no web storage), and `e2e/14-roles.spec.ts` checks that a Viewer gets no "Delete screen" and a
403 from `DELETE /api/displays/:id`. `support/operator.ts` gains `OperatorApi.delete`. The API's
own tests are `apps/api/test/display-delete.integration.test.ts`; `cross-org.test.ts`,
`audit-failure.test.ts`, `roles-matrix.test.ts` and `pairing-and-credentials.test.ts` gained
its cases, and the database's are `packages/db/test/migration-0017.integration.test.ts`.

The Linux device player (`docs/linux-player-build-plan.md`, step 9) added
`e2e/18-device-player.spec.ts`: it builds the device player (`npm run build:device`), starts a real
supervisor process (`apps/player-supervisor`) that serves it on `DEVICE_URL`
(`http://127.0.0.1:5175`, `e2e/support/urls.ts`) over a temporary data directory, pairs, publishes
and plays, and checks that the browser keeps no database, cache or service worker and that the
media and the state are the supervisor's files. Then it stops the supervisor, the browser context
and the API, starts the supervisor and a fresh context again with the API still down, and checks
that the screen is still paired and playing; the API is started again at the end.
`support/device.ts` builds and starts both; the e2e API takes the device origin as
`PLAYER_DEVICE_ORIGIN` (`e2eApiEnvironment`). The supervisor's log goes to `tests/.run/supervisor.log`.
That setting is in `fixedApiSettings` (`support/stack.ts`), so every spec now runs the API with it
set, not only this one. The API with it unset, as on `main`, is covered by the integration tests:
`integration/session-csrf.test.ts` and the unconfigured app of
`apps/api/test/player-device-origin.integration.test.ts`.

PDF documents (CMS-17, step 7; `docs/portal-v2/stage-c-documents.md` section 5.7) added
`e2e/22-documents-journey.spec.ts`: a three-page PDF uploaded in the media library is converted by
the real worker container, its pages and thumbnails are checked and the details page draws the
strip; a playlist with one page skipped and one on its own time is published to a browser player,
which shows the other pages in turn, each for its time; the playback report names the document in
the summary and each page in the detail file. The whole e2e run has documents on:
`fixedApiSettings` gives the API `MEDIA_DOCUMENTS_ENABLED=true`, and `requireInfrastructure`
refuses a worker container started without it. Locally, put `MEDIA_DOCUMENTS_ENABLED=true` in the
root `.env` and run `npm run infra:up`: `npm run dev` and `npm run start:built` run `infra:up` too,
and they start the worker again from the `.env`, so a switch given only on the command line
(`MEDIA_DOCUMENTS_ENABLED=true npm run infra:up`) lasts until the next of them. Compose's default
stays off. The End-to-end workflow sets it for every job. A worker whose confinement self-test
fails refuses every job, documents on or off, so global set-up also requires the worker's
`selftest_passed` log line and names the self-test's failure otherwise. On Docker Desktop it always
fails with the compose file's worker, whose job folder is shared from the host.

Web pages on screens (CMS-18, step 8; `docs/portal-v2/stage-c-web-pages.md` section 9.8) added
`e2e/23-web-pages-portal.spec.ts` (an Editor adds a web page with a fallback image on Media > Web
pages, puts it in a playlist and pushes it from the portal; the second organisation's switched-off
page; the switch-off checklist tried for real with the staff tool) and
`e2e/24-web-pages-player.spec.ts` (the Chrome-tab player's sandboxed frame, the fallback image,
a page that refuses framing, an item with no fallback skipped, a zone of a layout, the emergency
message over a frame, the hostile fixture, and the playback report). The whole run has web pages
on: `fixedApiSettings` gives the API `WEB_PAGES_ENABLED=true` and
`WEB_PAGES_TEST_SUFFIX=tinnox-e2e.test`, and global set-up switches the first organisation on with
the staff tool itself (`scripts/org-feature.ts`, so its `org.feature_set` row exists in every run);
the second organisation stays off. The fixtures of `fixtures/web-pages` are served over https by
their own server (`serve.mjs --tls-cert --tls-key`) on `127.0.0.1:5176`, started by global set-up
and stopped by global teardown, with a key and certificate `openssl` makes for each run under
`tests/.run/web-fixtures`, which teardown removes (no key is committed). A web page of the run is
`https://pages.tinnox-e2e.test/<page>`: the address rules refuse http, IP addresses, `localhost`
and other ports, and `.test` is reserved, so nothing resolves the name but the player's browser,
which `launchWebBrowser` (`e2e/support/web-fixtures.ts`) starts with Chromium's
`--host-resolver-rules` (that name to the fixture port) and `--ignore-certificate-errors-spki-list`
(this run's key only). The portal contexts use the suite's own browser. The fixture server's log,
one JSON line per request, is `tests/.run/web-fixtures.log`; the specs read what the framed page
asked and reported there. `openssl` must be on the path (it is on the runners and on macOS). The hostile fixture always probes `127.0.0.1:7421`, the device supervisor's port; `24-web-pages-player.spec.ts` stops with a message when something listens there (a supervisor left running on a development machine), because it would turn a probe `allowed`.

Licences, phase 1 (`docs/licence-phase-1-build-spec.md` sections 5 to 7) added
`e2e/25-licence-journey.spec.ts`: the staff tool (`scripts/provision-member.ts`, run against the
run's database as `setWebPagesWithStaffTool` runs `scripts/org-feature.ts`) lists the second
organisation's seeded licence, which the test then voids itself (`e2e/support/licence.ts`: the tool
voids only a licence that has not started, and the seed's has), and its Owner reads the try-out banner and finds no "Add screen",
upload or push; staff grant 2 screens, and after a reload the banner is gone, two players pair in
the wizard and a third is refused at the limit; staff end the licence now, and the locked banner
names the last day in Sydney while the Licence page lists each licence with its status. Its
`beforeAll` first disconnects the player `20-emergency-journey.spec.ts` leaves paired in the
second organisation (that spec only closes its browser), so the counts start at 0;
`21-playback-report-journey.spec.ts` also adds a screen there, with no player, which counts
nothing. Its `afterAll` grants the seed's licence again (100 screens until the seed's last day,
under a request reference of the run) and deletes the screens it added, whatever failed.

The licence e-mail phase added `e2e/30-licence-hold.spec.ts`: ENT-01 of `docs/acceptance-tests.md` on
the simulator, one test per step. The API runs with a simulated clock (`startApi({ offsetMs })` with
the preload `e2e/support/simulated-clock.mjs`, which moves only an argument-less `new Date()`), so a
yearly licence ends, the `ended` e-mail goes, 30 days pass, the holding screen comes at 05:00
Sydney, which the player lives through, and a renewal brings the video back with no download. The player is watched
on every frame it paints (`watchDrawn` in `e2e/support/player.ts`). The spec's header lists what is
arranged as the migrator and what only the hardware half can show. It writes `licence-hold-*.png`
and `licence-hold-times.json` (the seconds from the hold's start to the holding screen, and from the
grant to the own content) to the evidence directory. It runs last in its part, and its `afterAll`
starts the API with the real clock again and puts the second organisation back.

Layouts in schedules (CMS-203) added `e2e/31-schedule-layouts-player.spec.ts`: an event of a
schedule that shows a layout, in the browser player. A push writes manifest version 9, the player
splits its screen into the layout's zones for the event and gives the whole screen back after it,
also at the start and the end of an event on a screen that is offline, and a schedule without a
layout is version 4 again. Every item is a built-in app, so nothing is uploaded, and schedules and
layouts are made through the API. The suite's API runs with `MANIFEST_V8_ENABLED` and
`MANIFEST_V9_ENABLED` on. In a whole run it comes after `30-licence-hold.spec.ts`, on the real clock
that spec's `afterAll` puts back; in CI it is in another part (`tests/e2e-parts.json`).

What the player draws (adoption plan step 44; FCU-01 and FCU-02 of the frontend round 2
review) is checked as properties by `e2e/17-rendering-properties.spec.ts`, which needs no
service and is run by the stackless layout config as well as the full suite. Every method of
the player's own `Screens`, in its own `index.html` and stylesheet, is called with generated
texts (any length and script, long unbroken words) at generated windows from 192 x 96 to 3840 px
a side; its text must stay inside the window, wrap instead of being cut, never start above the
window, never overlap, and the pairing code must be whole without scrolling. Each built-in app,
with generated settings its schema accepts, is drawn by the real `renderApp` in zones laid out
as the stage lays them out (any canvas, content rectangle and rotation the display schema
allows); its text must be drawn whole or reported as overflowing, and on a canvas of 16:9 or
wider from 1280 x 384 up no line may be cut sideways and, for a Text message of up to five line
feeds, it must be drawn whole. The generators are in
`e2e/support/rendering.test-support.ts`, each with a self-check in the spec that it reaches the
boundary its property is about, and the measurements in `e2e/support/rendering-probes.ts`
compare rendered boxes, never a width a font decides. Zones under 24 px a side, and on the wide
canvas messages of six line feeds or more (more lines than the last-resort size holds), are
excluded by name and date in the spec. `e2e/support/stackless-player.ts` serves
the player's page by request interception for this spec and for the stackless scans of
`09-review-round-2.spec.ts`, whose FCU-01 case now draws the player's own screens instead of a
copy of their markup.

Component tests (`npm run test:component`, `apps/portal/src/**/*.test.tsx` in headless
Chromium): every file first waits until the browser provider reaches its frame
(`apps/portal/src/componentTests.setup.ts`, registered as `setupFiles` of the `component`
project in `vitest.config.ts`, which runs `settleTestFrame` from
`apps/portal/src/testFrame.test-support.ts`). The Vitest Playwright provider looks the test
frame up by name and can lag behind the switch to the next file's frame, so on a busy machine a
file's first click or key failed with "Frame was detached".

`npm run test:integration` also runs `packages/*/test/*.integration.test.ts` and
`apps/api/test/*.integration.test.ts`. It rebuilds the database `tinnox_test` first.

### The audit-debt guard

The integration database carries a test-only guard (`packages/db/src/audit-debt-guard.ts`;
poteto adoption plan section 2.1 C, decision D3). No migration creates it and it refuses any
database whose name does not end in `_test`. A transaction of the runtime role `tinnox_app` that
changes a table whose changes must be audited, and commits no `audit_event` row, fails at
`COMMIT` with SQLSTATE `23U01` and a message that names the tables. So every route, and every run
of the media pipeline or the alert check, that an integration test touches is checked for its
audit row, whatever the test asserts. The global setup installs the guard after the migrations;
`scripts/vitest-integration-file-setup.ts` puts it back before each file (a migration test
rebuilds the schema, and the catalogue test removes the guard so that it reads only what the
migrations made) and fails a test with the guard's message when a commit was refused while it
ran, also when the route answered 500 or product code caught the error.

- **Exempt, by D3**: the tables `heartbeat_log`, `display_delivery` and `login_state`; the columns
  `session.last_seen_at` and `pairing_session.failed_attempts`; writes made inside the three
  purge functions. The lists, with their reasons, are at the top of the guard's file.
- **Exempt by shape, by D3** (kept as built at step 20, exempted on CMS-36):
  a `DELETE` on `display_alert`, which is the alert check closing an offline episode without an
  e-mail (`alert_closed_silently`); and an `UPDATE` of `pairing_session` that changes only its
  `status`, from pending or claimed to expired, on a row whose time has passed, which is
  `sec.pairing_create` or `sec.pairing_poll` marking it expired (`pairing_expired_by_time`).
  Every other write on those two tables is judged. The list, `EXEMPT_SHAPES`, is in the
  guard's file with its reasons.
- **Not judged**: `tinnox_migrator` and the superuser, which is how test helpers arrange data,
  and how the development seed writes its organisations (its `development_seed` reason has no backstop here; its licences go through `licence-grant` and are audited).
  A test that must write as `tinnox_app` itself (to try row-level security, a grant, a `sec.*`
  function, or to arrange what only that role can) uses a connection named by
  `unjudgedSql(why)`, and says what its SQL is: `appPool(why)` in `packages/db/test/support.ts`,
  `appClient(why)` in `integration/support.ts`, and `t.testSql(why)` of the API harness. A
  route's, job's or helper's own call never moves there to get past the guard. `t.pool` is the
  application's own pool and is judged; reading on it is fine.
- **One path is unaudited by decision**: the sign-out fallback (`sessionRevokeUnaudited`, the
  CX-01 residual). Its test says so with `whileUnauditedAllowed(...)`, which lets one table
  through for the length of one call.

The browser suite's database (`tinnox_e2e_test`) does not get the guard.

### Audit actions, one failure case each, and the row scan

`integration/audit-failure.test.ts` (poteto adoption plan step 17, decision D3) has one case per
audit action: its table is typed by `AuditAction`, so a new action without a case does not
compile. A case names the route that writes the action (or the job, provisioning command or
migration), the request that writes it and a read of what it changes. The harness makes every
insert of that action fail in the database (`whileAuditFails` of `@tinnox/db/testing`, a trigger
on `audit_event` that also counts the inserts it refused), requires that the attempt reached the
audit write, that nothing of the change was kept, and that the same attempt goes through once
the fault is gone. A refusal (nothing changes, and it is answered the same) and the sign-out
(the session ends anyway, the CX-01 residual) say so in their case. `pairing.cancel`, which only
migration 0012 writes, is failed in `packages/db/test/migration-0012.integration.test.ts`.
`integration/provision-member.test.ts` does the same for every command of `PROVISION_COMMANDS`
(`scripts/lib/provision.ts`) and each audit action a command declares (SCR-09).

After each integration test file, `scripts/vitest-integration-file-setup.ts` reads every audit
row the file wrote, as the database administrator, and fails the file when a row holds a URL, a
query string, a token-shaped string or an e-mail address (`scripts/lib/audit-row-scan.ts`,
AG-3.4). A short secret or a typed name has no shape the scan can see; the tests of the routes
that take them check those by value.

### Every answer against its response contract

`startTestApp` (`apps/api/test/support.ts`) checks every answer the application sends against
`ROUTE_RESPONSE_SCHEMAS` (`packages/contracts/src/responses.ts`; poteto adoption plan step 23a,
UTX-01): the schema the portal or the player parses that route's answer with, the error envelope
for every error answer, and the statuses at which the route sends no JSON (204, 304, a redirect,
stored bytes). A test that received an answer its client would refuse fails with the route and
the schema's issues, whatever it asserted itself (`apps/api/test/response-contract.ts`). The
harness refuses to start when a registered route has no row, and so does a unit test in
`apps/api/src/route-audit.test.ts`. The check is test code only: production never parses its own
answers.

Before either suite: `npm run setup`, `npm run infra:up` (for E2E with
`MEDIA_DOCUMENTS_ENABLED=true` in the root `.env`), and for E2E also
`npm run db:migrate` and `npm run db:seed -- --second-org`. For E2E the API (4000), the
portal (5173) and the player (5174) must **not** be running: Playwright starts them.

## A run is green only when every test ran

A skipped, todo or focused test is a red run (U-15): the lint refuses the declared forms, and
two checks catch what happens at run time. `vitest.config.ts` (and `apps/api/vitest.config.ts`,
the API's own `npm run test:integration -w @tinnox/api`) adds
`scripts/vitest-results-reporter.ts` to the reporters, which fails a unit, component or
integration run that reports a test skipped, todo or never started (`ctx.skip()` included; a
run that selects some tests of its files, by `-t`, a `file:line`, an editor's test ids, a tag
filter or the watch mode's `t`, is not checked). When every file of a project ran, the reporter also
fails it below its floor under `"vitest"` in `test-counts.json` (a describe or a loop that
lost its tests); raise the floor as the project grows. After the browser suite, `npm run check:test-results`
reads `tests/.run/e2e-results.json` and fails on a test skipped at run time
(`testInfo.skip()`), one that did not run behind a failure in a serial file, a flaky one, a
failure, an error outside any test (such as a global teardown that could not sign a session
out), and a spec file whose number of tests is not the one in `test-counts.json`: change that
count in the same change that adds or deletes a test. `skip-allowlist.json` may excuse a test
that did not run or was flaky until its review date, with an owner and a reason; a skip has no
entry. Each job of `.github/workflows/e2e.yml` runs the check whether the suite passed or failed,
keeps the result file, and writes the counts and the suite's duration to its job summary. Run the check on a full run: a run of some spec files fails the counts. `npm run test:e2e`
first removes the last run's result file, so a run that never wrote one is "no report", not the
previous verdict. The quality job runs the stackless checks (`playwright.layout.config.ts`) and
then `npm run check:test-results -- --counts layout`, which reads `tests/.run/layout-results.json`
against the `"layout"` counts.

### Flaky tests and the quarantine

In CI, the unit, process and component projects try a failed test twice more (`CI_RETRIES` in
`scripts/lib/vitest-projects.ts`, read by `vitest.config.ts` when `CI` is set). That tells a
flaky test from a failing one in the run itself, so nobody has to run the job again to find out.
A test that fails every try is a failure. A test that passes only on a retry is flaky, and the
results reporter fails the run unless `skip-allowlist.json` quarantines it: an entry whose
`test` is the finding's name, `"[unit] <file> > <describe titles> > <title>"`, with
`"result": "flaky"`, an owner, a reason (what fails, how often, what would fix it) and a
`reviewBy` date at most 90 days ahead. The finding prints that entry, ready to fill in.
The reporter also prints why its failed tries failed, quarantined or not, which Vitest itself
does not. Quarantine a test instead of running the job again: a re-run hides the flake and records
nothing. A quarantined test still runs. Only a failure followed by a pass is excused, so a test
that breaks for good is red again. The reporter prints each quarantined test that was flaky and,
in CI, lists it in the job summary. Every Vitest entry is checked in every run: from the day
after its `reviewBy`, every run fails until the entry is renewed or removed. When its project ran
in full, an entry that names no test fails too.

Integration runs each test once, because its files share one database and a second try would
start from what the first left behind. So an integration test cannot be quarantined: fix it. The
browser suite and the layout checks also run each test once (`retries: 0`, D14 counts first-try
passes), so their `"flaky"` entries apply only to a run with retries. `npm run mutations` passes
`--retry=0`, so a mutation is proved on one try. A property test (`*.property.test.ts`) draws a
new seed on every try (D11). If one passes only on a retry, its first try may have found a real
failing case: replay the seed printed above the finding before you call it flaky.
`CI=true npm test` reproduces CI's retries locally.

## What CI runs

`.github/workflows/ci.yml` runs on every pull request and every push to `main` that changes a file other than `STATUS.md`. It can also be started by hand. The quality job runs in three parts on separate runners, and its required check ("Lint, types, unit tests, build, audit") is a summary job that needs them, runs `if: always()` and fails unless every part passed: lint, `npm run format:check`, `check:docs`, `check:controls`, `check:shortcuts`, `check:migrations`, typecheck, the build and the audit in one part; the unit tests in another; the component tests, the stackless browser checks and their results gate in the third. `npm run check:docs` holds that shape (`scripts/lib/ci-workflow-check.ts`). The integration tests run in two parts on separate runners (since 20 December 2026). Each part starts its own PostgreSQL, Keycloak and worker, runs `npm run verify:oidc` against its Keycloak, then `npm run test:integration -- --shard="$VITEST_SHARD"`: `--shard` splits the files by run time (`scripts/lib/integration-parts.ts`): part 1 runs the five slowest files it lists, about half the suite's time between them, and part 2 every other file, so a new file needs no entry; `VITEST_SHARD` makes the part write a blob report (`vitest.config.ts`). When the merged report's "Per blob" times drift far apart, move the slowest files of part 2 into the list. The required check ("Integration and security-boundary tests (PostgreSQL, API, media worker)") is a summary job that merges the two reports with `npx vitest --merge-reports`: the results reporter counts the integration floor of `tests/test-counts.json` over both parts as over one whole run, and fails when a part's report is missing. Like the quality job's summary, it needs the parts, runs `if: always()` and fails unless every part passed; `scripts/lib/ci-workflow-check.ts` holds that shape too. To run a part locally: `VITEST_SHARD=1/2 npm run test:integration -- --shard=1/2`. The required secret scan is its own job. `.github/workflows/secret-scan.yml` also runs it on every branch push. Semantic SAST (since 20 December 2026) is CodeQL. Every pull request and push to `main` runs three queries that trace HTTP request data across modules into SQL text, a file path or a request's destination (`.github/codeql/targeted.yml`), since 22 December 2026 in the Semantic SAST job of `ci.yml` (SAST plan step 7), which Deploy's guard requires green on `main`; a weekly run on `main` (`.github/workflows/sast.yml`) runs the whole security-extended suite for discovery (`.github/codeql/discovery.yml`), for triage, and blocks nothing. Its findings are code scanning alerts in the Security tab, and each run keeps its SARIF file. Since 21 December 2026 the targeted run is then held against the expiring baseline, `docs/security/sast-baseline.json` (`npm run check:sast`). That check fails on a result without an entry, an entry past its `reviewBy` or matching no result, a CodeQL error or warning, a rule that did not run, or a missing SARIF file. A dismissal in the Security tab does not count. Since 21 December 2026 the targeted run also runs TINNOX's own queries (`.github/codeql/queries`, SAST plan Phase 1), for flows the stock queries do not see, and their tests (`codeql test run` on each query's planted flows), so a query that stops seeing its flow fails the run instead of reading as no finding. `tinnox/player-request-destination` reports a player supervisor request whose destination comes from a network answer, or from a request to the fetcher that did not pass its check (`targetOf`). `tinnox/media-tool-argument` reports an argument list of `ffprobe`, `ffmpeg`, `pdfinfo` or `pdftoppm` that holds an upload's name or fields, request data, or what a parser read from the customer's file: an argument array avoids the shell, not argument injection. `tinnox/sql-text` reports request data in the statement given to a handle's `query`: through a helper in another module, a `SqlFragment` forged with `as never`, or a query taken off its handle, which `tinnox/sql-fragments` does not see; the stock `js/sql-injection` query does not follow a handle's `query` to `pg`. `tinnox/storage-path` reports an object key or a file path that holds an upload's name, request data or a name from the updater's network answers, instead of a key the server generated or a name checked against its whole pattern; the stock `js/path-injection` query reported none of the trial's three plants. Dependabot (`.github/dependabot.yml`, since 20 December 2026) opens a weekly pull request per group for npm, the pinned actions, the Dockerfiles' base images and the compose files' images, offering no version published less than a week before and no new major version of PostgreSQL, the images' Node or the Node types, which stay a decision; CI checks those pull requests like any other. The shipped-image job (`scripts/image-check.sh`, CMS-39), on an arm64 runner, builds the API, release and worker images with Deploy's own command (`infra/deploy/build-image.sh`), migrates with the release image, requires the API image to refuse development settings in production mode, starts it with the container options of the api service of `infra/deploy/compose.yml` (read from that file: read-only, non-root, no capabilities, its limits) and the worker through that file, and runs `apps/api/scripts/live-check.mjs` through them: the real Keycloak sign-in, pairing, uploads inspected by the worker, publishing, the manifest, signed media URLs, heartbeats, revocation and the audit trail. It catches what the other jobs cannot, because they run the source through vitest and tsx on the Node of `.nvmrc`: an import Node's own loader does not resolve, a production dependency missing from the image, a file the Dockerfile does not copy, a difference of Node 24. It runs the API with development settings (plain http, no TLS to the database) on the runner's network, not the server's bridge. It is not a required check yet; Deploy's guard requires it green on `main`. The full browser suite has its own workflow, below. The steps added on 2026-11-23 (the stackless browser checks and their gate, `verify:oidc`) had not run in GitHub Actions on 2026-11-23.

`npm run check:shortcuts` fails when a `// shortcut:` comment (at the start of a line, after code, or in a JSX or HTML comment) in any tracked file outside `docs/` whose comment syntax the check knows (code, SQL, scripts, styles, workflows, pages, Dockerfiles, the Caddyfile, root configs, TypeScript configs; TypeScript, JavaScript and CSS are read as their parsers read them, so a marker inside a string is none and one after a regular expression or a `url()` is seen) has no entry in `docs/shortcuts.json` (what the limit is, why it is acceptable, who accepted it, what would remove it), and when an entry has lost its comment. The check treats a merged migration like any other file: its marker is registered, and cannot go stale, because a merged migration is never edited.

`npm run check:controls` fails when a control proven by a CI step (`"ci-step"` in `docs/security/controls.json`) names a command no step of `ci.yml` runs on every pull request: the step is gone or renamed, or it, or its job, has an `if:` or `continue-on-error`. The tie is the command, so a step's name can change freely; a name that carries a control id (`[B1.1]`) must run that control's command.

`.github/workflows/worker-scan.yml` runs on a change to the media worker and every week, and is required by nothing: `scripts/image-scan.sh` (grype) looks for known flaws in the worker's image, and CodeQL reads `apps/media-worker/confine/confine.c`. The scan is also red when ffmpeg has released a later version of the line the image's `ffprobe` is built from. It first requires that it still finds the known flaws of two old versions of poppler, and still calls an old ffmpeg old.

`scripts/lib/playwright-configs.test.ts` fails when a Playwright config is run by no step that runs on every pull request: a step or job under an `if:`, a workflow dispatched by hand or only scheduled, and a `--list` run do not count (CHK-8).

### Review dates

Manual and e2e-only controls and residuals without a guard have a `reviewBy` date, at most 90 days ahead (D26). `npm run check:controls` fails the day after a date passes (the UTC day, as CI counts), whenever the check runs, regardless of the change. From 30 days before, it prints each date that falls due with its entries, without failing, and in CI writes them as a warning annotation and a section of the quality job's summary. The reviews are staggered. For each date in the warning, the owner reviews each entry (decides again whether a residual stays, verifies a manual control again, finds a passing browser run for an e2e-only one) and sets a new date at most 90 days ahead, or gives the residual a guard test, which needs no date. A residual that adoption plan section 7 still lists as undecided (its `acceptedBy` says "open: plan section 7 item N") keeps its `reviewBy` beside its guard, so that it comes back to its owner: when that date passes, decide again and set a new one; do not delete it, which would hide the open marking. The check does not yet require this, so keep it by hand. The register's `about` text names the first review date, and the check keeps it true.

## End-to-end in CI

`.github/workflows/e2e.yml` runs the suite in parts. Each part runs on a runner of its own, starts the whole stack as a developer machine does (`npm run setup`, `npm run infra:up`, `db:migrate`, `db:seed -- --second-org`), and runs the spec files that `tests/e2e-parts.json` lists for it (`E2E_PART=<n> npm run test:e2e`). The End-to-end job then merges the parts' result files (`npm run e2e:merge-parts`) and runs the results gate over the whole suite; its last step fails unless every part passed. Every pull request runs the parts and the End-to-end job once, with no path filter; the End-to-end job's one condition is `always()`, so it reports whatever the parts did. Nightly on `main` (17:17 UTC) the e2e-nightly-part and e2e-nightly jobs also run three copies of the same jobs on separate runners, so one night gives three samples of flakiness. Actions > End-to-end > Run workflow runs it by hand on any branch. Run times and results are on [the workflow's runs](https://github.com/tinnox-au/tinnox-cms/actions/workflows/e2e.yml); no document states them by hand (DEC-38). `npm run check:docs` fails a change to the workflow that breaks the conditions below (`scripts/lib/e2e-workflow-check.ts`, D14), and a spec file that is in no part or in two (`scripts/lib/e2e-parts.ts`).

To reproduce a failed part on this machine, run that part alone, `E2E_PART=<n> npm run test:e2e` with the part's number: its files start from a fresh seed, as in CI. The results gate reads a whole run, so run `npm run check:test-results` after a whole local run, not after one part.

**Not a required check yet.** A red End-to-end run shows on the pull request but does not block a merge. Step 37 of `docs/coding_guide/poteto_pyramid/adoption-plan.md` (D14) adds it, not strict, to the ruleset on `main` once all of these hold: the 20 latest scheduled runs on `main` all succeeded at their first attempt, each with all its jobs (the parts, the End-to-end job and the three nightly copies of both; any failure or cancellation restarts the count, and so does a run re-run to green); the slowest job among them took at most 30 minutes; and the End-to-end job still has its one fixed name, no path filter, and no condition but `if: always()` behind its parts (D14, as amended on 19 December 2026). The ruleset is a repository setting that exists since 25 November 2026 and that only Michael changes; no change in this repository makes the check required.

Readiness: the first command must list 20 runs, every one with `"conclusion": "success"` and `"attempt": 1`. GitHub reports a run's conclusion from its latest attempt, so a run that failed and was re-run to green shows `success` with an attempt above 1: it failed once and restarts the count. `createdAt` and `headSha` show how recent the runs are and which commits they tested. The loop prints each job's start and end, for the 30-minute condition.

```sh
gh run list --workflow e2e.yml --event schedule --branch main --limit 20 --json conclusion,attempt,createdAt,headSha
for id in $(gh run list --workflow e2e.yml --event schedule --branch main --limit 20 --json databaseId --jq '.[].databaseId'); do
  gh run view "$id" --json jobs --jq '.jobs[] | [.name, .conclusion, .startedAt, .completedAt] | @tsv'
done
```

Demotion: once required, two failures on `main` within 14 days that each pass when re-run on the same commit take the End-to-end check off the required list the same day (Michael edits the ruleset), and the count of 20 starts again once the cause is fixed. The workflow keeps each part's result file and each End-to-end job's merged one for 14 days, so both failures can be read. A run that was re-run has an attempt above 1; this lists those of the last 14 days on `main`:

```sh
gh run list --workflow e2e.yml --branch main --limit 200 \
  --created ">=$(date -u -d '14 days ago' +%F 2>/dev/null || date -u -v-14d +%F)" \
  --json databaseId,attempt,conclusion,createdAt,headSha,event --jq '.[] | select(.attempt > 1)'
```

## Adding a test

A new test in a Vitest project (unit, component or integration) needs no registration: the project's file globs find it, and `tests/test-counts.json` holds only a floor under `"vitest"` that a full run must reach, which the reporter checks. After adding tests, run the project in full (`npm test`, `npm run test:component` or `npm run test:integration`) and read its `Tests N passed` line; raise that project's floor to N in the same change (a test under `apps/api/test` also counts toward `"api-integration"`: run `npm run test:integration -w @tinnox/api` and raise that floor too), because a floor left below the count lets the same number of tests vanish unnoticed. `npx vitest list` is not the number: it does not expand `it.each`. A browser test needs its spec file's count under `"e2e"` (or `"layout"` for `tests/playwright.layout.config.ts`) in the same change, as the gate says. A new spec file also goes into one part of `tests/e2e-parts.json`, the part whose jobs end soonest; `npm run check:docs` fails a spec file in no part. `npx playwright test --list -c tests/playwright.config.ts tests/e2e/<file>.spec.ts` prints `Total: N tests in 1 file` without a stack; give `-c tests/playwright.layout.config.ts` and no file for the layout suite.

**A test that proves a control carries the control's id.** The id of `docs/security/controls.json` goes in square brackets at the start of the title of a test or `describe`, as in `[B2.2] requires the CSRF token of this session on every state-changing request`, and one test may carry several (`[B1.1][B2.1][S23.1]`). Keep the tag when you reword a title; the control matrix quotes titles without it. A part of a row that only the browser suite proves (`e2e-only` in the register) is tagged on its browser test the same way. The tag is the whole record in the test; which controls exist and how each is proven is in the register.

**And a change that makes it fail.** `npm run check:controls` fails when a title carries an id the register does not have, when a control marked `test` is carried by no test that a Vitest project runs, and when a title that carries an id in a Vitest file has no entry in `docs/security/mutations.json`: a change to the product code under which that test fails (adoption plan section 4.8). Record one when you tag a test: name the safeguard the test is for, take it out (an edit of a source file, SQL for the test database, or a line of a database function as the migrations leave it), and run `npm run mutations -- --record <id>` with the integration environment loaded, as for `npm run test:integration`. It runs the test files whole without the change (each named test must pass), applies the change, runs them again, puts the code back, and writes the day, with a digest of what the run depended on, only when every named test passed without the change and failed with it. The digest covers the change, the titles, the code of each named test or describe (its tokens: a comment or a reformat changes nothing) and the day, so editing any of them, a tagged test's body included, makes check:controls ask for the run again: after a legitimate edit of a tagged test, run every mutation that names it with `--record`. The change goes in the code that holds the safeguard, never in a test or test-support file. A test that still passes, or already failed, is a finding: make it pass without the change and fail with it, or change the claim in the register and the matrix.

What the record does not prove: the digest is a public fingerprint, so an entry written and fingerprinted by hand passes the check, and `failedOn` is the claim of whoever commits it, read in review. Between nightly runs a recorded run does not age: the product code around the find text can change without a new run while the find text still occurs once. Each night `.github/workflows/mutations.yml` runs a seventh of the record on main (`npm run mutations -- --share=k/7`), so every entry runs again within a week; it writes nothing back, so a red night is fixed in a pull request with a new `--record` run. The runner refuses to start when a file a chosen mutation changes has uncommitted changes, or an earlier run left its lock (in the git directory, `git rev-parse --git-path tinnox-mutations.lock`), a migration or a seeder; Ctrl-C, SIGTERM and SIGHUP put the tree back and stop. `kill -9` leaves the mutated file or the migration and the lock: the next run and `npm run check:controls` name what to put back and delete.

## What is substituted, and where

- `integration/`: operator sessions are created through the same `sec.session_create`
  function the sign-in callback uses, instead of driving Keycloak (the E2E suite does the
  real sign-in). Every file except `media-worker.test.ts` writes worker verdicts into the
  outbox itself; `media-worker.test.ts` runs the real worker container.
- `e2e/`: nothing. Faults are injected with Playwright request interception on the
  player's media downloads (corrupt bytes, a transfer cut after half the file) and with
  the browser context's offline switch.

## E2E run state

`tests/.run/` (gitignored, owner-only) holds the API pid and log, the JSON result file,
the E2E API's media directory (`media/`), the last TOTP time step used and, during a run,
the saved browser state of each test user. Global teardown signs those sessions out (API
and Keycloak) and deletes the state files. Screenshots of key states and
`e2e-measurements.json` (measured outage length and recovery times) go to
`tests/.run/evidence/`, or to the directory named by `E2E_EVIDENCE_DIR` (the validation
record's evidence was produced with `E2E_EVIDENCE_DIR=docs/evidence`). Traces and videos
are off because they would record the sign-in form.

The run uses its own database, `tinnox_e2e_test`, rebuilt from the migrations and the seed
(which also gives each organisation a licence, with an `org.licence_grant` audit row)
at the start (created once as the PostgreSQL superuser), so the development database gets
no test rows. It still restarts the shared PostgreSQL container once (E2E 13).
The seed's licences start at the database's `now()`, but the API judges them by its host's
clock: when the database's clock runs ahead (a Docker VM after the machine sleeps), writes made
right after seeding answer `409 licence_required` as a try-out until the host's clock passes the
licence's start. Wait a moment, or check the Docker VM's clock against the host's.

The E2E API's environment is an allow-list (`e2eApiEnvironment` in `e2e/support/stack.ts`):
its addresses, database, media directory and the local Mailpit are set there, the secrets and
the Keycloak client come from the root `.env`, and every other name the API reads is passed
empty, so nothing exported in the shell reaches it. Before anything else, global set-up refuses
to run unless every host and URL of the run (those settings, the database set-up's connection,
the previews, Mailpit, where the web page fixtures listen, and the API origin, which `playwright.config.ts` also gives the player
build as `VITE_API_BASE_URL`) is `localhost` (after it resolves to loopback), 127.0.0.1 or `::1`, including any `host` or
`hostaddr` parameter of a database URL (EAX-09; the rules are in
`scripts/lib/loopback-targets.ts`). The previews are started by
Playwright just before global set-up; they listen on 127.0.0.1 only.

Keycloak accepts each one-time code once, so a run that starts within the same 30 seconds
as the previous sign-in of that user waits for the next code.
