# Wayfinding: indoor and outdoor maps on TINNOX CMS (milestone plan)

Date: 2026-12-10, revised three times on 2026-12-15. Status: **PROPOSED**, except W12 (Michael, 14 December 2026: "start phase 0") W5 (Michael, 15 December 2026: wayfinding screens are touch screens) W14 (the same day: "ok keep touch first") and W16 (the same day: wayfinding is switched on per customer). Phase 1 was started on 15 December 2026 (Michael: "okay, start phase 1"; section 9). Phase 0 steps 0.1 to 0.3 are done on branch `claude/wayfinding-stage-1a` (section 14.3), and phase 1 steps 1.1 to 1.6 on branch `claude/wayfinding-phase-1`, cut from it (section 14.7); both are local, not yet pull requests. Left: the walk on a phone (step 0.4) and the measurements on a phone and the Pi 5 (step 1.7). No board card exists yet (section 12 proposes them; the board changes only on Michael's word). Every claim about this repository was read at `origin/main` `bc580ec` on 10 December and again at `45bde6a` on 15 December 2026; the prototype was read in its own worktree; no figure is measured. Written by Opus 5.5 from the repository, the two earlier wayfinding sessions (27 and 28 November 2026), TINNOX's bid requirements report and web research done on 10 December 2026. Revised by Fable 5.2 on 15 December after a second study of signage products that have wayfinding (section 3.8) and a second read of the code, and again the same day when Michael decided that wayfinding screens are touch screens (section 14.4). The reviews are recorded in section 14; sources are in section 13.

Sources in the repository: `docs/decisions-2026-11.md` (DEC-13, DEC-17, DEC-23, DEC-33, DEC-35, DEC-36, DEC-40); `docs/security/threat-model.md`; `docs/security/control-matrix.md`; `docs/tinnox-mvp-spec.md` section 9 (interactive kiosks and touch out of release 1); `docs/yodeck-gap-analysis-2026-11-28.md` (the wayfinding row); `docs/deployment-plan-2026-11-24.md` section 8.1 (hostnames); `docs/sso-design.md`; `docs/implementation-backlog.md` (H1, Epic J). Outside it: TINNOX's bid requirements report and matrix (rows TR-50 to TR-62 and TR-126), and Part E1 of the Monash wayfinding tender, both in Michael's bid folder.

**What it delivers.** A customer's site map (outdoor roads and paths, buildings, floors, rooms and services) is held in the CMS like any other content of the organisation. Visitors get directions in three places: on a touch kiosk (the map with "You are here", a search, the route drawn on the kiosk's own map, and a QR code that carries the same route to the phone), on their phone after scanning that code (a web page, nothing to install), and later inside the customer's own website and apps. A screen with no touch panel shows the same map with a directory and the code. A route can avoid steps. The kiosk and the phone each work out the route themselves, so where a visitor is, or is going, never reaches TINNOX.

**The model in six sentences.**

1. A map is data of one organisation: a draft is imported (later also edited), checked by one checker that runs in the browser and again in the API, and published as an immutable version.
2. The map format grows the stage 1A GeoJSON into levels, a path network for walking and for vehicles, vertical connectors and stable references, in IMDF's vocabulary so that IMDF files can be imported and exported.
3. A public link is a random token in the address's fragment; the phone page posts it to the API, which finds the organisation through a narrow `sec.*` lookup by the token's hash and answers with the public part of the published version.
4. The phone page (the stage 1A app on its own origin, `map.tinnox-one.com.au`) draws with MapLibre, routes on the phone, uses GPS outdoors and known starting points indoors (the screen it was scanned from, a scanned sign, or the visitor's own choice), and stores and sends nothing else.
5. On screens, a new app type, Wayfinding, puts a map in a playlist or layout; a push pins the map version, the player downloads it as it downloads media and draws it with the shared app renderer (SVG, no WebGL), turned so that up on the screen is ahead of the viewer, with a QR code made from a link; on a touch panel the visitor picks a destination, the player works out the route and draws it on that map, and the code then carries the route to the phone.
6. All of it stands on the foundations that exist: forced row-level security, the audit row in the change's own transaction, the four roles, assign then push, and data in Sydney.

**What changes from the design agreed on 28 November 2026** (put to Michael on 27 November: stage 1A first, then the CMS side; see section 2.3):

- Indoor maps: levels, lifts, stairs and ramps, step-free routes and directions as text.
- Customer upkeep. TINNOX preparing every map stays the default for small sites, but campus buyers make customer editing a pass or fail rule (TR-55), so later phases add it (decision W2).
- The screen draws the map itself (the "natively drawn kiosk map" was moved up on 28 November); a still image stays the stopgap.
- The screen is a touch kiosk (Michael, 15 December 2026; decision W5). Touch was out of release 1 and under "later" in the agreed design.
- Several links per map, one for each place a code is shown (it was under "later").
- The link token is kept readable in the organisation's own rows, not only as a hash, because the player draws the QR code from it at each push (section 7.3, item 4).

**Where it follows the market and where it does not** (section 3.8). Like the signage products that have wayfinding: the vendor prepares the map from the customer's floor plans, the customer then closes routes and edits listings, routes are computed over a drawn path network with accessible routes, the screen shows "You are here", and a QR code hands the route to the phone's browser. Like them since 15 December: the screen is a touch kiosk that draws the route on its own map (W5, phase 4). Unlike them: the map is held as real geodata instead of a traced picture, maps are 2D only, and the visitor's destination never reaches the server.

**Not in this milestone:** a live position indoors (no beacons, no native app); aerial photographs shown to the public; 3D maps; sending a route by SMS (it would collect phone numbers); a chat assistant; cycling, driving on public roads and public transport; spoken directions; languages other than English; the phone page working offline; a live connection to a customer's space-management system, room booking or calendars.

---

## 1. Decisions for Michael

| # | Question | Options | Recommendation |
|---|---|---|---|
| W1 | Which sites come first? | (a) Small sites: a factory yard, an office building, a council centre; one map document of up to a few thousand features. (b) A university campus from the start: hundreds of buildings, thousands of rooms. | **(a), with a format that already holds levels, references and the step-free flag**, so (b) is a matter of scale (phase 6), not a new format. A campus needs tiles, an editor, a CAD pipeline, an SDK and single sign-on before a bid can pass (section 10). |
| W2 | Who maintains a map? | (a) TINNOX only, as recommended on 28 November. (b) Both: TINNOX prepares and maintains maps for customers who want that, and customers may edit their own. | **(b), in steps.** This is what signage vendors do: 22Miles and Visix build the map from the customer's floor plans, and the customer then closes routes and updates labels and listings from a dashboard (section 3.8). Customers edit places, opening hours and closures in phase 5 and the path network in phase 6. Monash made client-led updates with no vendor dependency a pass or fail rule (TR-55); a TINNOX-only model fails it. Same data, same checker; only the permission keys differ. |
| W3 | How does a map TINNOX prepared get into a customer's organisation before support grants (H1) exist? DEC-35 keeps TINNOX staff out of customer accounts until then. | (a) TINNOX sends the checked file to the customer, whose members import it and publish it in the portal. (b) A staff tool run from a controlled host as `tinnox_migrator`, writing a draft into the organisation. (c) Wait for H1, then staff import with a customer grant. | **(a) now, (c) once H1 exists. Decided:** Michael, 18 December 2026 ("Accept all", section 14.8). (a) adds no privileged path and leaves the publish decision with the customer, who is responsible for what their site shows. (b) adds another offline tool that writes tenant data as the migrator (threat T14); take it only if (a) is commercially unacceptable. |
| W4 | Who may publish a map version, which shows a building's layout to anyone with a link and sends people along its routes? | (a) Editor and up, as for pushing content. (b) Admin and up. | **(b). Decided:** Michael, 18 December 2026 ("Accept all", section 14.8). With a confirmation recorded in the audit row (section 6.2). Drafts, closures and links stay Editor and up, so a hazard can be closed off and a leaked link revoked by more people. It follows the pattern of `emergency.trigger` (DEC-40). |
| W5 | What does a screen do first? | (a) Show the map, "You are here", a directory and a QR code, with no touch. (b) A touch kiosk where visitors search and see the route on the screen. | **(b). Decided:** Michael, 15 December 2026: "yes, I believe we need to make it touch screen for wayfinding support". The wayfinding screen is a touch kiosk (section 6.9, phase 4), and it also shows the code that carries the route to the phone. (a) is not dropped: it is the kiosk's resting view and what the same app shows on a screen with no touch panel, and it is built first, as phase 3. Touch was out of release 1 (`docs/tinnox-mvp-spec.md:73`) and the Linux image has not been tried against a touch panel (`infra/player-image/README.md:388`), so the device decision (W15) comes early. The test on a real touch screen follows the first build of the touch session (step 4.5): Michael, 15 December 2026, "we will have touch screen test after initial implementation". |
| W6 | Where is the visitor indoors? | (a) Known starting points only: the screen the code was scanned at, a scanned sign, or the visitor's choice; GPS outdoors. (b) Also a live indoor position from beacons, which needs a native app. | **(a).** A web page cannot read Bluetooth beacons on iPhones, and the browser's position is unreliable indoors (section 3.4). (b) means beacons on every floor, their upkeep and an app in two stores; revisit only for a customer who pays for it. |
| W7 | What is under the map? | (a) Only the customer's own features (buildings, paths, places), drawn by us. (b) Also a self-hosted street map from OpenStreetMap, served from Sydney. (c) Aerial photographs for the public. | **(a) first; (b) in phase 6 after a legal read of the OpenStreetMap licence; (c) not planned.** The photo licences found are commercial or restrictive (section 3.7), and a third-party tile service would send visitors' addresses offshore (DEC-13, D18). |
| W8 | What usage figures are collected? | (a) None. (b) How often each link is opened per day, counted by the server with no address or identifier kept. (c) Also which destinations visitors look for, reported by the phone in aggregate, if the organisation turns it on. | **(b) from phase 2; (c) only when a customer asks, after a privacy review. Decided:** Michael, 18 December 2026 ("Accept all", section 14.8). Monash scores analytics (TR-126) but also asks for data minimisation; (b) costs nothing in privacy and shows a covered or vandalised code as a drop to zero. |
| W9 | Where in the portal? | (a) Inside Apps, as Wayfinding with its maps on the app's own page, as agreed on 28 November. (b) A sidebar section of its own. | **(a)** for phases 2 and 3. Revisit (b) at phase 5, when editing and closures make maps a daily task for some customers. |
| W10 | The public host name. | `map.tinnox-one.com.au`, and `map.test.tinnox-one.com.au` for the test site (under `docs/deployment-plan-2026-11-24.md` section 8.1). | **The test name is decided:** Michael, 18 December 2026 ("Accept all", section 14.8): `map.test.tinnox-one.com.au`, which is all phase 2 needs. **The production name is decided:** Michael, 26 December 2026 (DEC-55 A): `map.tinnox-one.com.au`. Before the first code is printed, Michael checks the domain's registered holder, its renewal and its protection against a transfer, as DEC-55 A lists them. A printed QR code names the host for as long as the sign hangs: a later name would need this one kept alive as a redirect, which the edge does not have today. |
| W11 | Board cards. | One milestone card plus one card per phase, as for the Linux player (CMS-42, CMS-59). | **Yes. Decided:** Michael, 18 December 2026 ("Accept all", section 14.8). Created that day (section 12). |
| W12 | Phase 0 now? The prototype lives only as uncommitted files in a worktree on a base of 27 November. | (a) Port it onto `main` now, review it and open a pull request. (b) Leave it until phase 1. | **(a). Decided:** Michael, 14 December 2026, "start phase 0". |
| W13 | Build the map engine, or put a map platform's product on TINNOX screens? Korbyt builds its wayfinding on MapsPeople, and TelemetryTV shows third-party maps by their address (section 3.8). Since CMS-18 a screen can show a web page. | (a) Build, as this plan does. (b) Partner: resell or integrate MazeMap, Mappedin or MapsPeople, shown as a web page on screens. (c) Build for sites, and keep (b) open for a campus bid that comes before phase 6. | **(c).** (a) keeps the data in Australia (DEC-13), the recurring revenue (DEC-02) and one security model, and answers "on the same platform" (TR-50). But a campus-grade editor, CAD import and SDK are a year-scale build (phase 6); a partner's product meets those rows today, at the partner's price and with the customer's map data held offshore, which DEC-13 would have to allow. Decide (b) per bid, not now. With touch decided (W5) the partner path is weaker on screens: a web page item takes no input (`apps/player-web/src/ui/web-frame.ts:15`), so a partner's map on a TINNOX screen is a display, not a kiosk, unless DEC-49 is reopened to let a third party's page take touch. |
| W14 | Where does the touch kiosk come in the order? | (a) Straight after the map on screens: phase 3 the drawing and its delivery, phase 4 touch, then customer upkeep (phase 5) and campuses (phase 6). (b) After customer upkeep, as this plan had it until 15 December. (c) Last, as the first plan had it. | **(a). Decided:** Michael, 15 December 2026: "ok keep touch first". It follows from W5: if the wayfinding screen is a touch kiosk, the screen product is not finished until touch is. Phase 3 stays a step of its own because touch stands on it (the map on the device, the renderer), and its gate is a screen with no touch. What (a) costs: closures and place edits by the customer come one phase later, and until then a change is a new version, imported and published. |
| W15 | Which device is a touch kiosk? | (a) The TINNOX Linux player (Raspberry Pi 5 now, CM5 later) with a touch display. (b) The Android player DEC-20 names for LCD kiosks, which does not exist. (c) A PC with Chrome running the browser player. | **(a), confirmed or changed by the touch screen test of step 4.5.** It is the one unattended player that exists (DEC-36), and its image already closes keyboards, pointers and the browser's menus. DEC-20 would then name it for wayfinding kiosks. (c) is for demonstrations only: DEC-36 keeps the browser player away from unattended sites, and nothing on a customer's PC stops a visitor leaving the page. Open under (a): which panels (size, portrait or landscape, how they attach) and who supplies the enclosure. |
| W16 | Is wayfinding there for every organisation, or switched on for those who take it? | (a) Switched on per organisation by TINNOX staff, as web pages on screens are (`scripts/org-feature.ts`). (b) There for everyone. | **(a). Decided:** Michael, 15 December 2026: "per customer". It is a product of its own to price (section 11), a managed map is TINNOX's work, and a published map shows a building's layout to anyone with the link, so TINNOX should know which organisations have it. An organisation without it sees no Wayfinding under Apps. The switch is copied from the one web pages use, with how a switched-off organisation's requests are answered. |
| W17 | Which files may a customer upload as a shop's logo (section 5.2.1)? | (a) PNG and WebP only. (b) Also SVG. | **(a). Decided:** Michael, 18 December 2026 ("Accept all", section 14.8). An SVG a customer uploads can carry script and references to other addresses; the demo's SVG logos are TINNOX's own files, not uploads. Which phase 2 step builds the upload is not yet in section 9: it is put to Michael when phase 2 starts, with the media pipeline's existing image checks as the likely home. |

**Defaults taken unless Michael objects:** the vehicle profile of stage 1A stays (one-way roads, a height limit, a safety notice, no voice); a place's name is unique within its building and level, not across the site; links do not expire by themselves; the phone page keeps nothing (no cookie, no storage, no service worker), as in stage 1A; the first import formats are TINNOX's GeoJSON and IMDF, with DXF floor plans later; the public map contains only features marked public.

## 2. What exists today

### 2.1 In this repository

- **Apps.** Six built-in types (`packages/contracts/src/app.ts:8`), drawn by `packages/app-render` with no network and no HTML strings (`packages/app-render/src/index.ts:1-3`); its build check fails on `innerHTML`, `fetch(` and dynamic `import(` (`docs/security/threat-model.md:165`). App settings are flat strings and booleans (`packages/contracts/src/app.ts:41-42`). A manifest app item carries a copy of the app's content and, on purpose, no `assetId`: "an app is not media and never gets a download URL" (`packages/contracts/src/manifest.ts:185-198`). So a wayfinding item, which needs a download, is a new item kind in a new manifest version (section 6.5). Version 6 went to web items on 13 December, and the version after it is kept for dated events and layouts in schedules (DEC-49).
- **Web pages on screens** (CMS-18, DEC-49, in progress): a member adds a public `https` address as a playlist item; the page runs in a sandboxed frame, or on the Linux device in a second browser under its own user; it needs the network, takes no input, and TINNOX staff switch the feature on per organisation. It gives two things this plan uses: a way to show a third party's map on a screen (W13), and a stopgap for our own map before phase 3 (section 6.5).
- **The QR app** encodes any text the operator types; what it points to is the operator's responsibility (`docs/security/threat-model.md:165`). Stage 1A planned to use it for the map link.
- **Publishing.** Assign, then push (DEC-33): nothing changes on a screen until a push, which writes one immutable publication per screen. Media reaches a player through short-lived signed URLs bound to the registration (prototype-m0 D13) and is checked by size and SHA-256 before it is shown (D14).
- **The player** is one web runtime (DEC-36). On Linux devices it runs in Chromium in kiosk mode with ANGLE on GLES (`infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/kiosk-browser:242-243`); every input device with keys is shut off and no pointer is drawn (`infra/player-image/README.md:440-442`, `:329`); escapes with a touch panel are untested (`:388`).
- **A public route already exists:** the alert confirmation, opened by someone with no session (`apps/api/src/app.ts:116-118`). Its token travels in the link's fragment, is stored as SHA-256 only, is found through `sec.alert_recipient_by_token_hash`, answers the same 404 for unknown, used and expired tokens, and is limited to 10 attempts a minute per address (`docs/security/threat-model.md:218`). A lookup by the hash of a secret is open to every file (`eslint.config.js:1757-1758`).
- **The edge** has two hosts. The portal host forwards `/api/*` and `/player/*` to the API and nothing else; the player host serves files only (`infra/deploy/Caddyfile:57-76`). The hostnames are under `tinnox-one.com.au` (`docs/deployment-plan-2026-11-24.md` section 8.1).
- **Roles and keys.** Four roles; the portal checks keys, never role names (`packages/contracts/src/session.ts:21-40`). Every operator route has an entry in `ROUTE_PERMISSIONS`; an unlisted one stops the start-up (`apps/api/src/app.ts:120-124`).
- **Audit.** A change returns its audit row and the wrapper writes it before `COMMIT` (AGENTS.md section 3). Reads are not audited (D3).
- **Not built that this plan needs:** support grants (H1, `docs/implementation-backlog.md:105`); a public read API with service tokens (J1, `:123`); single sign-on with a client's identity provider (`docs/sso-design.md`, PROPOSED); an S3 adapter for media (`docs/deployment-plan-2026-11-24.md` section 3.2).

### 2.2 The stage 1A prototype (uncommitted)

Built on 28 November 2026 in the worktree `.claude/worktrees/wayfinding-mapping-setup-67100f` (branch `claude/wayfinding-mapping-setup-67100f`, base `632a9a1` of 27 November). Every file is untracked or an uncommitted edit; the branch has no commit of its own. Paths below are in that worktree, not on `main`.

- A **map format** for one outdoor site: three GeoJSON collections in EPSG:4326, roads (`name`, `oneway`, `max_height_m`), places (`name`, `kind` from gate, dock, parking, kiosk, weighbridge, office) and areas (packages/contracts/src/wayfinding.ts, 229 lines). Limits: 500 features a file, 5,000 coordinates in all, a site up to 20 km across.
- A **checker** (packages/domain/src/wayfinding-import.ts, 1,467 lines, with 1,575 lines of tests) that measures in metres, never in degrees: road ends that look joined but are not, roads that cross without a junction, places far from a road, duplicate names that differ only in case, spaces or invisible characters, and text-direction characters.
- A **graph and route finder** (wayfinding-graph.ts, wayfinding-route.ts, with unit and property tests): one-way roads, nearest point on a road, no route answered as "no route", never a guess. (Removed on 24 December 2026, when nothing had used them since format 2: record 14.47.)
- A **phone page**, `apps/wayfinding-web` (Vite, MapLibre GL JS 6.20.0): destination buttons, the route and its length, the GPS dot with its accuracy circle, honest states for a weak, stale or too rough fix, screen wake lock, and a list that works without WebGL. Its policy is `default-src 'none'` with `connect-src 'self'`; it stores nothing and calls nothing but its own files; the build fails on an inline script, a missing policy or a map file in the output.
- **A development HTTPS edge** for a phone on the same Wi-Fi (infra/dev/Caddyfile.wayfinding), with steps to trust and then remove its certificate.
- **Not verified:** the page on a real phone, MapLibre under the policy on iOS, and GPS accuracy between buildings (its README says so). The walk itself has not happened.
- **Shared files it edits** and that have moved on since its base: `eslint.config.js` (`BROWSER_FILES`, `IMPORT_LAYERS`), three Dockerfiles, the lint tests and `tests/test-counts.json`. Since its base, `main` has moved by several hundred commits, and `TRANSPORT_FILES` (`eslint.config.js:182`) also needs the page's one network file.
- **Privacy rule from Michael** (27 November): the private test map stays outside the repository and is never sent anywhere without asking. It is read through a git-ignored `.env.local`; porting must keep that file, the build output and the map out of every commit.

### 2.3 What was decided earlier

A staged design was put to Michael on 27 November and agreed on 28 November ("yup start it"), with two changes he asked about: stage 1A (the phone only, built), stage 1B (a table, an import page, a public link and its QR code; the phone loads the map through the link), a test host, the kiosk, the truck rules, then later work. The two changes: a Wayfinding app type in Apps, with the map list on the app's own page; and TINNOX preparing every map, with the import page as a TINNOX tool behind its own permission. The question of how TINNOX staff act inside a customer's organisation was left open ("we dont have this finalized yet"); decision W3 answers it for now. Defaults then taken: Editors and up create public links, no expiry, unique place names, a safety notice from the first stage, no "ignore one-way" switch.

### 2.4 What buyers ask for

The Monash campus wayfinding tender (released June 2026, closed 20 July 2026; no TINNOX response in the bid folder) is the reference specification; TAFE SA rated interactive campus maps Essential as a future feature. Monash's pass or fail criteria: integrate with Archibus or ingest CAD-derived floor plans (TR-54); client-led, low-cost floor plan updates with no vendor dependency (TR-55); a supported JavaScript API (TR-57); client-defined pedestrian nodes for accessible routing (TR-53); and every Mandatory row of its Part E1: indoor and outdoor step-by-step walking navigation (rows 3, 4, 9), wheelchair-accessible routing (row 5), mobile and desktop (row 8), service discovery (row 10), several campuses (row 11), POI and admin tools (rows 17, 18), Archibus (row 21), timetable deep links (row 22), a documented API (row 24), Okta single sign-on (row 28), migration of existing POIs (row 31) and data ownership (row 33). Highly Desirable rows can also end an evaluation: AED and emergency information (row 19), a transition plan (32), export (34) and exit support (35). Section 10 maps each row to a phase.

## 3. How others do it

This section summarises the research; sources are in section 13. Vendor pages are marketing, and the claims are treated as such.

### 3.1 Three patterns in the market

1. **A signage CMS with wayfinding built in.** Poppulo (which absorbed Four Winds Interactive), 22Miles and Visix sell interactive maps, directories and wayfinding on their own platforms; Appspace runs its own or connects to a third-party wayfinding system. Yodeck markets wayfinding built from its kiosk apps (`docs/yodeck-gap-analysis-2026-11-28.md:607`, from its documentation only).
2. **A map platform that signage plugs into.** Mappedin (map editor "Maker", a JavaScript SDK, a kiosk directory app, export to IMDF), MapsPeople MapsIndoors (a CMS for maps, routing that respects obstacles drawn in its back end, accessibility options), MazeMap, Pointr, HERE venue maps and Esri ArcGIS Indoors. In Australian universities MazeMap is common: Melbourne, Swinburne, Tasmania, Western Australia, Western Sydney, Newcastle, Bond and Murdoch all name it, and Swinburne and Tasmania both give their own staff editing the maps as a reason. Deakin built its app on HERE venue maps.
3. **Static maps as images or video** on ordinary screens. Cheapest, and still the most common on signage: a map is a picture in a playlist.

TINNOX's opening is the first pattern with the second's data quality: maps on the same platform, players and hardware TINNOX already sells, with data in Australia and the same security story as the CMS. It will not out-feature MazeMap or Mappedin on campuses soon; section 10 is honest about when a campus bid can pass.

### 3.2 The common product shape

Every platform has the same three parts: a map editor or content system, a routing engine, and surfaces that show the result (a signage screen or kiosk, a web page or app, an SDK for the customer's own channels). The hand-off from kiosk to phone is a QR code or a short link that carries the destination, the starting point and preferences such as step-free routing, so the phone continues where the kiosk left off. Several vendors print a QR code per destination or per sign.

### 3.3 Data standards

- **IMDF** (Indoor Mapping Data Format; Apple, an OGC Community Standard since February 2021): a ZIP of GeoJSON files, one per feature type, with a `manifest.json`. Feature types: venue, building, footprint, level, unit (a room, corridor or lift car), opening (a door or threshold), fixture, section, geofence, kiosk, detail, amenity, anchor, occupant, address and relationship. A level has an integer `ordinal` (0 the lowest with ground access, -1 the first wholly below ground). Lifts, escalators, stairs and ramps are relationships between units or openings. Units carry an `accessibility` list (wheelchair among others) and a `restriction` (`employeesonly`, `restricted`). **IMDF has no routing network**: its paths are hints, and routing is the implementer's.
- **OpenStreetMap Simple Indoor Tagging**: `indoor=room` and `indoor=corridor` areas with a `level`, doors as shared nodes, and separate ways for routing (`highway=corridor`, `highway=steps`).
- **IndoorGML 2.0** (OGC, Part 1 conceptual model, published August 2025): a navigation network of spaces and transfers between them; its encodings are separate parts, and which of them exist was not confirmed.
- **CAD floor plans.** Converters exist (FME to IMDF, ArcGIS Indoors, Autodesk's tools, research pipelines). The lessons repeat: one floor per file, layers classify rooms, doors and walls but every drawing office names them differently, and each floor must be georeferenced. Archibus publishes floor plans through its Esri extensions; no direct GeoJSON export was found.

The choice for TINNOX: IMDF's words for what a feature *is*, plus an explicit path network for how to *move*, which IMDF leaves out and Monash asks for (TR-53).

### 3.4 Where the visitor is

- **Outdoors**, the phone's GPS through the browser is good enough for a yard or a campus between buildings, typically 3 to 10 m, worse beside tall buildings (stage 1A treats a fix worse than 50 m as too rough).
- **Indoors in a web page there is no reliable live position.** The browser's position comes from GPS, Wi-Fi and the mobile network; inside buildings it is poor and it never says which floor. A web page cannot scan Bluetooth beacons on iPhones: Safari has no Web Bluetooth, and other browsers on iOS use Safari's engine. Pointr, which sells native positioning, says plainly that web-only wayfinding means static wayfinding without a blue dot.
- **What works without an app:** a known start (the screen the code was scanned from), codes on signs at junctions (each one is a starting point), and the visitor choosing "I am at...". Native positioning (Bluetooth beacons, ultra-wideband, Wi-Fi round-trip time, camera-based positioning) needs an app and, for beacons and ultra-wideband, hardware on every floor.

### 3.5 "You are here" on a fixed screen

Research since Levine (1982) shows people read the top of a fixed map as what is ahead of them, and that a map turned to match the ground is used faster and with fewer mistakes than a misaligned one. So each screen's map is turned to the direction its viewer faces (a setting per placement), and the "You are here" mark sits where the screen stands, with a landmark visible both on the map and around it.

### 3.6 Accessibility

Step-free routing is its own mode in every serious product: lifts and ramps instead of stairs and escalators, and an honest message when the only step-free route is much longer or a lift is out of service. Monash requires WCAG 2.1 AA and wheelchair-accessible routing (Mandatory) and lists vision-impaired navigation as Desirable. AS 1428.4.2 (2018) covers tactile wayfinding signs and says it does not cover new technologies, so no claim of compliance with it should be made for the digital product. Camera-read codes such as NaviLens are one later option for vision-impaired visitors.

### 3.7 Background maps and imagery

- Vector tiles can be served from one PMTiles file in object storage with range requests, so a street map needs no tile server: an S3 bucket in Sydney, read by MapLibre.
- OpenStreetMap data is under the ODbL: attribution always, and share-alike for a derivative database used in public. Keeping the customer's data apart from OpenStreetMap data and combining them only when drawn lowers the risk, but the line between a produced work and a derivative database is unsettled: a legal read comes first (W7).
- Aerial imagery: Victoria's imagery is sold under commercial licences, and Nearmap's terms are treated as restrictive by the OpenStreetMap community. Tracing a customer's site from imagery needs a licence that allows it; showing imagery to the public needs a licence that allows that, too. Esri's satellite layer was for learning only (decided on 27 November).

### 3.8 Signage products that have wayfinding, and this plan

A second study, 15 December 2026, of the signage products that sell wayfinding themselves: 22Miles, Visix, Poppulo, Mvix, Appspace, Korbyt, Yodeck, Rise Vision and TelemetryTV. It rests on their own pages, which are marketing; where a page did not say, the row says so.

| Topic | What they do | This plan | Same? |
|---|---|---|---|
| Where the map comes from | The customer's floor plans as pictures. 22Miles builds 2D maps on a PNG of the floor plan with an SVG layer of rooms; Appspace takes a floor image and has rooms traced on it as shapes or markers. None mentions map coordinates | GeoJSON with real coordinates, traced in QGIS | No, on purpose: outdoors needs GPS, and one format serves yards, buildings and IMDF. Revised: floor plans are the indoor tracing source, and a building needs only rough placement (sections 4.2, 5.1) |
| Who builds the map | The vendor, as a service. 22Miles: customers send labelled floor maps and it does the mapping, with no site visit. Visix: templated packages run by its project manager, or a custom design. Mvix: implementation and ongoing management | TINNOX prepares maps; customers may also keep their own (W2, W3) | Yes |
| What the customer changes afterwards | Day to day, from a dashboard: 22Miles closes routes, updates labels and reroutes; Visix updates directory data through a web page | Closures, places and listings in phase 5 | Yes |
| Routes | Computed over drawn rooms, nodes and paths, with rules. 22Miles lists one-way, closed, preferred, accessible, staff-only and time-scheduled paths, and floors joined in one view | A path network per level with one-way, step-free, audience and timed closures | Yes. Preferred paths are left out until a customer needs them |
| The screen | A touch kiosk first: search, tap a destination, see an animated route from the kiosk's own place. All of them sell this | The same, since 15 December (W5): a touch kiosk in phase 4, on the map drawing of phase 3; a screen with no touch panel shows the resting view | Yes |
| The simple tier | Maps and directories with no interaction. Rise Vision says these cover most needs at lower cost; Visix sells a directory tier; Yodeck suggests designing maps in Canva | The phase 3 screen, drawn from the map's data instead of a picture, so it changes when the map does | Yes |
| To the phone | A QR code opens the route in the phone's browser, with no app: 22Miles ("Carry2Mobile"), Visix (code, address or SMS), Korbyt, Yodeck's QR app | The same, by code or address. No SMS: it would collect phone numbers | Yes |
| Directory data | Fed from other systems: Visix names Excel staff lists, room bookings and Microsoft 365 or Google calendars | A place list as CSV in phase 5; calendars and bookings later, after the outside-data review (CMS-3) | Partly |
| Build or partner | Korbyt builds its wayfinding on MapsPeople's platform; TelemetryTV shows third-party maps by their address; Mappedin lists a signage integration (Broadsign) | Build (W13), with a partner kept open for a campus bid | Decision W13 |
| Usage figures | 22Miles: usage, popular destinations, traffic patterns | Opens per link; destinations only if a customer asks (W8) | Partly, on purpose |
| Accessibility | "ADA" modes: Visix puts controls at the bottom of the screen; accessible routes. Mappedin says 22Miles does not conform to WCAG 2.1 AA, a competitor's claim | WCAG 2.2 AA for the phone page; step-free routes; reach rules with touch | Yes, and a point to sell on |
| Price | 22Miles prices by buildings and floors. Visix lists templated wayfinding at under US$3,000 a year for up to 40 destinations and 3 floor maps, hardware and licences extra | Not designed (section 11) | Open |
| Extras | 3D maps, augmented reality and a chat assistant (22Miles); voice control (Visix) | Not planned | No, on purpose |

**Verdict.** In its essentials the plan is the common approach: a vendor-prepared map, customer day-to-day upkeep, computed routes with accessible options, "You are here" on the screen and a code to the phone's browser. It differs in two ways. The map is real geodata, as map platforms hold it, not a traced picture: more work for the first map, but it is what makes GPS outdoors, IMDF and customer-owned data possible. A visitor does not see that difference: the kiosk shows a map with the route on it, as theirs do (section 6.9). And the visitor's destination stays on the kiosk or the phone, where theirs is collected as analytics. A third difference ended on 15 December 2026: the plan's first screens had no touch, and Michael decided that wayfinding screens are touch screens (W5).

## 4. The product for TINNOX

### 4.1 Surfaces

| Surface | Who | What | Phase |
|---|---|---|---|
| Portal: Apps › Wayfinding | Members | Maps, versions, import, publish, links and QR codes; later places, closures and paths | 2, 5, 6 |
| Touch kiosk (the player with a touch panel) | Visitors at a kiosk | The map turned to the viewer and "You are here"; search and categories; the route drawn on the kiosk's map with its steps; a QR code that carries that route to the phone | 3 (the map), 4 (touch) |
| Public map page | Anyone with a link | Search, destinations by category, levels, the route and its steps, step-free option, GPS outdoors | 0, 2 |
| SDK and read API | Customers' websites and apps | The public map in their own page; deep links | 6 |
| Screen with no touch panel | Visitors passing a screen | The same app at rest: the map, "You are here", a directory with levels, walking times and directions, a QR code | 3 |

### 4.2 Two ways a map is kept

- **Managed by TINNOX** (factories, councils, small sites), as signage vendors do it (section 3.8): the customer sends labelled floor plans (PDF, image or CAD) and a site plan. TINNOX places each floor's drawing over the building's outline in QGIS by two or three matching points and traces rooms, doors, lifts, stairs and paths over it; outdoors it traces from licensed imagery or the site plan. It checks the result with the same checker, walks the site or has the customer walk it, and sends it (W3). A member of the customer imports it, and an Admin or Owner publishes it (W4), confirming that it shows only what visitors should see and that the routes are safe.
- **Kept by the customer** (campuses): the customer's members change places, opening hours and closures in the portal (phase 5) and later the path network (phase 6), and import new floor plans (phase 6). TINNOX supports, it does not hold the pen.

### 4.3 Two sizes

- **Site:** one document per published version, sent whole to the phone and the player. Limits in section 5.6.
- **Campus:** the drawing in vector tiles and a compact routing graph on the phone (phase 6). Whether a campus routes on the phone or on the server is a phase 6 decision: on the phone keeps the visitor's start and destination private, on the server is lighter for old phones.

### 4.4 A visit

1. A student in a foyer walks up to the kiosk. At rest it shows the map turned to them, "You are here", the directory, "Touch to find your way" and "Scan for directions".
2. On the kiosk they search or pick a category and touch a destination. The route is drawn on the kiosk's map from where the kiosk stands, level by level, with its steps beside it and "Avoid steps" as a choice. The code on the screen now carries this route.
3. They scan the code. Someone who does not want to touch the screen, or cannot reach it (a driver in a cab at a gate), scans the resting code instead. The phone opens `https://map.tinnox-one.com.au/#t=...&from=...&to=...`: the page shows the site's public title and its host, starts at the kiosk's place and, when the code carries a destination, opens on the route the kiosk showed.
4. With no destination in the code, the visitor searches or picks a category on the phone, chooses a destination and, if they want, "Avoid steps".
5. The route appears on the phone's map, level by level, with its steps as a list: "Walk about 40 m to the lifts", "Take the lift to Level 3", "Room 3.14 is on your left".
6. Outdoors the GPS dot follows; indoors the page says to follow the steps, and a scan of a sign sets a new start.
7. Nothing is stored: closing the tab forgets everything on the phone, and the kiosk drops the search and the route when the visitor leaves (section 6.9).

## 5. The map model (format 2)

### 5.1 Principles

- GeoJSON in EPSG:4326 (RFC 7946), as QGIS and GDAL write it; seven decimals.
- IMDF's vocabulary for what things are, so that IMDF converts both ways with a written mapping.
- A path network that says how to move, with the flags routing needs.
- **Stable references** (`ref`): every place, area, level and path that someone may link to keeps its reference across versions, such as a room code from the customer's space system, so deep links, kiosk starting points and closures survive a new version.
- **Audience on every feature**: `public` (published) or `hidden` (kept in the organisation's map, never published). Restricted areas (IMDF `restriction`) are hidden by default. Later, `staff` with single sign-on.
- Format 1 (stage 1A: a map as three files of roads, places and areas) is gone since December 2026 (section 14.55): no customer was given one. The portal and the phone page refuse the three files with a sentence and ask for one file, and the checker and the converter of format 1 are removed. Until then it converted to format 2 without loss: roads became vehicle paths on one outdoor level.
- **An indoor map needs no survey.** With no GPS indoors, a building only has to sit roughly where it is: its outline comes from the site plan or the address, and each floor is fitted to it. Metres inside the building must be right; its place on the globe need not be.
- **A floor plan picture is a tracing source, not a published layer.** The public map is drawn from features, rooms as shapes, as 22Miles draws its room layer over the floor picture. Showing the customer's own drawing under the features is a later option (W7); the editor of phase 6 works over an uploaded floor plan picture, as the editors of section 3.8 do. So a kiosk shows a floor map as a traditional kiosk does (rooms, corridors, lifts and stairs with their names, and the route over them), drawn from the features in one TINNOX style, not the customer's own artwork.

### 5.2 Layers

| Layer | Geometry | Main properties |
|---|---|---|
| levels | Polygon (the floor's outline) | `ref`, `ordinal` (IMDF rule), `name`, `short_name`, `building` (ref or none), `outdoor`, `audience` |
| buildings | Polygon (footprint) | `ref`, `name`, `audience` |
| areas | Polygon | `ref`, `level`, `kind` (room, shop, corridor, lobby, toilet, stairs, lift, escalator, building, yard, parking, other), `name`, `audience`, `category` (optional; section 5.2.1) |
| places | Point | `ref`, `level`, `kind` (closed list: room, shop, food, ATM, escalator, entrance, toilet, accessible toilet, lift, stairs, AED, first aid, assembly point, information, café, library, parking, accessible parking, gate, dock, weighbridge, office, kiosk), `name`, `code`, `audience`, `category` and `logo` (both optional; section 5.2.1), `hours` (optional, one line of text; kept in the organisation's map and left out of the public part, section 14.43) |
| paths | LineString | `ref` (needed where a closure or a deep link names the path), `level`, `name`, `modes` (walk, vehicle or both), `step_free`, `oneway` (no; vehicles, where people still walk either way; all, for a turnstile lane or a flat travelator), `max_height_m`, `audience`; ends snapped on the same level, as in stage 1A |
| connectors | MultiPoint, one point per level it joins | `ref`, `kind` (lift, stairs, escalator, ramp, travelator, entrance between an outdoor level and a building's level), `name`, `levels` (lowest first), `modes` (only a ramp or an entrance may take vehicles: a car park ramp), `step_free`, `direction` (both, forward or backward along `levels`, so an up escalator and an exit-only door are both written), `max_height_m`, `audience` |

#### 5.2.1 Category and logo (added 2026-12-17, the look step)

Michael compared the phase 1 demo with two shopping centre products and asked for their look: shops as filled shapes coloured by what they trade in, with a logo and a name. The format gained two optional members for that. A feature with none leaves the member out, so every earlier document is still a document.

- **`category`** (areas and places) is one of a closed list: fashion, food, health, services, leisure, home, technology, groceries, major. A `major` is an anchor tenant, drawn as a block of its own. The document carries no colour and no category name: each surface chooses its colours for contrast and names each category in the visitor's language. A list the customer writes, and brand colours, are left for when a customer asks.
- **`logo`** (places only) is a reference, held to the rules of every other reference, to an image the map's publisher keeps beside the document. It is never an address, so a document cannot make a phone fetch from anywhere. Whoever shows the map decides where logos come from: the demo serves files of its own; a customer uploads PNG or WebP only (W17), and until that is built no customer image is shown.

Not kept by the IMDF export: IMDF's own occupant categories are a different list, and it has no logo.

Closures are not part of a version (section 6.2): they come and go faster than versions.

### 5.3 What the checker adds to stage 1A

- Every rule of stage 1A, per level: snapped ends, crossings without a junction, places near a path, names and the text rules.
- Each connector point lies on a path end of its level; a connector's levels exist; a lift and a ramp are step-free, stairs and escalators are not, unless marked otherwise with a warning.
- Ordinals follow IMDF's rule within a building; two levels of one building never share a reference.
- Reachability, reported per profile: every public place should be reachable on foot from every public starting point (a warning names those that are not), and the step-free profile gets its own report ("No step-free route reaches the Library, level 2").
- A public feature reachable only through hidden paths counts as unreachable in public.
- A place whose name suggests a sensitive room (server, comms, security, CCTV, cash, safe, plant, switch room, store) gets a warning to check its audience. A nudge, not a rule.
- Limits of section 5.6, checked before anything else, in the browser and again in the API.
- Near-linear work: stage 1A's limits (5,000 coordinates) let it compare segments pair by pair; at the limits of section 5.6 that would take minutes. Checker 2 puts segments and points in a grid or tree index per level, and the API runs it off the request thread with a time budget (section 7.3, item 6).

### 5.4 The route finder

- Dijkstra's algorithm with an A* estimate (straight-line distance in local metres), over a graph whose nodes are path ends per level and whose edges are paths and connectors.
- Costs in seconds: walking pace on paths; a lift costs a wait plus time per level; stairs time per level; vehicles at a slow site speed. Exact constants are chosen in phase 1 and documented with the tests.
- Profiles filter edges: walk (no vehicle-only paths), step-free (no stairs or escalators, and none marked not step-free), vehicle (no walk-only paths, one-way respected, `max_height_m` above the vehicle's height). Closures remove edges for their time.
- Starts and ends snap to the nearest path on the right level, as stage 1A snaps to a road.
- Directions as text: legs per level, a turn when the bearing changes by more than a threshold, the connector to take, and the nearest named place as a landmark. Distances are rounded and said as "about".
- Deterministic: the same map and request give the same route; ties break on references. Property tests (stage 1A has them) cover symmetry of two-way networks, that a step-free route never uses stairs, and that no route is answered as no route.

### 5.5 Import and export

| Format | In | Out | Where it is parsed | Phase |
|---|---|---|---|---|
| TINNOX GeoJSON, format 1 (stage 1A) | No, since 25 December 2026 (before: yes, converted) | No | Refused in the browser | 1 |
| TINNOX GeoJSON, format 2 | Yes | Yes | Browser, then API | 1 |
| IMDF ZIP | Yes, with paths added by hand or by a generator later | Yes | Browser unpacks; API receives the converted document | 1, 5 |
| DXF floor plans, one per level, georeferenced by three points | Yes | No | Media worker, confined (DEC-43, decision E) | 6 |
| Room list from a space system (CSV: building, level, room code, name, use) | Merge by reference | No | API | 5 |

The API never unpacks an archive: the portal converts in the browser, and the API receives only the normalised document, which it checks again in full (section 7.3, item 6).

### 5.6 Limits

Site size (W1): up to 20,000 features and 100,000 coordinates in a version, 8 MiB of normalised JSON, 30 levels, 200 connectors. These are proposals to be measured in phase 1 against a mid-range phone and the Raspberry Pi 5: the time to parse, to build the graph and to draw; the larger ones may come down. Campus size is phase 6.

## 6. System design on the CMS

### 6.1 Data

All tables have `org_id`, forced row-level security, the tenant policy and composite foreign keys, as every tenant table (AGENTS.md section 2). One migration in phase 2, numbered above `origin/main`'s at the time: `db/migrations/0027_wayfinding_maps.sql` (step 2.1), whose header gives each grant its reason. The table below is as that migration built it; where it differs from this plan's first wording, Michael agreed on 19 December 2026 ("Yes, go ahead").

| Table | Holds | Who writes |
|---|---|---|
| `wayfinding_map` | Name, public title (shown to visitors), optional site, the published version shown now | Members (`map.write`), the publish route |
| `wayfinding_map_version` | The document, kept as the exact bytes of its JSON text and not as JSONB, so that the database works out its SHA-256 and size itself and they are of the bytes a phone or a player gets, the checker's version, warning codes (no names), who imported it and when; set once on publish: the public document, its SHA-256, who published it, when, and their confirmation | Insert-only; a trigger allows the publish columns to be set once and nothing else to change |
| `wayfinding_link` | Label (for example "Gate 3 screen"), optional starting place by reference, the token's SHA-256 (for the lookup), the token itself (section 7.3, item 4), who made it, revoked at and by | Members (`map.link`) |
| `wayfinding_closure` | Path and connector references (an area has no column, and none was added: a member closes the paths themselves, section 14.42); a reason from a closed list (works, cleaning, event, hazard, lift out of service), never free text; start and end; who | Members (`map.write`), since migration 0034: a row is added, and only its clearing pair is ever changed |
| `wayfinding_link_day` (W8, b) | Opens per link per day | A job, from the counts the public route keeps in memory (section 6.3) |

- The switch of W16 is `organization.wayfinding_enabled`, false until TINNOX staff set it. Switching it off also stops the organisation's public links at once, because the lookup of section 6.3 finds no link of an organisation that is switched off; switching it on again brings them back. (A web page on a screen differs: a screen keeps its page until the next push.)
- A map can only show a version of itself that has been published: the keys hold this, not only the route. The API has no DELETE on any of these tables.
- Deleting a map hides it (`deleted_at`) while a publication uses one of its versions, as media are hidden (prototype-m0 D12 and the media deletion rule); its links stop answering at once.
- Retention of old versions is decided with the data lifecycle work (TR-86); until then they are kept. A retention run of the audit log should keep the newest successful `wayfinding.publish` row of each version: the versions list shows its time as the version's last publish, and "publish again" (step 5.3) is compared with it. Where that row is gone, both fall back to what is left, an older such row or the version's own first publish, so nothing is refused wrongly, but the list shows an older time.

### 6.2 The portal

- **Apps › Wayfinding** (W9): the list of maps; a map's page with its versions (draft, published, earlier), its links, and later its closures.
- **Import:** pick the file (format 2 GeoJSON, or an IMDF ZIP; the three files of format 1 are refused with a sentence since 25 December 2026); the browser runs the checker and lists faults with file, feature, point and what to do (stage 1A's list); with none, the draft is sent.
- **Publish** (`map.publish`, W4): shows the public part (what visitors will see), the reachability report and the warnings, names every place that becomes public and that visitors do not see now, every place that gets another name, and every room that stays public though its place is hidden or renamed (section 14.43), then asks the member to confirm "This map shows only what visitors should see, and its routes are safe to follow." The confirmation is a field of the audit row. The publish names the version it replaces and answers 409 `stale` when another publish came first, as the playlist, schedule and layout saves do (D24). A publish never changes a screen by itself (DEC-33): the portal shows how many screens show an older version and offers the push.
- **Links** (`map.link`): create with a label and an optional starting place; show the address, the QR code and a printable sheet (with the short host written under the code); revoke; replace. A screen keeps the code it was pushed with, so revoking a link that screens still show first says how many, and "replace" makes the new link, offers the push of those screens, and revokes the old link once they are pushed; a revocation for a leak can still be done at once, leaving those screens with a dead code until the push.
- **Places and closures** (phase 5): edit a place's name, kind, code, opening hours and audience; move it (built in step 5.1: the map's page, "Edit places"; the edited map is saved as a new version through the import, section 14.43); add a closure with a start and end; all as drafts that publish like a version, except closures, which act at once. Because they bypass the publish confirmation, closures carry no text of their own, only a reason from a closed list. As built (section 14.42), the portal says what a closure cuts off before it is saved, and one that cuts places off is confirmed.
- **Export** (phase 5) holds hidden features too, so it needs `map.write`, not the reading key.
- **New keys** (`packages/contracts/src/session.ts:21`): `map.write` (Editor and up), `map.publish` (Admin and up, W4), `map.link` (Editor and up). Reading maps needs `org.read`, which every member has. Every new route is in `ROUTE_PERMISSIONS` and the roles matrix.

### 6.3 The public map API

- **Where:** a third public prefix, `/map/v1/`, forwarded only by the map host's edge (section 6.6). The portal host does not forward it, and the map host forwards nothing else.
- **Open:** `POST /map/v1/open` with `{ "token": "..." }` (strict schema, 1 KiB body; `token` is a field name the logger already redacts, `apps/api/src/logger.ts:10-11`). The API hashes the token and calls `sec.wayfinding_link_by_token_hash`, which returns the organisation, the link and the map for an active link of a live map with a published version, and nothing for any other case. The API then reads the published public document and the active closures with `readOrg` under row-level security, and answers with them, the public title, and the link's starting place. Unknown, malformed, revoked, deleted, unpublished and switched off all answer the same 404 with the same body and headers: every token is hashed and looked up the same way, whatever its shape, and the read under row-level security holds every condition of the lookup again, so a link revoked between the two gets that answer too. The answer holds no id of a link, a map or an organisation, and the public document goes out as the bytes stored at the publish.
- **A lapsed licence does not close a link** (Michael, 25 December 2026, "Accept all four"): an organisation's public links keep opening after its licence ends, also while its screens show the holding screen. A visitor may need an exit or a defibrillator, and staff may close a path or a lift after a licence lapses, which only phones show. TINNOX staff can switch one organisation's links off by hand, with its wayfinding switch, for a customer who has left for good.
- **No cookies, no session, no CSRF token**: the map host sets no cookie. As defence in depth, a request whose `Origin` is present and is not the map origin (`MAP_ORIGIN`) is refused with 403 `origin_not_allowed` before the body is read and before the lookup, the same for every token (`apps/api/src/auth/map-refusals.ts`); with `MAP_ORIGIN` unset the route accepts no Origin at all. A page on another site could not read the answer anyway: the API sends no CORS headers here, and a cross-origin JSON post needs a preflight that is never granted.
- **Limits:** failed lookups are counted per client address (IPv6 per /64), and past 30 in 10 minutes the address gets 429 before any lookup, except for a token verified a short time before, as the device credential's failure guard does (`apps/api/src/auth/failure-guard.ts`; prototype-m0, section 9). So a prober behind a campus's shared address does not lock out the visitors who open a link that was opened in the last 15 minutes on the same API process; a visitor behind that address whose link nobody opened in that time waits out the window (up to 10 minutes), as a player behind a throttled address does. Step 2.7 records that as a residual of T25. Successful opens are under the API's global limit per address (600 a minute, `apps/api/src/app.ts`) and a ceiling per link (the limit `wayfindingLinkOpensPerMinute`, 6000 a minute unless `LIMIT_WAYFINDING_LINK_OPENS_PER_MINUTE` says otherwise; past it the link answers 429 until its minute ends), because a campus puts thousands of phones behind a few addresses. The ceiling is ten times what one address may send, so that one address cannot use up a link by itself. The public document of each published version is kept in memory (`apps/api/src/map-documents.ts`, bounded in bytes and age), so a busy link costs one small read at each open; which version a link shows is still read under row-level security at every open, so a publish, a withdrawal, a revocation and the switch act at the next open. A later migration that rewrites public documents (it must lift the version guard to do so) is followed by a restart of every API process: a kept document is served for up to 10 minutes otherwise. A thresholded, unscoped audit row records an address that starts failing (`wayfinding.link_rejected`, with a keyed fingerprint of the address, like `player.auth_rejected`).
- **Answers** carry `Cache-Control: no-store`, the API's own `default-src 'none'` policy and `nosniff`. Logs carry ids and counts only; the request serializer writes the id, method and path and no body or address (`apps/api/src/logger.ts:79-81`), so the token is in no log.
- **Counts (W8, b):** opens are summed per link and day in memory and written once a minute by a job, one transaction per organisation through `changeAsJob`, with no address and no identifier; no audit row (telemetry, D3, with that reason in its `unaudited`). As built in step 2.3 (`apps/api/src/map-counts.ts`, whose header is the record): the day is the calendar day at the map's site at the moment of the open, or the UTC day for a map with no site; an open is counted when it is answered, and its count is written even if the link is revoked or the organisation switched off before the job runs; a graceful stop writes the counts first, and a crash loses at most the last minute's, which is accepted for a number that only shows whether a code is still scanned.

### 6.4 The public map page

The stage 1A app grows; its rules stay.

- The same policy, with `connect-src 'self'`: the page calls only `/map/v1/` on its own host. The policy is sent as a response header on every response of the host as well as in the page's meta element: MapLibre's worker takes its policy from its own response, not from the page (found in the phase 0 review; the development servers do this since then). Other headers as stage 1A: `Permissions-Policy: geolocation=(self), camera=(), microphone=()`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`, COOP, `nosniff`, HSTS.
- The token and the deep-link values (`from`, `to`, `step-free`, `level`) live in the fragment, so they reach no server and no referrer; the page reads them, posts only the token, and never writes them into the page. Each key, its values and what the page does with one it does not know are written down in `docs/wayfinding-deep-links.md` (step 2.5), which the page's parser is tested against; screens and the kiosk make their addresses by it.
- The page checks the answer against the contract before it draws anything, as stage 1A checks its files. No address in the map data becomes a link in phases 0 to 3; if place details later carry web addresses, only `https` ones, shown with their host.
- Search, categories, levels, the route and its steps all run on the phone. The page shows the public title and the host at the top, and an "About this map" panel says that the page never asks for a name, a password or a payment, that the map is published by the organisation that gave out the link, what the page keeps (nothing, though the browser's history may keep the address), what the service sees of the visitor's network address and keeps of it (a keyed fingerprint in a security record, for an address whose link fails to open a map), and that a position is used only after a tap and stays on the phone. The panel's text and the privacy statement's paragraph are drafts for a lawyer's read (`docs/wayfinding-privacy-draft.md`). The open answer names no organisation (section 6.3), so the panel cannot name one.
- GPS only after a tap (Safari asks only in a user gesture), as in stage 1A; inside a building's footprint, or when the fix is rough, the dot is greyed and the page says to follow the steps.
- No cookie, no storage, no service worker, no analytics, no fonts or tiles from elsewhere (D18).
- For the vehicle profile: the stage 1A safety notice ("Check the route before you drive; do not use the phone while driving; follow the site's signs and staff"), the vehicle's height asked once, and nothing that needs a touch while moving.

### 6.5 The screen: the Wayfinding app

- **App type `wayfinding`.** Settings: the map, the "You are here" place, the direction the viewer faces (whole degrees clockwise from the map's north), the link whose code is shown, and the directory's categories; from phase 4 also whether touch is used and the idle time that ends a visitor's session (section 6.9). As built in step 3.1 (`packages/contracts/src/wayfinding-screen.ts`): the app is an app row whose type is outside the built-in list, as a web page's is, so its settings need not be flat; the level shown is the level of the "You are here" place, not a setting.
- **At push** the publisher pins the map's published version: the manifest (version 7: Michael, 21 December 2026, section 14.18; the first addition to ship takes the next number, and dated events take the one after) gets an item of kind `wayfinding` with the settings, the address its code says (the link's own address, `https://map.tinnox-one.com.au/#t=...`; the link's row holds its starting place), and a map asset (`assetId`, SHA-256, size). The public document is served to the player through the signed media URL route, authorised by a row that ties the asset to the publication, as `publication_asset` does for media (D13), with the same trigger: rows only in the transaction that created the publication and only as its manifest lists them (threat model section 9). The row is `publication_map_asset` (migration 0030, section 14.18); its guard also holds the manifest's size and hash to the stored document's. Answers carry `nosniff` and the media answers' sandbox policy. The player checks size and SHA-256 before it uses the map (D14) and keeps it offline.
- **Drawing:** a new renderer in `packages/app-render`, SVG built with DOM calls only (its build check applies): areas, paths faintly, places with one symbol per kind, labels as text nodes, the "You are here" mark, the level, the directory in a panel that pages through itself, and the QR code from the existing QR code drawing. Each directory row shows the place's level and, from the screen's own place, the walking time and a direction arrow, worked out by the route finder on the screen from the map it holds (Michael, 21 December 2026, section 14.18: this sentence had said "at push and carried in the item", against section 6.10's "nothing on the server"); the step-free time is shown beside it when it differs. A screen with no touch then still answers "which way, and how far". The renderer takes the level to show and, when there is one, a route to draw, so the touch kiosk of section 6.9 uses the same drawing. Turned by the viewer's direction (section 3.5). No MapLibre and no WebGL on the player: smaller bundle, nothing new for the GPU under the kiosk compositor, the same rendering in the portal preview.
- **Which players:** an older player that receives a manifest version it does not know reports `manifest_unsupported_version` and keeps its last content, and the portal says so on the screen's Overview tab; for web items the push also gives a plain reason when a screen cannot show them (`docs/portal-v2/stage-c-web-pages.md`, section 3.6 and its portal notes). A wayfinding item follows both rules, and as built neither looks at the build a heartbeat reports (`version`, `packages/contracts/src/player.ts:142-143`): the player's own refusal, and the push's plain reasons for the organisation's switch and the screen's route. **Decided by Michael**, 23 December 2026: it stays so, with no notice and no refusal at push for a player that is too old for a map (section 14.26). On the Linux device the supervisor downloads media for the page (CMS-72); a map asset is one more file kind for it, shipped in a signed release (U3) before the first push.
- **Before phase 3** two stopgaps exist. A still picture of the map in a playlist beside the QR app works today. On the test site, the public map page can also be shown as a web page item (CMS-18), full screen on the Linux device only, since the page refuses to be framed: it needs the network, takes no input and is switched on by staff per organisation (DEC-49), so it is a demonstration aid, not the product.
- **Emergency messages** cover the app like any other content (DEC-40); nothing to add.

### 6.6 The edge and hosting

- A third site block in `infra/deploy/Caddyfile` (built in step 2.6, section 14.11): `{$MAP_HOST}` forwards exactly `/map/v1/*` to the API, compressed by the edge, and serves the page's public build from `/srv/map` for everything else. Not as `static_app`: a path with no file is a plain 404, never the page and never a redirect, since the page has no routes and reads a 404 as "no file". The page headers, the `Permissions-Policy` line and the page's whole Content-Security-Policy go on every answer of the page and its files, the 404 included (held equal to the build's by `apps/wayfinding-web/src/build-checks.test.ts`, as the development edge's is); the API's answers keep the API's own headers, as on the portal host, where `/map/v1/` is not forwarded. No host has a `log` directive, so the edge writes no access log; its one global log deletes the request's address fields and headers from every line it writes and blanks a signed media address's `sig` (decided by Michael on 2026-12-20, section 14.11). `MAP_HOST` comes from the environment stack's `MapHostName` through the release document, `release.sh` and `compose.yml`; `MAP_ORIGIN` from its `MapOrigin` output through `bootstrap.sh`. `infra/deploy/Dockerfile.web` builds the page (`npm run build`, the public build) and deletes its source maps, as it does the portal's and the player's; DNS gets the name (W10).
- Everything is served from Sydney (DEC-13). A content delivery network in front of the map host would cache public map documents at edges outside Australia, and CloudFront has no Australia-only option (prototype-m0, section 9): not without a DEC-13 review.
- The test site first (`map.test.tinnox-one.com.au`), on the stage 0 server; production with CMS-37.

### 6.7 Staff and managed maps

Until H1: decision W3 (a). With H1: a support grant of the edit scope lets a named TINNOX person import drafts in the customer's portal; publishing stays with the customer (W4), and every action carries both names in the audit row (DEC-17).

### 6.8 Later surfaces

- **SDK and read API** (phase 6, needs J1's service tokens and TR-10): an npm package that draws the public map in a customer's page; embed keys bound to the customer's origins (CORS and `frame-ancestors` per key), read-only, rate-limited, revocable. A key in a public page is an identifier with an origin, not a secret.
- **Deep links** for timetables and calendars (TR-58): the fragment parameters of section 6.4 are the contract, published as a page of documentation in phase 2; a room's reference is the customer's room code.
- **A write API** for places and paths (Monash row 24) needs scoped integration tokens with audit per token (TR-10, TR-64).

### 6.9 The touch kiosk (phase 4)

Decided by W5. A design note comes first (step 4.1); this section is its starting point, and nothing in it has been tried on a device.

- **One app, two views.** The Wayfinding app of section 6.5 is the kiosk. At rest it shows what a screen with no touch shows, and "Touch to find your way". The player turns the touch view on only where the app's setting allows it and the browser reports a touch panel; everywhere else the resting view stays. A dedicated kiosk is a screen whose playlist holds only this app. On a screen that also plays other content, a touch opens the map and the playlist waits until the session ends; whether any touch does that, or only a touch on the app, is for the design note.
- **A session.** The visitor searches with an on-screen keyboard or picks a category, touches a destination and sees the route. The player works the route out itself, with the route finder the phone page uses, over the map it already holds, so a kiosk gives routes with no network (`apps/player-web` may import the domain package, `eslint.config.js:1642`; `packages/app-render` keeps importing contracts only, `:1636`, and is handed the route to draw). The route is drawn on the kiosk's map from where the kiosk stands, the line growing along its way, with a control for levels and the steps as text beside it. "Avoid steps" is a choice on the route, as on the phone. The first version fits each level to the screen and frames the route; panning and pinch zoom come only if the pilot asks for them.
- **To the phone.** The resting code opens the map page at the kiosk's place. Once a destination is chosen, the player draws a second code from the same link with the destination and the step-free choice in the fragment (section 6.4), so the phone opens on the route the kiosk shows. Both are on screen together: the route on the kiosk's map and the code beside it. The code is made of the link's token, which the manifest already carries, and references from the map, percent-encoded and bounded in length; nothing a visitor types goes into it.
- **Ending.** A "Done" control, and an idle time (a setting; 60 seconds proposed) with a countdown in view and "I am still here" before it acts (WCAG 2.2.1). Either way the search text, the destination and the second code are dropped and the resting view returns, so the next visitor sees nothing of the last one. An emergency message covers the kiosk and ends the session (DEC-40).
- **What leaves the kiosk: nothing new.** Search text and destinations stay in the page's memory. They are in no heartbeat, play record, log or audit row. A count of sessions per day, with no destination, is a W8 question and is not built here.
- **What touch must not reach** (threat T31). The page draws every control: no link, no text field and no file control, so no system keyboard, autofill or address is ever offered; the keyboard is the page's own (letters, digits, space, delete). The page takes every touch itself (no context menu, selection or drag, and `touch-action: none`). Chromium's own gestures (pinch zoom, swipe to go back, long press) are closed by flags and policy, found and tried on the image's Chromium with a panel (step 4.5; untested today, `infra/player-image/README.md:388`). Web page items keep taking no input (`apps/player-web/src/ui/web-frame.ts:15`), and the push refuses a web page that runs in its own browser window on a screen whose app has touch on, until the compositor is shown to keep touch from that window. The second layer the image's notes ask for, the page telling the supervisor when it is hidden so that the watchdog restarts the browser (`infra/player-image/README.md:459`), is built before the first kiosk goes to a site.
- **The device** (W15): the Linux player with a touch display. The image shuts off every input device that has keys (`infra/player-image/README.md:440-442`) and draws no pointer (`:468`); whether a given panel counts as a device with keys, and whether its touches reach Chromium, is step 4.5. The browser player on a customer's own touch screen is for demonstrations and promises nothing about escapes.
- **The portal** previews the resting view. Trying a session in the preview with a mouse would help sales; the design note sizes it.

### 6.10 What runs where

Wayfinding is part of the CMS, not a second system. Through phase 5 it adds no server, no service to run and no outside map provider.

| Part | Where it runs | What is new |
|---|---|---|
| Maps, versions, links, closures | The CMS database, as tables of the organisation (section 6.1) | Tables, in one migration (phase 2); one more table for the map on a screen, in migration 0030 (phase 3, section 14.18) |
| Staff pages: Apps › Wayfinding | The portal, inside Apps (W9), with the same sign-in and roles; switched on per organisation (W16) | Pages |
| The staff routes and the one public route, `/map/v1/open` | The CMS API, in the same process (sections 6.2, 6.3) | Routes |
| The phone page | Files built from `apps/wayfinding-web`, served by the web server that serves the portal, under its own host name (W10; section 6.6) | A site block, a DNS name and its certificate |
| The map on a screen or a kiosk | The player; the map file reaches it with a push, as media does (section 6.5) | An app type and a player version |
| Working out a route | On the phone or on the kiosk | Nothing on the server |
| Checking an imported map | In the member's browser, then again in the API | Nothing to run |

**How the parts connect.** A member imports a map in the portal and an Admin publishes it; it is then a version in the database. From there it goes two ways. To phones: the member makes a link, and its code is printed or shown; a phone that scans it loads the phone page from the map host, the page sends the link's token to the API, and the API answers with the public map. To screens: the member adds the Wayfinding app to a playlist or layout and pushes; the player downloads the map with the rest of the publication, draws it, and shows the link's code. The phone page is kept on a host of its own so that it shares nothing with the portal's sign-in (section 7.3, item 7); in every other way it is one product.

**Later.** Phase 6 adds map tiles as files on the same web server, floor plans in DXF through the media worker that exists, and perhaps routing in the API for very large campuses (section 4.3). Still no outside provider.

## 7. Security and privacy

### 7.1 What is new

| Kind | New |
|---|---|
| Assets | A12 map drafts and versions (a building's layout); A13 link tokens; A14 the public document; A15 the visitor's position, start and destination (on the phone or in the kiosk's page only) |
| Actors | A visitor with a link (anonymous); a person who sticks a false code over a real one; a person at a touch kiosk, with their hands on the device's screen |
| Trust boundaries | Visitor's browser to the map host and `/map/v1/`; member's browser converting untrusted files before upload; a visitor's touch to the player's page |
| Data flows | Import (browser check, API check, draft); publish (public document derived); open (token to document); kiosk delivery (map asset through a signed URL) |

### 7.2 Threats

Numbers continue the threat model. The licence's threat took T23 first (2026-12-17), so these are T24 to T31, one above the numbers this table had until 2026-12-20, which the dated records of section 14 and the comments of migration 0027 (never edited once merged) still carry: their T23 is T24 here, and so on up to their T30, which is T31. Registered in `docs/security/threat-model.md` by step 2.7 (T24 to T30; T31 when phase 4 is built), with control B27 in the control matrix and residuals in `docs/security/controls.json`. T31 was registered by step 4.7 with control B29 (section 14.38); its row below is the proposal, and `docs/security/threat-model.md` section 27 says what is built.

| # | Threat | STRIDE | Mitigation (proposed) | Residual |
|---|---|---|---|---|
| T24 | **Publishing what should stay private**: a plant room, a security office, a cash office or a route through a restricted area appears on a public map; a building's layout helps someone plan harm | I | `audience` on every feature, restricted areas hidden by default, the public document derived at publish with hidden features and their paths removed, the checker's sensitive-name warning, the publish confirmation by an Admin or Owner (W4) recorded in the audit row, and the public part shown before the confirmation | A public map is public: anyone with the link may copy it, and an organisation can still mark a sensitive room public by mistake |
| T25 | **Link guessing and probing**: enumerating tokens; telling a revoked link from one never issued | S, I | 256-bit random tokens; the same 404 for every failure; the failure guard per address and the thresholded audit row; the lookup by hash in a `sec.*` function that returns only an active link | A distributed source can guess at the budget's rate from many addresses; at 256 bits that buys nothing |
| T26 | **Cross-organisation access** through a link or a map id | I, T | The organisation comes only from the token's lookup or the member's session; every read under row-level security; another organisation's map, version, link or closure id answers as never issued (cross-organisation test on every new route) | As T2 |
| T27 | **False QR code** (a sticker over the screen or a printed sign) sends visitors to a page that asks for details or payment | S | The page shows the public title and the host; it never asks for anything personal; codes are drawn by the player from the link record, never typed; printed sheets name the host under the code; open counts per link show a code that stopped being scanned (W8); guidance to customers to check signs | Nothing stops a sticker; visitors who do not look at the host can be fooled |
| T28 | **Hostile import file**: a ZIP bomb, a deeply nested or huge JSON, a `__proto__` key, coordinates that overflow, text with direction overrides | T, D | The API never unpacks an archive; size limits before parsing; strict schemas (no unknown keys); the checker's limits first; text rules shared with every other name; names drawn as text nodes on every surface | A conversion bug can hurt the member's own browser tab only |
| T29 | **A wrong route sends someone into danger**: a one-way or height limit wrong for a truck, stairs marked step-free, a closed path still offered; or a taken-over Editor account closes every path or revokes every link | T, D | Profiles and the checker's step-free and reachability reports; closures that act at once; the publish confirmation; the vehicle safety notice; the page never guesses a route; every closure and revocation audited with its actor and undone in one action; closures carry no free text | Data errors are possible; responsibility for the content stays with the organisation that publishes it (terms of use) |
| T30 | **Flood of opens** to run up cost or deny service | D | Small answers; the per-address limit on failures; a ceiling on successes per address and per link; the stage 2 firewall and load balancer (deployment plan) | Limits are per API process and in memory, as for every route (T15) |
| T31 | **A person at a touch kiosk gets out of the app, or leaves something behind**: a gesture, a long press or a third party's page reaches the browser, another address or the device; or the next visitor sees where the last one went | E, I | The page draws every control and takes every touch itself: no link, text field or file control, and its own keyboard; Chromium's gestures closed by flags and policy and tried on the device; the managed policy's block of every address but the device's own page and the API; web page items stay without input, and no web page in its own window on a touch screen; the hidden-page restart as a second layer; a session ends on "Done" or after the idle time and drops its search, destination and code, none of which is sent anywhere | A gesture nobody found; someone reading over a shoulder; the device's ports, which are the enclosure's job |

Unchanged by this plan: T8 (a device token reads its screen's publication, now with its map asset), T5 (XSS: names are text nodes in SVG, MapLibre labels are DOM elements as in stage 1A), T13 (new dependencies: MapLibre GL JS, the PMTiles reader in phase 6, a drawing library in phase 6; each pinned exactly, with its licence and maintenance checked).

### 7.3 Design points the reviewer should check

1. **The `sec.*` function** `sec.wayfinding_link_by_token_hash(bytea)`: owned by `tinnox_definer`, takes only the hash, returns the organisation, the link id and the map id, and only for an active link of a live map with a published version. `tinnox_definer` reads the columns it needs and no others: not the label, not the token, not the document. Its reason goes in `packages/db/test/catalogue/sec-functions.ts` (AGENTS.md section 1). As a lookup by the hash of a secret it is not a cross-organisation wrapper (`eslint.config.js:1757-1758`).
2. **The 404 rule**: the public route has no roles, so no 403 exists on it; the Origin refusal is decided before the lookup and is the same for every token.
3. **Audit** (D3): import, publish (with the confirmation), withdrawal, link create, revoke and replace, closure add and clear, and map rename and delete are changes, audited on their own transaction with ids and counts only, never names, tokens or the document. Publishing a version and revoking a link are taken as publishing and revocation in D3's sense, so every attempt is audited whatever its result (a reviewer's call that this plan makes explicit). Opens are reads and telemetry, not audited; failed lookups are thresholded refusals, unscoped. Export is a read and not audited, as a report download is not (DEC-42, I).
4. **The token is kept readable.** Unlike the device and alert tokens (only a hash), a link's token is stored in its row, readable by `tinnox_app` under row-level security, because the push writes it into the QR text of every screen that shows the link. A link is a public, revocable address shown on screens and signs, not a credential that grants more than the public map: reading it from the database gives what scanning the screen gives. The hash stays for the `sec.*` lookup, so `tinnox_definer` never reads the token. Recorded as a residual with this reason.
5. **The public document** is derived at publish, not at each open, and stored with its SHA-256; the open route never filters on the fly, so a bug in one request cannot leak hidden features.
6. **Upload size and cost**: the import route gets its own body limit (8 MiB, section 5.6) above the API's 256 KiB default (`packages/contracts/src/limits.ts:145`). The body is parsed by the strict schema and checked before any transaction opens, the checker in a worker thread with a time budget so one import cannot stall the API's other requests; only then is the draft written inside `changeAsOperator`. The route has its own rate limit and one import in flight per map. The media worker is not used for GeoJSON.
7. **Origins**: the map host is a sibling of the portal under `tinnox-one.com.au`. The portal's cookie is host-only with the `__Host-` prefix (threat model T10) and every portal write needs the CSRF token and the exact Origin, so the map host can reach neither; it serves only TINNOX's own build. Still, it must never serve content a customer supplies as HTML.
8. **Fragment tokens** stay in the browser's history and bookmarks. Accepted: the link is meant to be shared, and a revoked one stops working.
9. **Revocation** stops new opens at once; a tab already open keeps the map it loaded until it is reloaded.

### 7.4 Privacy

- **By design:** the visitor's position, start, destination and searches stay on the phone, and what a visitor searches for or picks at a kiosk stays in that kiosk's page until the session ends (section 6.9). The server learns that a link was opened, when, and from which address; the address is held in memory for the rate limit (up to 10 minutes), and the address itself is not stored, by the application or by the edge (section 6.6); when a link from an address fails to open a map (its first failure in a window, and again at the limit), a security record (`wayfinding.link_rejected`, section 6.3) keeps a keyed fingerprint of it, with no purge today (logs hold no address, `apps/api/src/logger.ts:79-81`).
- **Under the Australian Privacy Principles**, location data is personal information to treat with care (OAIC's mobile guidance names it); collecting none is the simplest compliance. The CMS privacy statement (DEC-16) gains a paragraph on the map page. W8 (b) collects no personal information; (c) needs a review under APP 3, 5 and 6 and, for Victorian public bodies such as Monash, the Privacy and Data Protection Act 2014.
- **Customer data:** map data belongs to the organisation; export in open formats (IMDF, GeoJSON) is the exit path (Monash rows 33 to 35).
- **What the product is for:** maps meant to be public. A site whose layout is security-classified (defence, custodial, secure clinical areas) is out of scope, and the bid evidence pack should say so when it states the highest classification the CMS supports.
- **Staff-only maps** (Monash row 14, later) would need a sign-in on the map host, which today sets no cookie at all; they get a design of their own in phase 6.

### 7.5 What each part asks of the repository's rules

| Part | AGENTS.md section | What review must look at |
|---|---|---|
| Migration, `sec.*` function, grants | 1, 4 | The grant snapshot's diff for `tinnox_app` and `tinnox_definer`; the function's register entry; `-- Locks:` lines; the upgrade-tests entry; the `postgres-best-practices` skill |
| Every new route | 2, 3 | `ROUTE_PERMISSIONS`, the roles matrix, the cross-organisation case for each route and table, the audit statement per route, the commit-outcome table |
| Public route | 2 | Same answer for every unknown token; no `OrgId` from anything but the lookup |
| Portal pages | 5, 6 | The route manifest and its axe scans; the held-save table for the import and publish saves; the `web-design-guidelines` skill |
| Touch kiosk | 5, 6 | The image's escape list and its build checks (`infra/player-image/README.md` 14.1 and 14.6); that nothing of a session reaches a heartbeat, a play record or a log; the `web-design-guidelines` skill |
| Phone page and renderer | 5, 6 | `BROWSER_FILES`, `IMPORT_LAYERS`, `TRANSPORT_FILES`; the build checks of stage 1A and of `packages/app-render` |

## 8. Accessibility

- **The phone page** to WCAG 2.2 AA, as the portal targets (Monash asks for 2.1 AA): the map is a picture of what the text already says, so search, categories, levels, the route's steps and the step-free choice work by keyboard and screen reader without the map; the status line is announced, the length is not (stage 1A); page zoom stays on; touch targets of at least 24 by 24 px (WCAG 2.5.8), 44 where there is room; contrast and reduced motion as the portal's design system.
- **Step-free** is a first-class choice, remembered in the deep link, never only a filter in a menu; the page says when a step-free route is much longer or none exists.
- **Screens:** text sized for the viewing distance, the directory legible at its paging speed, high-contrast symbols with names beside them, never colour alone.
- **Touch kiosks** (phase 4): the controls and the keyboard sit in the lower part of the screen, and one control brings everything lower for a seated visitor (Visix does the same, section 3.8); touch targets are sized in millimetres from the screen's size, a setting, not in pixels; the route is also given as text steps; "Avoid steps" is always in view; nothing needs two fingers or a held press; no time-out acts without a warning and a way to stay (WCAG 2.2.1). A kiosk that does not speak cannot serve a visitor who cannot see it: for them the code to the phone, where their own screen reader works, is the route, and the plan claims no more. Reach heights depend on how the kiosk is mounted; the design note reads the standard before any figure is promised.
- No claim of AS 1428 compliance for the digital product (section 3.6).

## 9. Build plan

Each step goes up as its own pull request with tests.

**Model routing** (Michael, 14 December 2026: "important and key tasks; security critical task; heavy code design or review; please use Fable 5.2", and "route model based on task complexity and difficulty and whether this is security critical"). Fable 5.2 builds what is security-critical or a heavy design that later steps stand on, and reviews every security-relevant or heavy step it did not build. Opus builds ordinary work and reviews Fable's builds. Sonnet does mechanical work. A step's review never runs on the model that built it. On a Fable usage limit, its steps continue on Opus at high effort (Michael, 17 November 2026), and the step's record says so. The routing of a phase is shown to Michael again before the phase starts. Sizes: S up to 2 days, M up to a week, L more.

### Phase 0: land stage 1A (W12, decided)

Steps 0.1 to 0.3 were done on 15 December 2026 (section 14.3). Step 0.4 is Michael's.

| Step | What | Build | Review | Size |
|---|---|---|---|---|
| 0.1 | Port the prototype onto current `main`: the new files, the shared-file edits re-applied by hand (lint layers, Dockerfiles with the source-map deletion, `TRANSPORT_FILES`, test counts), nothing git-ignored, no private map | Sonnet: a copy and small edits | Fable reads the shared-file diff: the lint layers are a security control | S |
| 0.2 | Review in two parts. Security: the page's policy and build checks, the development map server's path handling, the development edge, the lint layers. Engine: the checker and the route finder against their rules, and what their tests miss | Fable, one reviewer per part | | S |
| 0.3 | Fix the findings | Opus; Sonnet for one-line fixes | Fable checks each fix | S |
| 0.4 | The walk on a phone (iPhone first, then Android) with the development edge, and a note of what was seen: accuracy, the policy on iOS (the map's worker under the header policy was tried in Chromium only), wake lock, and whether a phone standing still keeps getting fixes or shows "No recent position" | Michael, with Opus | | S |

Gate: CI is green on the pull request; the page works on a phone on a site walk; the result is written down.

### Phase 1: the format and the engine, indoor and outdoor (pure code)

| Step | What | Build | Review | Size |
|---|---|---|---|---|
| 1.1 | Format 2 contracts (section 5.2), the format 1 conversion, the limits. From the phase 0 review: a third coordinate is a fault, not dropped (ends at one place on two floors were joined); the checker's output is a type of its own, so nothing routes on an unchecked map; latitudes past 85° and a site across longitude 180 are refused or handled; a road or area name that shows nothing is stored as no name | Fable: every later phase stands on it | Opus | M |
| 1.2 | Checker 2: levels, connectors, reachability per profile, audience, sensitive names, with a spatial index so its work grows near-linearly. From the phase 0 review: reachability follows one-way roads (a dock behind a one-way road the wrong way passed, then had no route); a dead end a few metres short of another road gets a warning; a road that doubles back over itself is looked for; the hub-shaped map that took 6.7 s at stage 1A's limits joins the limits test | Fable: it decides what may be published | Opus | L |
| 1.3 | Graph and route finder across levels with profiles and closures; property tests. From the phase 0 review: the start snaps by the trail's heading or the road it was on, not only the nearest road (opposite one-way lanes 6 m apart flipped a route between 100 m and 406 m); the vehicle profile avoids roads lower than the vehicle, where stage 1A only shows the lowest clearance; the property generator draws off-road starts, roads of three or more segments and duplicate geometry | Opus | Fable: a wrong route is a safety fault (T28) | M |
| 1.4 | Directions as text, with landmarks | Opus | Fable: a wrong turn is a wrong route (T29) | M |
| 1.5 | IMDF to format 2 and back, with a written mapping table | Opus | Fable: it parses files from outside | M |
| 1.6 | The test site in the repository: a made-up shopping centre (Michael, 15 December 2026). Three shop levels and a car park level below; lifts, escalators and stairs; about sixty shops with invented names, toilets, an information desk and entrances; outside, the approach road, a car park and a loading dock, for the vehicle profile. Made by a small script, so it can be changed and read in review; no real centre's layout or shop names. And the phone page on format 2 (levels, step-free choice, steps list) | Sonnet, the map and the page; Opus takes the map over if the checker's faults in it are beyond Sonnet | Opus | M |
| 1.7 | Measure the limits of section 5.6 on a mid-range phone and the Pi 5 | Opus, with Michael | | S |

Gate: the synthetic site routes on foot, step-free and by vehicle across levels; the measurements fix the limits.

**How it is run** (Michael, 15 December 2026: this session on Fable 5.2 directs, with sessions side by side, and Opus and Sonnet wherever a step is neither critical nor hard). Step 1.1 goes first and alone, because every other step stands on the format. Then 1.2, 1.3, 1.5 and the map of 1.6 run side by side, each in its own session and branch. Then 1.4 and the page of 1.6, which need the route finder. Step 1.7 is last, with Michael's phone and the Pi 5. The director reads each step's interface, runs its review on the other model and brings the branches together on `claude/wayfinding-phase-1`, which is cut from `claude/wayfinding-stage-1a`.

### Phase 2: maps in the CMS, the public link, the test site

| Step | What | Build | Review | Size |
|---|---|---|---|---|
| 2.1 | Migration: the tables of section 6.1, the triggers, grants and the `sec.*` function, with catalogue and upgrade tests | Fable | Opus | M |
| 2.2 | Operator routes: maps, versions, import, publish, links; keys and permissions; audit details closed per action | Opus | Fable: tenant isolation and audit | M |
| 2.3 | The public route `/map/v1/open`: lookup, same 404, Origin refusal, failure guard, limits, counts | Fable | Opus | M |
| 2.4 | Portal: Apps › Wayfinding, import with the checker's list, publish with the public preview and the confirmation, links with QR codes and print sheets | Opus | Opus | L |
| 2.5 | The page loads through the link; the deep-link contract written down; the page's "About this map" text and the privacy statement's paragraph, for a lawyer's read before the first external customer | Sonnet | Opus | S |
| 2.6 | Edge, Dockerfile and test-site deploy of `map.test.tinnox-one.com.au`. From the phase 0 review, before the page is public: no source maps served; the page's bundle no longer carries the portal's route and role tables (it imports the whole contracts package today); MapLibre's BSD-3 notice ships with the build; `img-src` narrowed if MapLibre draws without `data:` and `blob:`; lint for the HTML MapLibre makes of a source's attribution. From the phase 1 page review: visitors see no checker text, neither faults nor warnings, only a fixed sentence when a map cannot be shown; the finding lists stay behind a development-only switch, with a build check that the public build holds none | Opus | Fable: a new public host | S |
| 2.7 | Threat model T24 to T30, controls, residuals; cross-organisation, roles and audit tests; an end-to-end journey from import to a route on an emulated phone | Opus | Fable | M |
| 2.8 | Review of the whole phase, security first | | Fable | M |

Gate: a member of a test organisation on the test site imports, publishes and prints a code, and a phone on mobile data gets a route from it; the security review has no open Critical or High finding.

### Phase 3: maps on screens

| Step | What | Build | Review | Size |
|---|---|---|---|---|
| 3.1 | The new manifest version, the wayfinding item, the map asset row and its signed URL path; the check at push. In two parts, as web pages were built: first the contracts and migration 0030 (section 14.18), then the app's routes, the push and the player's file routes | Fable | Opus | M |
| 3.2 | The SVG renderer in `packages/app-render`, turned to the viewer, with the directory and the code, taking a level and a route to draw (for phase 4); portal preview | Opus | Fable, on how map text reaches the page | L |
| 3.3 | Player support (browser and Linux, through a signed release), offline, two-phase update | Opus | Fable: the device's download path | M |
| 3.4 | The app type in the portal, the "older map on N screens" notice, push | Sonnet | Opus | M |
| 3.5 | On the Pi 5: a portrait kiosk and a landscape screen, readable at distance, a day's soak | Michael, with Opus | | S |

Gate: a screen shows the map turned to its viewer and its code opens the route from that screen. This is the kiosk's resting view; the wayfinding screen is offered to customers as a kiosk at the gate of phase 4.

### Phase 4: the touch kiosk (W5, decided)

| Step | What | Build | Review | Size |
|---|---|---|---|---|
| 4.1 | The design note, from section 6.9: the session's screens, the keyboard, the idle rule, dedicated kiosk or shared screen, target sizes, the reach rules; and the list of escapes to try on a touch screen, written from the image's notes | Fable | Opus; Michael decides its open points | M |
| 4.2 | The player: the touch session (search, categories, destination, levels, "Avoid steps", "Done", the idle reset), the route worked out on the device, the emergency message ending a session; a test holds that nothing of a session reaches a heartbeat, a play record or a log. Built and tried in the browser player, with emulated touch and a mouse | Opus | Fable: input handling, and what leaves the device | L |
| 4.3 | The renderer: the route drawn along its way, levels, the steps panel, the on-screen keyboard, the second code, the lower-controls mode | Opus | Fable, on how map text and the code's content reach the page | L |
| 4.4 | The portal: the touch setting and the idle time, the push's refusals (a web page in its own window on a touch screen; a player too old), the preview | Sonnet | Opus | M |
| 4.5 | The touch screen test, after this first build (Michael's order): a touch display on the Pi 5 with the image and the build of steps 4.2 to 4.4. Do touches reach the page; does the rule against devices with keys shut the panel off; which of pinch, swipe to go back, long press and edge gestures Chromium honours, and which flags and policy keys stop each. A written note | Michael (the hardware), with Opus | Fable reads the note: it becomes the image's escape list | S |
| 4.6 | The image: the flags and policy keys the test found, with their build checks; the hidden-page restart (page, supervisor, watchdog); shipped as a signed release | Opus | Fable: the device's escape controls | M |
| 4.7 | Threat T31 with its controls and residuals; an end-to-end journey with emulated touch, from a search to a code that opens the same route on an emulated phone | Opus | Fable | M |
| 4.8 | A pilot on one kiosk: a day's soak; people who have not seen it finding a room, and trying to get out of the app; the reach check from a chair | Michael, with Opus | Fable reviews the whole phase, security first | S |

The order inside the phase is Michael's (15 December 2026): the test on a real touch screen comes after the first build, not before it. Section 11 says what stays unknown until then.

Gate: on a kiosk, a person who has never seen it finds a room and takes the route away on their phone; nobody in the pilot gets out of the app; the security review has no open Critical or High finding.

### Phase 5: customers keep their maps

| Step | What | Build | Review | Size |
|---|---|---|---|---|
| 5.1 | Place editing (name, kind, code, hours, audience, position) as drafts | Opus | Opus | L |
| 5.2 | Closures with start and end, acting at once on the phone. A screen or a kiosk holds the map it was pushed, and a push carries no closure either, so a screen knows none (corrected 2026-12-23: this row said the next push brings it); whether a push carries them or a kiosk fetches them, so that it never draws a route through a closed path, was put to Michael in section 14.42. Since player 0.15.0 a screen asks for them (CMS-168, DEC-62) | Opus | Fable: it changes public output with no publish | M |
| 5.3 | Version history and rollback (publishing an earlier version again) | Sonnet | Opus | S |
| 5.4 | Export to IMDF and GeoJSON | Sonnet | Opus | S |
| 5.5 | AED and emergency places shown first in the directory and on the map (Monash row 19). Built: section 14.45 | Opus | Opus | S |
| 5.6 | A place list as CSV (building, level, room code, name, use), merged by reference, as the directory feeds of section 3.8 | Opus | Fable: it parses files from outside | M |

### Phase 6: campuses and integrations

Campus size (tiles and a compact graph, and the routing-place decision of section 4.3); a path editor in the portal, over an uploaded floor plan picture; DXF floor plans through the confined worker, with three-point georeferencing; the self-hosted street map after the licence read (W7, b); the SDK and read API after J1 and TR-10; single sign-on for members (CMS-70, TR-01); destination counts if W8 (c) is chosen; several campuses and buildings in one map. Each is its own design note before it is built. A campus bid that comes before this phase is answered with W13 (b) or not at all.

### Dependencies outside this plan

CMS-37 (production, for the production map host); H1 (managed maps without W3 a); J1 and TR-10 (SDK, write API); CMS-70 and TR-01 (single sign-on); CMS-6 (screen-reader pass, before customers rely on the page); CMS-72 (the supervisor's downloads, before the Linux player gets map assets).

## 10. Tender coverage

Against TINNOX's requirements matrix and Monash Part E1. "Phase" is when the row can be answered Complies, if the phases are built.

| Row | Requirement | Phase | Note |
|---|---|---|---|
| TR-50 | Maps on the same platform, upgrade path from signage | 2, 3 | |
| TR-51 | Indoor and outdoor step-by-step walking, buildings and floors (E1 rows 3, 4, 9) | 1, 2 | Text steps from phase 1 |
| TR-52 | Wheelchair-accessible routing (row 5); vision-impaired (row 6) | 1, 2; later | Step-free from phase 1 |
| TR-53 | Client-defined pedestrian network, temporary closures (pass or fail) | 5 (closures), 6 (editor) | Import of the network from phase 2 |
| TR-54 | Archibus or CAD-derived floor plans (pass or fail, row 21) | 6 | The largest gap |
| TR-55 | Client-led updates, no vendor dependency (pass or fail) | 5 (places), 6 (geometry) | W2 |
| TR-56 | POI management and admin portal (rows 10, 17, 18; AED row 19) | 5 | |
| TR-57 | JavaScript API and REST (pass or fail, row 24) | 6 | Needs J1 |
| TR-58 | Timetable deep links (row 22) | 2 (links), 6 (API) | The deep-link contract is cheap and early |
| TR-59 | Mobile and desktop, several campuses (rows 8, 11) | 2, 6 | |
| TR-60 | Kiosks (row 26); cycling, vehicle, public transport (row 7) | 3, 4; later | Touch kiosks in phase 4; vehicle on sites from phase 1 |
| TR-61 | Migrate existing POIs (row 31) | 2 (IMDF) | Other sources case by case |
| TR-62 | The incumbent's baseline | 5, 6 | Events and classes later |
| TR-126 | Analytics | 2 (opens), 6 (W8 c) | |
| Platform | Okta single sign-on (row 28), audit, export (row 34), Victorian hosting | Other cards | DEC-13 hosts in Sydney with recovery in Melbourne; Monash's contract defaults to Victorian hosting |

So a Monash-class campus bid is not met until phase 6 and its platform cards; a TAFE-class "interactive campus maps on the same platform" answer is credible from phase 4, with the touch kiosk (from phase 2 on phones alone).

## 11. Risks and what is not verified

- **Not verified:** the prototype on a phone; MapLibre under the policy on iOS; GPS accuracy on a real site; the limits of section 5.6; SVG drawing speed on the Pi 5 at large canvases; how Chromium on the image behaves with a touch panel.
- **Scope:** phases 4, 5 and 6 are large. Campus buyers compare against mature products; TINNOX should bid campus work only from phase 6.
- **Data quality:** a map is only as good as its tracing; managed maps need a written TINNOX procedure (sources, licences, the checker, a site walk) before the first customer.
- **Licences:** imagery for tracing, OpenStreetMap for a street map (W7), and the customer's floor plans (their copyright).
- **Safety and liability:** routes for trucks and step-free routes are safety information; terms of use for the page and the publish confirmation need a lawyer's read before the first external customer.
- **The prototype can be lost** while it is uncommitted (W12).
- **Older players** cannot show the app: the push refuses them, but screens need a reload or a Linux release first.
- **Price** is not designed. The market prices wayfinding by buildings and floors or by destinations (section 3.8); DEC-25's tiers are per screen. A managed map is also a service to price: tracing, the site walk and later changes.
- **Touch** (W5, W15): no TINNOX device has been tried with a touch panel, so whether the image's Chromium can be held to the app by flags and policy is unknown until step 4.5, after the touch session is built (Michael's order, 15 December 2026). The session lives in the page and is tried in a browser first, so that work stands either way. What the test can change is the device side: if the image's Chromium cannot be held to the app, steps 4.6 to 4.8 need another answer (a rule in the compositor, or another device), and it is found late. The Android player DEC-20 names for LCD kiosks does not exist. A kiosk also brings hardware to choose and support: the panel, the enclosure, cleaning.
- **Customer upkeep comes a phase later** (W14): until phase 5 a closure or a renamed room is a new version, imported and published; on a managed site that is TINNOX's work.

## 12. Board cards

Created on 18 December 2026 with the `status` CLI, on Michael's word (W11). The board is the source for where each stands; this list only says which card is which.

- CMS-112: the wayfinding milestone, this plan, with decisions W1 to W17.
- CMS-113: phase 0. Stage 1A is landed; Michael's phone walk (step 0.4) is open.
- CMS-114: phase 1. Format 2 and the engine are landed; Michael's measurements (step 1.7) are open.
- CMS-115: the look step (section 14.8).
- CMS-116: phase 2, maps in the CMS, the public link, the test site. Proposed until Michael agrees it.
- CMS-117: phase 3, maps on screens. Agreed by Michael on 21 December 2026 ("Yes, start phase 3").
- CMS-118: phase 4, the touch kiosk. Proposed.

Phases 5 and 6 get cards when phase 4 is done.

## 13. Sources

Web, read on 10 December 2026. Vendor pages are marketing.

- OGC, Indoor Mapping Data Format 1.0.0 (Community Standard 20-094): https://docs.ogc.org/cs/20-094/index.html
- OGC, IndoorGML 2.0 Part 1 announcement: https://www.ogc.org/ogc-publishes-indoorgml-2-0-part-1-conceptual-model-standard/
- OpenStreetMap wiki, Simple Indoor Tagging: https://wiki.openstreetmap.org/wiki/Simple_Indoor_Tagging
- Pointr, "Indoor location in browsers, explained" (January 2023): https://www.pointr.tech/blog/dispelling-web-based-bluedot-myth
- Mappedin developer overview: https://developer.mappedin.com/guides
- MapsPeople MapsIndoors: https://mapspeople.com/mapsindoors
- MazeMap case studies (Swinburne, Tasmania, Western Sydney): https://mazemap.com/case-studies-posts/swinburne-campus-navigation, https://mazemap.com/case-studies-posts/tasmania-3d-campus-maps, https://mazemap.com/case-studies-posts/accessible-campus-navigation-western-sydney-university
- University of Melbourne maps: https://maps.unimelb.edu.au/about
- HERE, Deakin's Campus Compass: https://www.here.com/learn/blog/campus-compass-to-help-stressed-students-find-their-way-across-campus
- Poppulo wayfinding: https://www.poppulo.com/products/wayfinding
- Visix, digital wayfinding practices: https://www.visix.com/blog/digital-wayfinding-benefits-best-practices/
- Yodeck wayfinding solution: https://www.yodeck.com/solutions/wayfinding-digital-signage/
- Safe Software, converting CAD datasets to IMDF: https://support.safe.com/hc/en-us/articles/25407639677965
- Microsoft, Azure Maps drawing package requirements: https://learn.microsoft.com/azure/azure-maps/drawing-requirements
- Archibus Geospatial Extensions for Esri: https://knowledge.eptura.com/Archibus/Archibus_System_Help/GIS_Manager/236_GIS_Manager_Overview
- Protomaps PMTiles: https://docs.protomaps.com/pmtiles/ and AWS deployment: https://docs.protomaps.com/deploy/aws
- OSM Foundation, licence FAQ: https://osmfoundation.org/wiki/Licence_and_Legal_FAQ
- Vicmap Basemaps licensing: https://www.land.vic.gov.au/maps-and-spatial/data-services/vicmap-basemaps/licensing-and-copyright
- OpenStreetMap wiki, Nearmap: https://wiki.openstreetmap.org/wiki/Nearmap
- Klippel, Freksa and Winter, "You-are-here maps in emergencies" (on alignment and Levine 1982): https://cindy.informatik.uni-bremen.de/www3/www.sfbtr8.spatial-cognition.de/aigaion/index.php/attachments/single/klippel-freksa-winter-YAH-final-h.pdf
- Standards Australia, AS 1428.4.2:2018: https://store.standards.org.au/product/as-1428-4-2-2018
- Australian Cyber Security Centre, quishing: https://www.cyber.gov.au/threats/types-threats/quishing
- OAIC, mobile privacy guide: https://www.oaic.gov.au/privacy/guidance-and-advice/mobile-privacy-a-better-practice-guide-for-mobile-app-developers/
- W3C TAG, Good Practices for Capability URLs: https://www.w3.org/TR/capability-urls
- UK NPSA and ProtectUK, security-minded building information: https://www.protectuk.police.uk/digital-built-assets-and-environments
- Sensors (2025), BLE, UWB and Wi-Fi positioning compared: https://www.mdpi.com/1424-8220/25/7/2209

Added for section 3.8, read on 15 December 2026:

- 22Miles wayfinding: https://22miles.com/solutions/wayfinding/ and its solution brief: https://www.22miles.com/wp-content/uploads/22M-Wayfinding-SolutionBrief.pdf (its feature list, a PDF over the reader's size limit, was read only through search extracts)
- Visix interactive packages: https://www.visix.com/products/interactive-packages and custom designs: https://visix.com/interactive-wayfinding-signage-designs
- Mvix wayfinding kiosks: https://www.mvix.com/interactive-wayfinding-kiosks
- Appspace, floor plans in Locations: https://docs.appspace.com/?p=13155
- Korbyt on MapsPeople (17 March 2026): https://www.gokorbyt.com/resource/blog/korbyt-wayfinding-faster-scalable-mapping-with-mapspeople/
- TelemetryTV on wayfinding: https://telemetrytv.com/posts/digital-wayfinding-digital-signage
- Rise Vision, kiosks and static maps: https://www.risevision.com/blog/wayfinding-kiosks-vs-static-maps-which-is-best-for-campus-navigation
- Mappedin's comparison with 22Miles (a competitor's page): https://www.mappedin.com/vs/22miles/
- Poppulo wayfinding at Denver airport: https://www.aviationpros.com/airport-business/airport-infrastructure-operations/article/12314918/airport-wayfinding-design

## 14. Review record

Phase numbers in 14.1 to 14.3 are those of the day each was written. Since 14.4 the touch kiosk is phase 4 and customer upkeep is phase 5.

### 14.1 First review (2026-12-10)

A second pass in the same session, by the same model: no independent reviewer was run. A pass on another model is step 2.8 and should also read this plan before phase 2 starts.

**Checked:** every `path:line` cited here against `bc580ec`; the prototype's facts in its worktree; the earlier sessions' decisions against their transcripts; the tender rows against Part E1 of the Monash pack (Parts D, E2 and E3 only through the requirements report); each piece against sections 1 to 6 of `AGENTS.md` (table 7.5) and against T1 to T20 of the threat model.

**Found and changed:**

1. The staged design was agreed on 28 November, not 27 (it was put on 27 November).
2. Closures act without the publish confirmation, so free text in them would be public text no Admin approved: their reason is now a closed list.
3. Revoking a link that screens show leaves a dead code on them until a push: replace now pushes before it revokes, and a revocation says how many screens show the link.
4. Stage 1A's checker compares segments pair by pair, which is fine at 5,000 coordinates and too slow at the proposed limits: checker 2 gets a spatial index, and the API runs it off the request thread with a time budget, a rate limit and one import in flight per map.
5. A strict limit on opens per address would lock out a campus's visitors behind a few shared addresses: failures are limited strictly, with the recently-verified exception of the device guard, and successes fall under the global limit and a ceiling per link.
6. DEC-23's route capabilities do not know a player's build, so the check that keeps wayfinding items from old players is new work, on the version each heartbeat reports.
7. The map asset row needs the trigger of `publication_asset`, or a bug could widen what a player may download.
8. Export holds hidden features, so it needs `map.write`, not the reading key.
9. Publishing a version and revoking a link are audited at every attempt, whatever the result (D3), now said explicitly.
10. The Origin refusal on the public route is defence in depth; the main reason other sites cannot read the answer is that the API sends no CORS headers there.
11. Wording that said more than the sources: IndoorGML's encodings, the alignment finding (against a misaligned map, not a north-up one), why universities chose MazeMap, Visix's platforms.
12. Scope added: security-classified sites are out of scope; staff-only maps need a design of their own.
13. Stage 1A's build writes source maps, and `infra/deploy/Dockerfile.web:37` deletes them only for the portal and the player: the map page must be added there, or the public host would hand out its source.

**Choices this plan makes where the earlier design said otherwise:** the link token is kept readable for the QR code, with its hash for the lookup (section 7.3, item 4); the public prefix is forwarded by the map host only, where the earlier design let the portal host reach the view route through `/player/*`; the public document is derived once at publish instead of filtered per request; deep-link values stay in the fragment; the screen draws SVG in `packages/app-render` instead of a still image or MapLibre; archives are unpacked in the browser and only the normalised document is uploaded.

**Not checked:** nothing was run; no limit or speed is measured; vendor claims were not tried. The private test map's location is not named anywhere in this document.

### 14.2 Second review (2026-12-15)

By Fable 5.2, a different model from the plan's author, at Michael's request: "review the plan again, see if this is common approach used by existing CMS with wayfinding support".

**Method:** the vendor pages of section 3.8; the plan read against them; every cited path and line printed from `origin/main` `45bde6a` and compared.

**Found and changed:**

1. `main` had moved by several hundred commits. Manifest version 6 now belongs to web items and the next is reserved (DEC-49); threat numbers T21 and T22 and controls B23 to B25 are taken. The wayfinding threats are now T23 to T29, controls start at B26, and the manifest version is "the next free one". Thirteen line citations had drifted and are corrected.
2. The plan never asked whether to build or to partner, though signage products do both (Korbyt on MapsPeople). Decision W13 is new.
3. Every signage product with wayfinding leads with touch kiosks; the plan had them last. They move ahead of campuses (phases 5 and 6 swap), as decision W14, with the open question of which device a touch kiosk runs on.
4. Vendors build maps from the customer's floor plan pictures, mostly as a service. The plan's managed model matches; its text now says how a floor plan becomes a map (sections 4.2, 5.1) and that an indoor map needs no survey.
5. A screen with no touch showed a directory of names only. Its rows now carry the level, the walking time and a direction (section 6.5).
6. Directory feeds are common (Excel lists): the place list as CSV moves from the campus phase to phase 4.
7. Web pages on screens (CMS-18) exist now: they are the partner path of W13 and a demonstration stopgap before phase 3.
8. Earlier wording that web items had no check at push was wrong on current `main`; the "which players" rule now follows web items.
9. Price and touch hardware are named as open points (section 11).
10. Model routing follows Michael's rule of 14 December, with a builder and a reviewer per step (section 9).

**Not changed, on purpose:** real geodata instead of a traced picture; no SMS; no 3D; destinations kept on the phone.

**Not checked:** the vendor claims themselves; 22Miles's feature list beyond search extracts; nothing was measured.

### 14.3 Phase 0: port, review and fixes (2026-12-15)

Branch `claude/wayfinding-stage-1a`, cut from `origin/main` `45bde6a`: commit `ce6289c` (the port) and `1bb45fa` (the fixes). Local commits, not pushed.

| Step | Who | Result |
|---|---|---|
| 0.1 Port | Sonnet; the shared-file diff read by Fable | The prototype's files copied unchanged; lint layers, Dockerfiles, lint fixtures and the lockfile re-applied by hand. `maplibre-gl` 6.20.0 is the one new dependency |
| 0.2 Review, security | Fable 5.2 | Nothing above Medium: two Medium, seven Low, three observations |
| 0.2 Review, engine | Fable 5.2, with scripts and a comparison of the route finder against an independent one on 2,452 random maps (no mismatch) | Two High, eight Medium, three Low, one observation |
| 0.3 Fixes, security | Fable 5.2, reviewed by Opus (three Low found and fixed) | Fixed |
| 0.3 Fixes, engine | Opus, read by Fable; one slowdown found by a failing limit test and fixed | Fixed |

**Fixed now** (commit `1bb45fa`): a copy of a road no longer defeats a one-way road (a new fault, `overlapping_roads`); "arrived" needs the distance by road, holds until 40 m away, and is never shown on a late or stale fix; the route shows its lowest clearance; a position that is not a number has no route; the policy is also a response header, so it binds the map's worker; the policy checks can no longer be passed by a commented-out, weakened or misplaced element; map files are read with a 1 MB cap and a deadline; a place name must show something, and look-alike names count as one; lint refuses MapLibre's HTML and script sinks; the development map server refuses symlinks.

**Deferred to named steps** (the prototype is not deployed, and each is rewritten or first exposed in that step): steps 1.1, 1.2, 1.3 and 2.6 above carry them.

**Found outside wayfinding:**

- The port commit shifted lines of `eslint.config.js` and twenty line pointers in `docs/security/controls.json` went stale, which `npm run check:controls` caught; they are moved in the fix commit. The port's own check list had not included that command.
- `packages/contracts/src/text.ts` accepts a name made only of invisible characters for every name in the CMS (a screen, a playlist), not only for places. The wayfinding contract now refuses it for places; the shared rule is unchanged and is a question for Michael.

**Checked on the final state:** lint, typecheck, format, the docs, controls, shortcuts and migrations checks, the unit project in full (its total on 15 December 2026 is the floor in `tests/test-counts.json`), the page's build, and the built page in Chromium (a route drawn, the worker's response carrying the policy, an empty console).

**Not done:** integration and browser suites (the change touches no API, database or portal code; CI runs them on the pull request); a phone; Safari. No round folder was made under `docs/reviews/`: the outcome rule there registers every deferred finding as a residual with an owner and a date, which is Michael's to accept, so the reviewers' findings are summarised here, in steps 1.1 to 2.6 and in the fix commit's message until he says whether he wants a registered round.

### 14.4 Third revision (2026-12-15): wayfinding screens are touch screens

Michael, on reading the second review: "say if we'd like to have QR code scanning to support route on phone, at the same time, can we also show the map on kiosk like what traditional way did?" and "yes, I believe we need to make it touch screen for wayfinding support". Revised by Fable 5.2 from the plan and the code at `origin/main` `45bde6a`; no new web study, and nothing tried on a device.

**The answer to the question:** yes. The plan already drew the map on the screen; real geodata is how the map is held, not what a visitor sees. What it lacked was the route on the kiosk's own map. Now a visitor picks a destination on the kiosk, the route is drawn there, and the code on the same screen carries that route to the phone (sections 4.4 and 6.9).

**Changed:**

1. W5 is decided: touch. The view with no touch stays as the kiosk's resting view and as what a screen with no touch panel shows.
2. The order (W14, this revision's reading, for Michael to confirm): phase 3 the map on screens, phase 4 the touch kiosk, phase 5 customer upkeep, phase 6 campuses. Customer upkeep and the touch kiosk changed places.
3. W15 is new: which device a touch kiosk is. Recommended: the Linux player with a touch display, after a panel trial that starts in phase 1 (step 1.8).
4. Section 6.9 is new: one app with two views, the session, the route worked out on the device, the second code, the idle reset, and what touch must not reach.
5. Threat T30 is new: a person at a kiosk getting out of the app, or the next visitor seeing the last one's destination.
6. Phase 4 has steps with a builder and a reviewer each, under the routing rule of 14 December.
7. W13: a web page item takes no input, so a partner's map on a TINNOX screen would be a display, not a kiosk.
8. Step 5.2: a kiosk routes on the map it was pushed, so a closure reaches it only at the next push; that step now decides whether a kiosk also fetches closures.
9. Accessibility for kiosks is spelled out, with its limit: a kiosk that does not speak does not serve a visitor who cannot see it.

**Read in the code for this:** `apps/player-web/src/ui/web-frame.ts:15` (web page items take no input); `eslint.config.js:1636` and `:1642` (the player may import the route finder, the renderer may not); `packages/app-render/src/qr.ts:7` (a code can be drawn from any text at run time); `infra/player-image/README.md:388`, `:440-442`, `:459` and `:468` (touch untested; devices with keys shut off; no second layer against a new tab or window; no pointer drawn).

**Not checked:** any touch panel; which Chromium flags and policy keys stop which gesture (none is named here on purpose); the reach figures of AS 1428; whether `inert` keeps touch from a framed page's own document, which the web pages design also lists as unverified.

### 14.5 Michael's decisions after the third revision (2026-12-15)

1. W14: "ok keep touch first". Phase 4 is the touch kiosk and phase 5 customer upkeep.
2. "we will have touch screen test after initial implementation". The panel trial that 14.4 put in phase 1 (step 1.8) is now step 4.5, after the touch session is built and tried in a browser; the image's escape controls follow it (step 4.6). Section 11 says what this leaves unknown until then.
3. He asked for an example map of an indoor shopping centre on several levels. Today's app reads format 1, which has one outdoor level, so such a map loads only from phase 1 on; it becomes that phase's test site (step 1.6), with invented shops.
4. He asked whether wayfinding is a separate application plugged into Apps, and whether it needs another server. Section 6.10 answers: it is part of the CMS, under Apps, with no new server through phase 5. Whether it is switched on per organisation is the new decision W16.
5. W16: "per customer". TINNOX staff switch wayfinding on for an organisation, as they do web pages on screens.
6. "okay, start phase 1", directed by this session on Fable 5.2 with sessions side by side. Steps 1.4 and 1.6 had a builder and a reviewer on the same model, against the rule of section 9; that is corrected, and the shopping centre map goes to Sonnet, since the checker verifies it.

### 14.6 Phase 1, step 1.1: the format (2026-12-15)

Branch `claude/wayfinding-phase-1`, commit `245bca1`, local. Built by Fable 5.2, reviewed twice by Opus 5.5: one High, six Medium and eight Low findings, all fixed in that commit. The table of section 5.2 is brought up to what was built.

**What the review changed in the format:**

1. A vehicle could not change level, so a basement car park could not be drawn. Connectors now carry `modes` and `max_height_m`.
2. People could not be sent one way on one level (an exit-only door, a turnstile). A connector's `direction` is now read along its `levels`, and a path's `oneway` is no, vehicles or all.
3. A copy of a checked map kept its mark. The checked map is now a class whose mark no copy, spread or cast carries, with a frozen document, and the graph builder must look before it reads.
4. One hostile document of 9 MB cost 1.2 GB of memory, because every problem was listed. Anything from outside is now read by a bounded parser that stops at 50 problems.
5. Hidden and public were not held consistent: everything on a hidden level is now hidden.
6. References made in the format 1 conversion moved from one place to another when the file was edited. They no longer depend on file order.

**Added beyond the plan's lists:** the kinds shop, food, ATM and escalator; `audience` on levels and buildings; names on paths and connectors. Place names need not be unique in format 2; a place is found by its reference.

**Then:** steps 1.2, 1.3, 1.5 and the map of 1.6 run side by side, each in its own worktree. They run as subagents, not as sessions: the app starts a session only on Michael's own message, and step 1.1 finished on a background notice.

### 14.7 Phase 1, steps 1.1 to 1.6 (2026-12-15 to 2026-12-17)

Branch `claude/wayfinding-phase-1`, cut from `claude/wayfinding-stage-1a`, local. Every step was built in its own worktree, reviewed on another model until its findings were closed, and merged by the director (this session, on Fable 5.2 and, from 17 December, on Opus 5.5 after the Fable limit). Step 1.7 is Michael's, with the phone and the Pi 5.

| Step | Built by | Reviewed by | Rounds | Findings fixed |
|---|---|---|---|---|
| 1.1 Format 2 | Fable 5.2 | Opus 5.5 | 2 | 1 High, 6 Medium, 8 Low |
| 1.2 Checker and public map | Fable 5.2 (last round finished on Opus 5.5) | Opus 5.5 | 3 | 2 Medium, 10 Low |
| 1.3 Graph and route finder | Opus 5.5 | Fable 5.2 | 3 | 1 High, 4 Medium, 13 Low; a failing test seed was the test's error |
| 1.4 Directions as text | Opus 5.5 | Fable 5.2, then the director's own sweeps | 5 | 4 High, 8 Medium, several Low |
| 1.5 IMDF in and out | Opus 5.5 | Fable 5.2 | 3 | 1 High, 9 Medium, 13 Low |
| 1.6 Shopping centre test site | Sonnet 5.5 | Opus 5.5 | 2 | 2 Medium, several Low |
| 1.6 Phone page on levels | Sonnet 5.5 | Opus 5.5 | 3 | 4 Medium, several Low |

The step 1.2 round that Fable could not finish was completed by Opus, so that round was built and checked on one model; the director confirmed its main fix with the reviewer's own probe. A hook keeps a session out of other worktrees, so the director applied that round to this branch as a patch instead.

**What phase 1 delivers:** format 2 with levels, connectors, one-way rules for vehicles and for everyone, clearances and audiences; a bounded parser for anything from outside; a checker that is the only way to a checked map and that a property test holds to the route finder's answers (about 85,000 questions a run, none disagreeing); the public part of a map; routes on foot, step-free and by vehicle across levels, with closures; directions as text with landmarks; IMDF in and out; a made-up shopping centre on five levels; the phone page on levels, routing only on the public map.

**Decisions taken by the director on the reviews, for Michael to confirm or reverse:**

1. A place's door is the nearest path of its level; a traveller who cannot use it stands on another path only within 3 m more, or has no route. So vehicle destinations sit beside a road.
2. A public place whose nearest path is hidden is a fault (the phone, holding only the public map, would otherwise route to another door). Two paths within 0.5 m of each other for more than 2 m are a fault (a copy could undo a one-way path).
3. Indoors a place warns at 5 m from a path and is refused at 15 m; outdoors 20 m and 50 m. A clearance under 1.5 m on a vehicle way is warned as a likely slip.
4. Step-free never takes stairs or escalators, whatever their flag; a vehicle needs a clearance strictly above its height, and the page refuses heights under 1.5 m.
5. Everything that routes for the public routes on the derived public map, never on the whole map with the public audience.
6. Directions: junctions closer than the checker's indoor snap distance (0.5 m) are one junction; on a checked map every junction is said on its own. Each order is given once: a stretch says where it ends ("to a left turn") and the next step says what to do. Two exits on one side are "the gentler" and "the sharper"; three or more are counted from straight ahead.
7. For the public, a junction whose only other ways are hidden is no junction, and a hidden exit is not counted.
8. The import from IMDF never invents vehicle access, a direction, step-free (except lifts) or a door between levels of different ordinals; back-of-house rooms come in hidden.
9. GPS: the position's level is fixed when GPS is chosen (the outdoor level of ordinal 0); a fix whose centre is inside a public building is indoors and is not routed from.

**Moved to later steps:** the public page shows visitors no checker text (step 2.6). A faster closed-form calculation of the side-by-side test is prepared but not applied; step 1.7 shows whether a phone needs it.

**Checked on the combined branch:** lint, typecheck, format, the docs, controls, shortcuts and migrations checks, the page build, and the unit project (11,264 tests) passed. In five full runs, one run had two failures that did not repeat; they match the known timing tests under load but were not identified. Not done: integration and browser suites (no API, database or portal change), a phone, Safari, a screen reader, the Pi 5.

### 14.8 The look step, and Michael's decisions before phase 2 (2026-12-17 to 2026-12-18)

**The look step.** On 17 December Michael compared the phase 1 demo with two shopping centre wayfinding products and found it far from them. A step was put in before phase 2: a mockup he approved ("Yes, build to this"; `docs/wayfinding-look/`), then the format's `category` and `logo` (section 5.2.1), the map drawn as filled shops with badges and names, the page restyled, and a demo centre with invented brands. It was built by three sessions side by side, each owning its own files, and joined by this session. A tail followed: a tap on a place chooses it, the demo's Information Desk moved beside the concourse (the directions engine was right; the desk's place made a short walk read as three turns), thinner lines when zoomed in, and markers on a sparse level such as a truck yard. Checked in a browser in both palettes and on the truck yard; not on a phone, in Safari or with a screen reader.

**Decisions.** Put to Michael on 18 December 2026 as a numbered list, each with a recommendation; his answer was "Accept all".

1. W3: (a) now, (c) once support grants exist. TINNOX sends the checked file; the customer's members import and publish it.
2. W4: (b). Admin and up publish a map version, with a recorded confirmation; drafts, closures and links stay Editor and up.
3. W8: (b) from phase 2. How often each link is opened a day, with no address or identifier kept; (c) only when a customer asks, after a privacy review.
4. W10: the test name `map.test.tinnox-one.com.au` is confirmed. The production name stays open until before the first printed code.
5. W11: yes. The cards of section 12 were created that day.
6. W17 (new): a customer uploads a logo as PNG or WebP only, never SVG.
7. The driving notice ("Set your destination before you drive...") shows only while Vehicle is the way of travelling, not on every map that has roads. This narrows the default of 28 November (section 2.3, "a safety notice from the first stage"): a map of roads alone opens on Vehicle and still shows it at once.
8. A tap on the map while a route is showing replaces the destination, as built.
9. to 17. The nine decisions the director took on the phase 1 reviews (section 14.7, 1 to 9) are confirmed as written.

Still Michael's: the phone walk (step 0.4), the measurements (step 1.7), a look at the page on an iPhone in Safari, the production host name, and the word to start phase 2.

### 14.9 Phase 2, step 2.1: the migration, its review and the fixes (2026-12-19)

**Start.** Michael agreed card CMS-116 on 18 December 2026 ("agree CMS-116, start phase 2"). Step 2.1 was built by Fable 5.2 as migration 0027 with its tests and registers; an Opus 5.5 agent wired the five tables into the shared test lists. Four choices that differ from this plan's first wording were put to Michael on 19 December and agreed ("Yes, go ahead"): documents as bytes, not JSONB; the W16 switch as a column of this migration; a switched-off organisation's public links stop at once; closures name paths and connectors only (section 6.1).

**Review.** Opus 5.5, reading and running the change (pull request 214). No Critical or High finding. Michael's word on its four findings, the same day: "Yes, fix them".

1. Medium: the document rule (`IS JSON OBJECT WITH UNIQUE KEYS`) also refuses a `\u0000` escape and half a surrogate pair in any string, which the map format accepted in a name, so an import would have failed in the database. **Fixed:** every wayfinding label refuses half a surrogate pair (`packages/contracts/src/wayfinding.ts`; a NUL was refused already), the migration and the twins register say what the rule refuses, and both sides are tested.
2. Low: `wayfindingLinkByTokenHash` was open to every file, though its token is a printed address and the `OrgId` it returns reads anything of the organisation. **Fixed:** it is in `CROSS_ORG_WRAPPERS`; step 2.3 adds the public map route to `UNSCOPED_HELPER_FILES` with its reason, which is Michael's to accept then.
3. Low: the key of `wayfinding_link_day` let a write that named another organisation's link tell whether it was opened that day. **Fixed:** the organisation leads the key, so that write is refused by the foreign key either way.
4. Low: the header said nothing can be published on a deleted map, but only the map's own row is guarded. **Fixed in words, and tested:** a version or link written for a deleted map is kept, never shown and never answered; the routes of step 2.2 name a map `WHERE deleted_at IS NULL`.

Also taken from its observations: a closure is cleared at or after it was made (a new CHECK), and the comments on the list rules say that their test for NULL is not needed for the rule.

**Left for the steps that write the tables** (the review's observations, none blocked by this migration):

- Step 2.2: a cap on versions and a limit on imports, because nothing is deleted; the version list names its columns and never selects a document; the publish, the revocation and the deletion stamp their times with the database's clock (`now()`), not a time from the request; the import refuses a document nested too deeply before the database reads it (PostgreSQL answers a stack depth error, not a rule); `scripts/org-feature.ts` learns the wayfinding switch; each name of `NEVER_MAPPED` and `CHECK_TWINS` that says "the step that adds the write confirms this" is confirmed or moved.
- Step 2.3: the exemption of `wayfinding_link_day` from the audit-debt guard (telemetry, D3), put to Michael; the public route never shows a link's id.
- Step 2.7: the residual for the link token that `tinnox_app` can read (section 7.3, item 4), with an owner and a date. *Done 2026-12-20: RES-143, accepted by Michael the same day (section 14.15).*
- Phase 5: the grants, the guard's pinned columns and the request contract of closures.
- A screen keeps its pushed code and map when its organisation is switched off, until the next push; only the phone link stops at once.

### 14.10 Phase 2, step 2.3: the public route, its review and the fixes (2026-12-19)

**Build.** Fable 5.2 built the route `POST /map/v1/open`, its limits, its counts and its tests as pull request 215 (section 6.3 says what was built). Four allow-list entries were put to Michael during the build and accepted on 19 December 2026: `apps/api/src/routes/map.ts` in `UNSCOPED_HELPER_FILES` (the one caller of the lookup), `wayfinding_link_day` in the audit-debt guard's `EXEMPT_TABLES` (telemetry, D3), `apps/api/src/map-counts.ts` in `JOB_CHANGE_FILES`, and `apps/api/src/auth/map-refusals.ts` in `API_403_BUILDERS` (the Origin refusal answers 403 `origin_not_allowed`; the alternative, the same 404 as a dead link, would make a wrong `MAP_ORIGIN` look like every link being dead). No migration, grant or new residual.

**Review.** Opus 5.5, reading the change (it ran nothing: the database was in use). No Critical or High finding. Michael's word on its findings, the same day: fix the Medium in this pull request, and all six smaller points.

1. Medium (M1): the ceiling per link (600 a minute) was what one address may send, so one script holding a printed code's token could use up the link and shut the code for every visitor; and every open read the public document (up to 8 MiB) from the database. **Fixed:** the ceiling's default is 6000 a minute, ten addresses' worth; the public document of each published version is kept in memory, found again under row-level security at every open (section 6.3).
2. Low (L1): the Origin test did not prove "before the lookup". **Fixed:** a test counts the lookups: none for a request refused by its Origin, one for every other token whatever its shape.
3. Low (L2): the token-in-logs test read one application's logs. **Fixed:** it reads every application of the file, the ones whose limits answer 429 included.
4. Low (L3): no test reached a link revoked between the lookup and the read. **Fixed:** the read is held, the link revoked or its version withdrawn, and the answer compared byte for byte with an unknown token's.
5. Low (L4): this plan said the guard "does not lock out the visitors behind" a shared address, which is more than the code does. **Fixed in words** (section 6.3); step 2.7 records the residual.
6. Low (L5), reported by the build itself: the open sends a link's starting place and a closure's references as stored, so a reference to a hidden place would reach the public. Nothing can write such a row yet. Left for step 2.2 (links) and phase 5 (closures), below.

From its observations: the lint reason of the route's entry names everything the route reads (the version id and the site's time zone are read and never sent), and the day rule moved to `apps/api/src/map-day.ts`, so the route never loads the job's file.

**Re-check of the fixes.** Opus 5.5 read the fix commit, again without running it. No Critical or High finding, and nothing found against the kept document: its key is only ever the version that the read under row-level security has just named for the link's own organisation, and a published version cannot change for the runtime role. One Medium remains of M1, and Michael's word on it the same day is to record it for step 2.7, not to build more here: the ceiling of 6000 a minute stops one address, but about ten client keys at the limit per address (ten IPv4 addresses, or ten IPv6 /64s, which one home /56 holds) can still use up a link's minute and shut its code, and what one link can cost a minute rose tenfold (the ceiling times the document's size, per process). An in-process limit cannot stop many addresses; the stage 2 firewall is the layer that can. Of its observations, three are fixed (the route's comment on the guard says what the plan says; the last test of the file no longer claims to run alone; the restart after a migration that rewrites public documents, section 6.3) and two are left as they are, being cost and not correctness: several first opens of one version at once may each read its document, and each open copies the document once.

**Left for other steps.**

- Step 2.2: a link's starting place is accepted only when the map's published public document has that place, and the publish says what happens to links whose place the new public part lacks. `AUDIT_CATEGORY_ROWS.wayfinding` in the portal becomes `'organisation'` with the operator actions.
- Step 2.6: the edge forwards `/map/v1/` only on the map host; `MAP_ORIGIN` is set there. Compression of the answer is the edge's.
- Step 2.7: threats T24, T25 and T29 name the tests of `tests/integration/map-open.test.ts`; residuals for the guard behind a shared address (L4), for the link ceiling that about ten client keys can use up and its cost bound (T29, the re-check's Medium), for the `OrgId` the counter keeps in memory between an open and the job's write (as RES-09 is for a verified device), and for the readable token (section 7.3, item 4). Anyone holding a public token can raise its count, up to the ceiling: that is inherent in W8 (b). *Done 2026-12-20 (section 14.15): the threats are T25, T26 and T30 now; the residuals are RES-140 to RES-143, accepted by Michael the same day; the count by a token's holder is in T27's residual.*
- Phase 5: closures name only references of the public part, and a map has at most `WAYFINDING_OPEN_MAX_CLOSURES` in force.
- Not tested: the loop and the shutdown write of `apps/api/src/main.ts`, and several API processes adding to one row at once (the upsert is one statement per organisation; the migration's own test covers the conflict).

### 14.11 Phase 2, step 2.6: the edge and the image (2026-12-20)

**Build.** Opus 5.5, pull request for card CMS-116; Fable reviews it (a new public host). Section 6.6 says what the edge does.

- **The edge.** The map host block, its header snippet `map_page_headers`, and `every_answer` split into two directives, so Caddy's own 404s carry `Strict-Transport-Security` on every host. Tried against Caddy 2.11.9 on a laptop with the deployed Caddyfile (local paths, a stand-in for the API): the page and its files carry the six page headers and HSTS; an unknown path, a missing hashed file and `/assets` answer 404 with the same headers and an empty body; `POST /map/v1/open` is forwarded and gzipped; `/api/`, `/player/`, `/map/v1` without a slash and `/map/v1/../../api/...` are not forwarded; on the portal host `/map/v1/open` is not forwarded. Caddy's path matcher ignores case, so `/MAP/V1/open` is forwarded too, and the API answers its 404 (its routes are case-sensitive), as `/API/...` is on the portal host.
- **No address in the edge's logs.** No access log on any host. Caddy's own error line for a 5xx (a 502 while the API is down) held the visitor's address and went to CloudWatch, on every host, and could not be switched off for one host. Put to Michael on 2026-12-20; his word, on the review's recommendation to strip the edge's logs rather than change the privacy text: "Yes, send it". Built: one global `log default` filter for all three hosts deletes `request>remote_ip`, `remote_port`, `client_ip` and `request>headers` (the review found an `X-Forwarded-For` from the visitor's own network logged with only the three fields gone), and replaces `sig` in `request>uri`'s query (`REDACTED_QUERY_PARAMS`; a 502 on a signed media address logged it before, older than this step). Tried against Caddy 2.11.9: a 502 with a forged `X-Forwarded-For` and a cookie on the map and the portal hosts, a 502 on `/player/media/...?sig=`, an upstream that breaks mid-answer and a client that gives up (the reverse proxy's "aborting with incomplete response" warnings), bad TLS handshakes (junk, an unknown name, plain http, TLS 1.0) and junk on the http port. Every line kept only `proto`, `method`, `host`, `uri` (with `sig=REDACTED`) and `tls` of the request; none held the address, the forged value or a header. The handshake and http-port probes wrote no line at Caddy's default level.
- **The public build and the files build** (`apps/wayfinding-web/README.md`). `vite build` is the public page: no files mode (a bare address gets the sentence about links and reads no file), no list of the checker's faults or warnings, and the build fails if their text is in it. `vite build --mode files` (`npm run build:files`) keeps both for the phone test with the development edge; `vite dev` has both. The static "Warnings about the map files" summary left `index.html`, which the public build would otherwise hold.
- **From the phase 0 review.** The bundle holds only the wayfinding modules of the contracts and the domain rules (`MAP_PREFIX` and `MAP_OPEN_PATH` moved to `packages/contracts/src/wayfinding-map.ts`, and the page's build treats the two packages as free of side effects), checked by the build; `img-src 'self'` (no `data:` or `blob:`: the page uses none of MapLibre's controls and gives its arrow as pixels; a route drawn in Chromium reported nothing blocked); lint refuses a source's `attribution`, `customAttribution`, the `AttributionControl` and an `attributionControl` other than `false`; MapLibre's and zod's licences ship as `licences/*.txt`.
- **The image** was built on a laptop (arm64) and run with only the edge: `/srv/map` holds the public build, the licences and no source map; the map host answered the page, a 404 for a missing file and a source map, and its headers. **Not run:** the deploy (Michael's, from CloudShell), Safari, a phone, and the page against the real API behind the edge (the stand-in answered the invented shopping centre).

**Left for other steps** (the review of record, Fable, 2026-12-20):

- Step 2.7: the edge is held in CI only by the text of `infra/deploy/Caddyfile` (CI runs no Caddy); a live probe of the built image (headers, the 404, the one forward, the log filter) belongs with 2.7's tests. *2026-12-20: not built; no CI job builds the web image, so it is put to Michael with an option (section 14.15).*
- Step 2.7: Caddy forwards a few odd paths under the prefix as written (`//map/v1/open`, `/map//v1/open`, `/map/v1/..%5c..%5capi/x`, `/map/v1/open/..;/../../api/x`); the API should answer each as unknown, and a test of the API should say so. *Done 2026-12-20: `tests/integration/map-open.test.ts` (section 14.15).*

### 14.12 Phase 2, step 2.2: the operator routes, their review and the fixes (2026-12-19)

Written on 2026-12-20, after the merge, from pull request 216 and the review.

**Build.** Opus 5.5 built the operator routes of `apps/api/src/routes/wayfinding.ts` as pull request 216: maps, imports with the checker in a worker thread (plan 7.3, item 6), publishing with the confirmation, withdrawal, links, and the organisation's switch in the staff tool. Its own choices, read by the review: the ceilings (50 maps, 50 versions a map, 500 versions an organisation, 1000 links; deleted maps and revoked links count, since their rows stay); one counted lock for maps, versions and links; the switch gates adds and changes only, so a switched-off organisation can still withdraw, revoke and delete; a publish is refused while a link starts at a place the new public part lacks (clearing the link's starting place would need an UPDATE grant).

**Review.** Fable 5.2, the review of record, on tenant isolation and audit, by reading the build's commit (it ran nothing). No Critical or High finding, and no tenant isolation finding. Michael's word on its five findings, 19 December 2026: "Yes, send them". All five were fixed in a second commit with no migration, grant, residual or allow-list entry, and Fable read that commit before the merge.

1. Medium: a refused import wrote no audit row (D3: every attempt at an upload). **Fixed:** `wayfinding.version_import` has a closed refusal shape, with a reason of `not_json`, `too_deep`, `too_large`, `faults`, `full` or `not_checked`.
2. Medium: an Editor could change the public title of a published map, which visitors see at once. **Fixed:** a PATCH that names `publicTitle` needs `map.publish` as well as `map.write` (W4), decided from the body by the role guard before any lookup (`wayfindingMapPatchFields`); a new mutation record, `editor-retitles-published-map`, proves the tests.
3. Low: a publish refused by the licence or the switch wrote no row. **Fixed:** the publish has the `route` licence rule; `licence_required`, `switched_off` and `not_checked` each write a `denied` row.
4. Low: one organisation could hold every check slot. **Fixed:** at most one check runs per organisation, beside the two per process.
5. Low: making a link parses the public document to check the starting place. **Fixed in part:** the route has a rate limit of 30 a minute per client. Keeping the public place keys beside the version would need a column, so a migration: left as a possible later change, for Michael.

**The merge.** Step 2.3 (pull request 215) merged first, and Fable merged `main` into this branch: the count of `apps/api/src/route-audit.test.ts`, the portal's activity cases for all nine `wayfinding.*` actions, one moved residual source line and two mutation records re-run, and the declarations both branches had added (the `wayfinding` audit category, the three tables in the portal's audit view, the test support's switch helper). One end-to-end test of the Apps page failed once on the merged head and passed when run again; pull request 222 (CMS-122) later changed when list pages draw their create button.

**Not run.** The two media worker integration files: the shared media worker container on the build's machine was older than the branch. Nothing in the change touches the media worker.

**Left for other steps.**

- Step 2.4: the delete dialog says that deleting a map is permanent and stops every printed code of it.
- Step 2.7: the residual for the link token every member with `org.read` can read (section 7.3, item 4).
- No tool removes old maps or links yet, though the ceilings' messages say to ask TINNOX to.

### 14.13 Phase 2, step 2.4: the portal pages, their review and the fixes (2026-12-19 to 2026-12-20)

Written on 2026-12-20, after the merges, from pull requests 221 and 225 and the review.

**Build.** Opus 5.5 built Apps › Wayfinding as pull request 221: the list and the map page, the import with the checker's list, the publish with the public preview and the confirmation, links with their QR code and print sheet. Three questions were put to Michael during the build and answered on 19 December 2026 ("accept all three"):

1. A new read route, `GET /api/wayfinding/maps/:id/versions/:versionId/document`, so the publish can show the stored version: `map.write`, the stored bytes, `no-store`, no audit row, and 404 for an unknown or another organisation's id.
2. IMDF is left out of this step: the browser refuses it with a sentence, since an IMDF import has no paths and there is no path editor before phase 5.
3. `deleteWayfindingMap`, `withdrawWayfindingMap` and `revokeWayfindingLink` are in `ACTIONS_WITHOUT_A_DRAFT`, each a confirmation with its own busy state, as the other removals are.

**Review.** A separate Opus 5.5 agent, the review of record as the plan routes this step, read-only, applying sections 2, 3 and 5 of `AGENTS.md`. No Critical finding, one High and five Lows.

- High (H1): the publish dialog could be confirmed without showing the public part when the version was imported elsewhere, for example an Editor imports and an Admin publishes. **Fixed** before the merge with the read route above: the checkbox and Publish stay disabled until what visitors will see is shown.
- The five Lows went to a follow-up, pull request 225, on Michael's word of 20 December 2026 ("Yes, send them"), built by Opus 5.5 and read by Fable 5.2 before it merged the same day. L1: the role sentences follow the role alone, also while the switch is off. L2: the sentence about revoking under a link's address is a Guided entry read with `map.link`. L3: the start-place hint says when the published places are not loaded. L4: a withdrawal refused as stale reloads and says what changed, as a stale publish does. L5: a file the browser cannot read is a fault, and a refused pick empties the picker.

**CI.** The first run of pull request 221 failed for three causes of its own, fixed on Michael's word ("PR 221 not pass, fix it") after merging `main` in: the licence gate's count of reads (the new route is the fortieth, and the test now asks it for real), moved residual source lines and five mutation records re-run, and the new end-to-end test naming two "Close" buttons. Before that, a secret scan hit on an invented test token was fixed by replacing the commit on the step's own branch.

**Not run on the build's machine.** The end-to-end suite: the shared media worker container there runs with documents off, which the set-up refuses. CI ran it.

**Left.**

- L5 in part: a pick that passes keeps its name in the picker, so the same file, changed and picked again, may not be read again. *Done 2026-12-21 (section 14.17).*
- Two observations of the review, not put to Michael and not done: the label of the address in the code dialog, and a "what changed" note that can show late when the reload after a stale answer fails. *Both done 2026-12-21, on Michael's word (section 14.17).*
- The browser check runs on the main thread, so a map near the size limit may pause the tab for a moment; a worker would need `worker-src` in the portal's policy.

### 14.14 Phase 2, step 2.5: the page through the link, its review and the fixes (2026-12-20)

Written on 2026-12-20, after the merge, from pull request 220 and the review.

**Build.** Sonnet 5.5 built the link mode of `apps/wayfinding-web` as pull request 220: the fragment's token posted alone to `POST /map/v1/open`, the answer and the map checked before anything is drawn, the deep-link contract (`docs/wayfinding-deep-links.md`), the "About this map" panel and the privacy statement's paragraph (`docs/wayfinding-privacy-draft.md`).

**Review.** Opus 5.5, the review of record, by reading; it ran the page's unit tests, the type check and the lint, and tried nothing in a browser. Sound: the token appears in no address, log or error; nothing from the link is written as markup; a visitor cannot switch the page into its development mode. Not fit to merge as it stood: one High, two Medium and seven Low findings. Michael's word, 20 December 2026: "Yes, send them".

1. High (H1): both privacy texts said the visitor's network address is not stored, and the page that it does not learn where the visitor is; the server writes a `wayfinding.link_rejected` row with a keyed fingerprint of the address. **Fixed in words**, the server unchanged: both texts say what the service sees and keeps. Fable 5.2 read the fix and sent one sentence back: the record is written for the first failed link from an address in a window, not for "many links". **Fixed** in a second commit, and the fingerprint is in the notes for the lawyer.
2. Medium (M1): the sentence for a link that does not open was not announced to a screen reader. **Fixed:** the heading takes focus, held by a browser test.
3. Medium (M2): an address with no token chose the files mode, so a host that answers a missing file with a page of its own showed a visitor developer text. **Narrowed** here (a `text/html` answer counts as no file) and **closed** in step 2.6: the public build has no files mode (section 14.11).
4. Low (L1 to L6): the title's style is applied; the panel points at the browser's address bar, not the host the page prints; it says the browser's history may keep the address; the contract says `step-free=0` is the same as no key, and its test runs each key through `deepLinkEvents`; the try-again sentence no longer says "a minute"; the deadline tests compare the signal sent. **Fixed.**
5. Low (L7): missing tests. **Fixed in part:** the rule that keeps the checker's words from a visitor has a browser test. The closure's end on the phone and the reload on a changed fragment have none. *Both have one since 2026-12-21 (section 14.17).*

**Tried in a browser by the build.** After the fixes: the focus on the message for a bad link and a bare address, an 80-character title wrapping at 375 pixels, and the sentence for an address with no link. Not tried: Safari, a phone, a deployed host.

**Left.**

- The closure clock's offset is taken from `Date.now()` at the answer: an observation, unchanged.
- A question for Michael, not built: whether the page should name the organisation, which would need a public name in the open answer (contract, route and a portal field).
- For the lawyer: the keyed fingerprint of an address, kept with no purge today (section 7.4).

### 14.15 Phase 2, step 2.7: threats, controls, residuals and the journey (2026-12-20)

**Build.** Opus 5.5, pull request for card CMS-116; Fable reviews it. No migration, grant, allow-list entry or `// shortcut:`.

- **Numbers.** The licence's threat took T23 on 2026-12-17, so by section 7.2's own rule these threats are T24 to T31 (the kiosk's). Every reference that can change says so now: code comments, test titles, this plan's undated sections and the README. Migration 0027, which is never edited, and the dated records above keep the old numbers; section 7.2 gives the mapping.
- **The threat model** has T24 to T30 in its table and section 23, each naming the controls as built, the tests that hold them and what a later phase builds (closures in phase 5, codes drawn by the player in phase 3, the stage 2 firewall). **Control B27** in eight parts (`docs/security/control-matrix.md`, `docs/security/controls.json`): the public part (B27.1), the open's one answer (B27.2), its limits (B27.3), its organisation (B27.4), the import (B27.5), the printed host under a code (B27.6), the step-free profile (B27.7) and the map host's edge (B27.8). Each tags existing tests and has a mutation that takes its safeguard out: eleven new ones, recorded on 2026-12-20 with the two cross-organisation records whose test changed (`docs/security/mutations.json`).
- **Residuals RES-140 to RES-143**, accepted by Michael on 20 December 2026, with himself as owner and 19 March 2027 as their review date: the guard behind a shared address (L4 of step 2.3), the link ceiling that about ten client keys can use up and its cost bound (the re-check's Medium), the `OrgId` the counter keeps in memory (as RES-09), and the readable token (section 7.3, item 4).
- **Tests.** `tests/integration/map-open.test.ts` sends the odd paths the edge forwards as written (`//map/v1/open`, `/map//v1/open`, `/map/v1/..%5c..%5capi/x`, `/map/v1/open/..;/../../api/x`, and the same tricks aimed at `/api/session`, `/player/pairing` and the open) as raw bytes: each gets exactly the answer of an unknown address and no lookup. `tests/integration/cross-org.test.ts` gains a withdrawal that names another organisation's version on one's own map (stale, as a version never issued). Found already covered, and not repeated: the roles matrix runs all thirteen operator routes under every role; the cross-organisation test has a probe for every id they take, a link of another organisation's map included, and step 2.3's T26 test opens two organisations' links; `tests/integration/audit-failure.test.ts` has every wayfinding action through its route; the refused imports, the refused publishes (stale, a hidden starting place) and their audit rows are in `apps/api/test/wayfinding.integration.test.ts`; `wayfinding.link_rejected`, per address and thresholded, is in map-open's limits test.
- **The journey** (`tests/e2e/27-wayfinding-journey.spec.ts`, part 2 of `tests/e2e-parts.json`): an Editor imports the invented shopping centre (`apps/wayfinding-web/dev-map-v2/shopping-centre.json`) through the portal, an Admin publishes it with the confirmation, an Editor makes a link that starts at the Main Gate, and an emulated phone (Pixel 7) opens its address and gets a route to a café; once the link is revoked the same address shows the sentence for a link that does not open. No policy violation on any page. The stack serves the map page's public build on `MAP_URL` with one more `webServer` of `tests/playwright.config.ts`: `vite preview`, which forwards only `/map/v1/*` to the API and sends the edge's headers. Every part's run now builds the map page too.

**Review.** Fable 5.2, the review of record, by reading pull request 232 (it ran nothing and did not run the mutations again). No Critical, High or Medium finding: the renumbering follows section 7.2's own rule and changes comments and titles only; the product code changes are comments only; the residuals say plainly what is not bound; the odd-path test sends raw bytes and counts no lookup; the journey asserts the title, the host, a route, the sentence after the revocation and no policy violation. Noted, with no change asked: the journey has run through Playwright nowhere before CI, so CI is its first run; every end-to-end part now builds the map page.

**Residuals accepted.** Michael, 20 December 2026, in chat with the directing session, shown each residual's limit in a table and asked "Do you accept the four residuals, RES-140 to RES-143, with you as owner and a review on 19 March 2027, or do you want to discuss them first?": "Yes, accept all four". `docs/security/controls.json` records it.

**Put to Michael: a live probe of the edge** (asked on 20 December 2026; not answered yet, so not built). No CI job builds the web image (only Deploy does), so a probe is more than a small addition. The option, recommended: in the shipped-image job, `scripts/image-check.sh` builds the web image with `infra/deploy/build-image.sh web` (with `API_PUBLIC_ORIGIN=https://portal.localhost`), runs it on the host network with `--add-host api:127.0.0.1` beside the API container it already starts and the three hosts as `*.localhost` names (Caddy signs those with its own authority), and probes with `curl --resolve`: the page headers on `/` and on a 404, a plain 404 for a missing file, `POST /map/v1/open` answered by the API while `/api/session`, `/player/pairing` and `/healthz` on the map host get Caddy's empty 404, and, once the API has stopped, a 502 with a forged `X-Forwarded-For` and a cookie whose line in the edge's log holds no address, header or `sig`. About 60 lines and 3 to 5 minutes more for the job (the image builds the portal, the player and the map page on arm64); no new workflow. The other option: the Caddyfile's text stays the only check in CI, and the probe is a step of the deploy checklist.

**Not run.** The journey's spec through Playwright: the shared media worker on this machine runs with documents off, which the e2e global set-up refuses, and it is not this session's to restart; the End-to-end workflow runs it on the pull request. Its phone half was checked by hand instead, against a real API holding the published shopping centre and a link, through the public build's `vite preview` on `http://localhost:5177` in a 375 × 812 viewport: the title and host, the route (252 m, nine steps), the sentence after the revocation, no policy violation, and each selector the spec uses. Not run either: the integration suite as a whole (the files touched were), Safari and a real phone.

**Left for other steps.** The edge's probe, on Michael's word. T31 with phase 4. Closures, their audit and undo with phase 5, when T29's row loses its "not built" and B27 gains a part.

### 14.16 Phase 2, step 2.8: the review of the whole phase (2026-12-20)

**Review.** Fable 5.2, by reading `main` after steps 2.1 to 2.7 and their follow-ups had merged; it ran nothing. A pass over the joins between the steps, security first, not a second read of every line: each step has its own review (sections 14.9 to 14.15). No Critical or High finding, one Medium, and one question for Michael.

1. Medium: the publish dialog asked for the confirmation of W4 on counts. It showed how many places, levels and paths visitors would see and how many features were hidden, the reachability lines and the warnings, but not which places are public, so a member could not see from it whether a plant room or a security office was among them; section 6.2 and the threat model (T24) say the portal shows the public part before it asks. Michael's word, 20 December 2026: "Yes, fix it". **Fixed:** the dialog lists every public place under its level, with its name and code, above the confirmation (the list was already worked out in the browser for a link's starting places), grouped by the level's reference, so two levels of one name stay apart; component tests hold that the public places are listed and a hidden one is not, for a version this tab checked and for one read from the server. Opus 5.5 reviewed the fix by reading: fit to commit, four Low points. Three were fixed (the grouping by reference, the proof on the server-read path, a sentence of this record); the fourth, that a map of thousands of places renders every one in the list, was eased by grouping once per preview and is otherwise left. The list sits in the dialog, which scrolls, as the warnings do: a list in a scroll box of its own took the keyboard's focus, and the held-save table (FCX-03) rightly counted it as a control that still looked usable while the publish was pending. A second read of that change by the same reviewer: still fit to commit, with one Low point, fixed with a test: the dialog opens with focus on the heading of the preview, not on the confirmation under the list, so a long list is not scrolled past before it was read.
2. A question, **decided by Michael on 25 December 2026 ("Accept all four"): the links keep opening, also during the hold (section 6.3)**. What happens to an organisation's public links when its licence ends? They keep opening: `sec.wayfinding_link_by_token_hash` reads the organisation's wayfinding switch, not its licence, which agrees with the licence's read-only rule, which gates writes only (`docs/licence-phase-1-build-spec.md`, section 6.1; `tests/integration/licence-gate.test.ts` holds that no read is refused), and TINNOX staff can stop the links with the switch. This plan did not say. Recommended then: keep it so, and say so in section 6.3.

**Found sound.**

- The read of a stored version (`GET /api/wayfinding/maps/:id/versions/:versionId/document`, added in step 2.4): the role is decided before any lookup, the read runs under row-level security, and another organisation's id answers as an unknown one.
- A link made while a publish runs: making a link takes the map's share lock and the publish its update lock, so a link cannot be left starting at a place the published public part lacks, and the open never sends a hidden place's reference.
- A deployment with no `MAP_ORIGIN`: the open refuses every request that carries an `Origin`, so a half-configured environment fails closed, and the portal says it has no map address.
- The staff tool's wayfinding switch writes its audit row, `org.feature_set`, on the change's own transaction.
- The portal's preview and the server's publish derive the public part with the same function (`deriveWayfindingPublicMap`).
- The portal's wayfinding pages and the map page write no markup from map text, keep nothing in web storage, and the portal draws a link's code in the browser with nothing fetched.
- The delete and revoke dialogs say that the act is permanent and that printed codes stop working.

**What phase 2 still lacks.** The test site is not deployed (Michael's, from CloudShell; section 14.11 gives the steps), so nothing has run on a real host. The journey passes on an emulated phone in Chromium only: Safari, an iPhone and an Android phone are untried. Open with Michael: a live probe of the built edge image in CI (section 14.15), the production host name (W10), and a lawyer's read of the privacy texts before the first external customer.

### 14.17 Phase 2: the small items the reviews left (2026-12-21)

Asked of Michael on 21 December 2026 ("Fix the small leftover review items in one follow-up pull request?") and done on his word ("Yes, fix them"). Fable 5.2 built it, each change after a test that failed without it; Opus 5.5 reviewed the commit.

**What changed.**

- **The import's picker** (step 2.4, L5 in part). It is emptied after every pick, not only a refused one: a browser sends no change event for a file the picker still holds, so the same file, changed and chosen again, was not read again. The emptied picker reads "No file chosen", so the dialog says "Last chosen:" with the file names, and the picker is described by that line.
- **The address in a link's code dialog** (an observation of step 2.4). "Address" labelled a `code` element, which takes no name. The address and its copy button are now a group with that name.
- **The "what changed" note** (an observation of step 2.4). When the reload after a publish or withdrawal refused as stale failed, the note waited for the next read that succeeded, which could follow something else the member did. A failed reload now says at once that another publish or a withdrawal came first, beside "The map could not be refreshed", and nothing is left to show later.
- **The phone page's tests** (step 2.5, L7 in part). One holds that a closure is opened again at its end time on the phone, without loading the map again; it fails when the page's one-second look is removed. For the other, the listener for a changed address moved from `index.ts` into `startApp` behind a `restart` dependency, and a test holds that the page starts again when the address changes under it.

**Review** (Opus 5.5; it ran the two changed test files). Fit to merge; no Critical, High or Medium finding. Two Lows, both fixed:

1. The emptied picker said "No file chosen" above a line that said "Chosen:". **Fixed:** the line says "Last chosen:", and the picker is described by it.
2. The closure test's check that nothing was fetched could not fail, since the test's page never fetches. **Fixed:** the test counts the loads of the map instead (one), and it uses the test clock, not a wait on the machine's second.

**Left.** The line of `index.ts` that reloads the page has no test of its own (a browser test cannot stand in for a reload). No screen reader has been listened to for the "Last chosen:" line or the named group. Every `startApp` in the phone page's tests leaves its listener and its interval on the window, harmless today.

**Not in this change, and still open** (section 14.16 lists the rest): no tool removes old maps or links; the browser's check runs on the main thread; the counter's write at shutdown and several API processes adding to one count are not tested.

### 14.18 Phase 3, step 3.1, first part: the contracts, migration 0030 and the manifest a push will write (2026-12-21)

**Started** on Michael's word, 21 December 2026: "Yes, start phase 3" (card CMS-117).

**Put to Michael before any code, and his answers** (21 December 2026, in chat with the building session, each shown with its options and a recommendation):

1. How a published map is tied to the push that put it on a screen. The plan described the row and named no migration (section 6.10 had one migration, in phase 2). Options: a new table in migration 0030, or no table, with the download route reading the push's stored manifest. Answer: "New table, migration 0030 (Recommended)".
2. Which manifest version wayfinding items take. Section 6.5 kept 7 for dated events, which have no card and are not built; the rule written for web pages is that the first addition to ship takes the next number. Answer: "Version 7 (Recommended)".
3. Where the directory's walking times and arrows are worked out. Section 6.5 said at push, on the server; section 6.10 says routes are worked out on the phone or the kiosk, with nothing on the server. Answer: "On the screen (Recommended)". A push carries no route, and the server searches no map while a push holds its locks.
4. Migration 0030 must also widen two existing checks, as 0024 did for web pages: the app types on `app` and the manifest versions on `publication`. Answer: "Yes, all in 0030 (Recommended)".

**Built** (Fable 5.2; Opus reviews it). No route reads or writes any of it yet, no allow-list entry, no `// shortcut:`, no residual.

- **Contracts** (`packages/contracts/src/wayfinding-screen.ts`, `manifest.ts`, `app.ts`). The app type `wayfinding`, in `LIBRARY_APP_TYPES` and not in `APP_TYPES`, as a web page's. Its stored settings: `mapId`, `hereRef`, `facingDegrees`, `categories`, `linkId`; never the link's token, which a push reads from the link's row, so a revoked link is found at the push. Manifest version 7: version 6 with the item kind `wayfinding`, which carries `map` (the published version's id, its size and its SHA-256, with no media type: it is JSON and nothing else), `hereRef`, `facingDegrees`, `categories` and `code` (a link's address on an https host with the token in the fragment and nothing else, or null). `parseManifest` reads 7 by default; a caller that reads up to 6, which every released player is, gets `unsupported_version`.
- **Stored records stay at versions 1 to 6.** Letting a device's record hold version 7 is a change of a stored format, which the supervisor's pin (`apps/player-supervisor/src/update/state-level.test.ts`, B19.5) holds to two releases and a new stored-state level. That is step 3.3's, with the player that draws maps; `StoredManifestSchema` therefore lists versions 1 to 6 by name.
- **The browser player** compiles with the new kind and draws nothing new: it reads manifests up to version 6 (`PLAYER_MANIFEST_VERSION`), so none it holds has a map. Its time rules treat a map as an app (no availability window); its presenter throws for one.
- **Migration 0030** (`db/migrations/0030_wayfinding_on_screens.sql`): `app_type_known` with `wayfinding`; `publication_manifest_shape` with 7; and `publication_map_asset` (publication, position, organisation, map version), with `publication_asset`'s rules: a row only in the transaction that created its publication and only where the manifest has a wayfinding item that names that version; immutable for every role; forced row-level security with the tenant policy; SELECT and INSERT for `tinnox_app`, nothing for `tinnox_definer`, no `sec.*` function. Its guard goes one step further than `publication_asset`'s: the item's size and hash must be the stored public document's, so a manifest can never promise a player other bytes than the route will serve, and a draft, which has no public document, gets no row. The key to the version keeps a version that a screen still shows from being removed by a later tool. The app's map and link are named inside its settings with no foreign key, because a map is deleted and a link revoked by a mark, which a key would not refuse; the API checks both at save and at every push (second part).
- **Planning code** (`packages/domain`), added once the full integration run showed it was needed here: the backup check wants a restore case for every manifest version the contracts define, built by `buildManifest`. A resolved map item is the contract's own item (`ResolvedWayfindingItem`); `manifestVersionFor` gives 7 exactly when a draft holds one; `buildManifest` copies it field by field; `firstDraftManifestDifference` compares its app, time, map (version, size, hash), place, direction, categories in their order and code, so a push is offered when any of them changed. No playlist rule resolves a Wayfinding app into such an item yet: that is the second part.
- **A route's ability, and the refusal.** `CapabilityProfile` gains `wayfinding` (true for the browser route, which says what the route can carry, not which build a screen runs), and the publish codes gain `wayfinding_not_enabled`, with the portal's plain sentence for it (`apps/portal/src/lib/screenStatusPush.ts`). A route without maps is refused one by construction, as a route without web pages is refused a web item.
- **The backup check** (`scripts/backup-restore-check.sh`, control B13): a map item has no stored file, so after a restore the script holds the size and hash frozen in each manifest to the restored map document's own bytes, and counts `publication_map_asset` rows whose version is gone. `tests/integration/backup-restore-check.test.ts` has the version 7 case (a map between an app and an image) and three cases that must fail (another hash, another size, another version), with a mutation of the script recorded for them.
- **Tests.** `packages/domain/src/wayfinding-screen.test.ts` (version 7 chosen and written, each compared field, the route's refusal). `packages/contracts/src/manifest-v7.test.ts` (the three shapes, version 6 closed to the item, each field's limits, the code's address form, the helpers, the app type). `packages/db/test/migration-0030.integration.test.ts` upgrades a database at 0029 seeded by every level: the level before refuses a Wayfinding app and a version 7 manifest; no app, publication or asset row changes; the table is closed as its twin is; and, as the runtime role, the guard takes the row a wayfinding item names and refuses another version, another position, an item of another kind, other bytes or another hash, a draft, a row after the publication's transaction, another organisation's version and a row in another organisation's name; no role changes or removes a row; a version a publication names cannot be deleted. With the size and hash test removed from the guard by hand, two of those tests fail (checked, restored). `seed-0030.ts` plants a Wayfinding app, its playlist and a version 7 publication with its map row for later upgrade tests; the grant snapshot, the constraint register, the table lists and the chain test have the new table.

**Checked.** Every unit test (two that time real work, a downloader test and the release signing test, failed once in the full parallel run and pass alone; neither reads this change), the whole integration suite in a database of the session's own, the type check, lint, formatting, and `check:docs`, `check:migrations`, `check:controls`, `check:shortcuts`. Mutations run and recorded again because a test they name changed: `layout-zone-playlist-key-without-org` and `tenant-policy-open`; new: `backup-map-bytes-unchecked`. Not passing here, and not from this change: the media worker's integration tests, which need a worker image as new as the branch and the sample files (`npm run fixtures`); CI runs them. The end-to-end suite was not run: no route and no page changed.

**Review.** Opus 5.5, by reading the working tree before it was committed; it ran the contracts' tests, the players' unit tests, the type check, lint and the four document checks, and no integration test. Not fit to merge as it stood: one High, one Medium, one Low and four observations, all taken.

1. High: `tests/integration/cross-org.test.ts` lists every table `tinnox_app` may read from the catalogue and expects a row of each organisation in each; the new table had none there, so the test would fail. The record above had said the API's integration tests were not run because no route changed, but that test judges tables, not routes. Fixed: the test plants, in each organisation, a version 7 publication with its map row, as the catalogue test does, and the whole integration suite was then run. That run found two more of the same kind, which the review had not: the register of CHECK constraints (`tests/integration/twins-registers.ts`) lacked the new table's position check, and the backup check had no case for version 7, which brought the planning code and the script's map check into this part (above).
2. Medium: the item's `code` took an https host only, but a development or test stack's map host is `http://localhost` with a port (`MAP_ORIGIN`; the API refuses http in production only). The push of the second part would have failed its own manifest check there. Fixed: http is taken for this machine alone, with cases for each form and for hosts that only look local (the forms were narrowed by the second review, below).
3. Low: no test stood in the way of the guard's `IS NOT TRUE` becoming a plain `NOT`: an item with no kind and the right map would then pass. Fixed: that case is tested.
4. Observations, each taken: the negative position's refusal is pinned to the CHECK that makes it (a negative index reads the last item, so the guard alone would take it); the level's seeder named a link and wrote no code, which no push would, so it names none; the migration's header says that the tenant policy and the two composite keys already hold what the guard's own `org_id` tests repeat; and the tenant-rows test of `rls.integration.test.ts` has no row of the new table, which the catalogue test and the migration's own test cover.

Found sound by the review: the guard line by line against `publication_asset_guard` (every refusing comparison NULL-safe; a size written as a string, an upper-case hash, a draft, another organisation's version and a row inside a savepoint all refused); the table's keys, policy, triggers and grants; the `-- Locks:` line; version 6 closed to the item and a released player never handed version 7; the edits to older tests as honest updates. Not verified by it: anything that needs a database, and that `TRUNCATE publication CASCADE` in `scripts/backup-restore-check.sh` still reports `publication`'s own trigger first now that it cascades to one more table.

**Second review, of what was added after the first** (Opus 5.5, by reading the two commits; it ran the unit tests of the contracts, the planning code, the routes and the portal's wording, the type check, lint and the four document checks, and no integration test). Fit to open as a pull request: no Critical, High or Medium; three Lows, all fixed, and observations for the later steps, which are in the two lists below.

1. Low: no test reached the push comparison's own test of the kind for a map (a map and a media item that changed places); with it removed the comparison would have thrown. Fixed: both directions are tested.
2. Low: the browser route's profile gained `wayfinding` and kept version 3, against the rule that the version says the profile changed. Fixed: version 4, with its test's pin, the route's comment and the protocol document's sentence.
3. Low: the item's `code` took forms the API's `MAP_ORIGIN` does not (a name under `.localhost` over http, a host of dots or hyphens, a port starting with a zero) and refused one it does (`http://[::1]`). Not a hole, since the server writes the value; fixed so the two agree: host labels, a port with no leading zero, http for `localhost`, `127.0.0.1` and `[::1]` only.

Found sound by it: version 7 chosen exactly when a draft holds a map; `buildManifest` unable to put a map below version 7; every field of the item compared; the new publish code needing nothing else (the audit detail's reasons are an open list, and no database check or twin lists publish codes); `wayfinding: true` on the browser route by the reasoning `webPages: true` had; the backup script's map check casting nothing, so it counts a failure and cannot abort.

**Left for the second part of step 3.1.** The routes that create and edit a Wayfinding app (with the checks of its map, place and link, the roles, the audit rows and the cross-organisation cases); the push: the playlist rule that resolves the app into the item (the pinned version, the link's address), the map row written with the publication, and the reasons a push is refused (wayfinding switched off, the map deleted or with no published version, the place not in the public part, the link revoked or of another map); the player's two file routes serving the public document. Also, from the second review: `manifestAssetIds` gives a map no download address and `manifestStorageBytes` leaves its bytes out; whether a route's `maxAssetBytes` judges a map's size or the format's own limit stands in; whether maps, like web pages, may play in one zone of a layout only (the plan does not say; Michael's, with a recommendation); a generator of maps for the property test, whose new entries apply to no draft until then; and the bare version 7 manifest that `tests/integration/cross-org.test.ts` plants by hand, which a real push should replace. Then steps 3.2 to 3.5.

**Left for step 3.3.** Stored-state level 3 and its two device releases; the player reading version 7 and downloading the map; whether a push judges a screen's reported player build (section 6.5, "Which players"). Also, from the second review: play records of a map (`apps/api/src/player-plays.ts` has no `wayfinding` item and reads zones for versions 5 and 6 only; `apps/api/src/routes/reports.ts` names a deleted Wayfinding app as an app); the browser player's `scheduleOf`, which gives none for a version 7 schedule; and its download, storage and hash sets, built from `manifestItemFiles`, which leave the map out.

### 14.19 Phase 3, step 3.1, second part, first slice: the Wayfinding app's routes (2026-12-21)

**Built** on the branch of section 14.18 (Fable 5.2; the test registers by Opus 5.5 to a written brief, read by Fable). No migration, grant, allow-list entry, `// shortcut:` or residual.

- **Five routes** (`apps/api/src/routes/wayfinding-apps.ts`): `GET` and `POST /api/wayfinding/apps`, and `GET`, `PATCH`, `DELETE /api/wayfinding/apps/:id`. Reading needs `org.read`; create and edit `content.write`; delete `content.delete`, as a web page's. The licence rule is `active` for create and edit and `always` for the delete, a removal.
- **What the app may name**, judged at create and at every edit, as the edit leaves it: a map of the organisation that is not deleted and has a published version; a place of that version's public part, found by key and stored as the document spells it, so no reference of a place hidden at that moment is stored for a screen; a link of that map that is not revoked, or none. A later publish, withdrawal, deletion or revocation leaves a stored app as it is: the push judges all three again (next slice), and until it does nothing puts an app on a screen. The map is locked FOR SHARE as making a link locks it, so a publish or a deletion waits. Each failure is one 400 with one sentence for its field, whether the id was never issued, is another organisation's or is the caller's own and unfit (DEC-35). An edit of the name alone also finds a link revoked since the app was saved.
- **The switch** (W16): create and edit answer 409 while wayfinding is off, before anything is looked up, the same for every id; the list, the read and the delete still answer.
- **The link's token** is never read by these routes and is in none of their answers or audit rows. The audit rows are `app.create`, `app.update` and `app.delete` with `{ type: 'wayfinding' }` or the names of the fields that changed.
- **A fix this needed.** The Apps routes and the playlist routes told a built-in app by `a.type <> 'web'` (`IS_BUILT_IN_APP`), which would have taken a Wayfinding app for one. Its settings are not a built-in app's, so one such row would have made the organisation's whole Apps list, and the read and the edit of that row through `/api/apps`, answer 500, and `DELETE /api/apps/:id` would have deleted it. It is now a positive test over the built-in types, held to `APP_TYPES` by a unit test.
- **Tests.** `apps/api/test/wayfinding-apps.integration.test.ts`: the routes and each refusal with its exact answer, the edit rules, the audit rows, the delete rule, the switch, and that the Apps and web page routes never see the row nor these routes theirs. The five routes are in every hand-written register that lists the web page routes: the route list and its role and licence rules, the roles matrix, the licence gate, the cross-organisation probes (the row in the path, and another organisation's map and link in a body), the audit-failure cases and both commit-outcome tables.

**Review.** Opus 5.5, by reading the working tree; it ran the type check, lint, the API's and the contracts' unit tests and two document checks, and no integration test. Fit to commit: no Critical, High or Medium. Three Lows and five observations.

1. Low: this record described the old `IS_BUILT_IN_APP` fault wrongly (it said the row would have been listed and rewritten; it would have made the list answer 500 and been deletable). Corrected above.
2. Low: no test holds the FOR SHARE lock on the map against a publish, a withdrawal or a deletion that runs meanwhile; without the lock every test still passes. Not fixed here: the link route's same lock has no test either, and the push's own check of the place is the control that a screen relies on. Left on record for the push's slice, with a race case in `apps/api/test/races.integration.test.ts` as the way to hold it.
3. Low: behaviours with no test. Added: an edit of the name or the description alone refused once the map was withdrawn or deleted; a null description clears it; a move to another map with that map's own link; ids sent in capitals stored in lower case. Not added: the list leaving out a row whose stored settings no longer parse, and the answer to a playlist that takes the app between a delete's check and its DELETE, which needs a playlist route that takes one.

Observations taken: the place's reference is now stored as the published document spells it, not as typed, so the renderer finds "You are here" letter for letter; the route's header says only what this slice does and what waits for the push. Observations left: a playlist item that names a Wayfinding app makes the playlist's read answer 500 today, which only a row planted by hand can cause and the next slice must close in the change that lets a playlist take one; while an app's map is withdrawn or deleted even its description cannot be edited, which the portal's wording should say (step 3.4).

**Not yet possible, by design of the slices.** No playlist route takes a Wayfinding app yet, so the delete rule's "in use" case and the commit-outcome cases plant or avoid a playlist item by hand; the next slice replaces them with real ones.

**Checked.** The seven integration files that hold these registers and the routes' own, the API's and the contracts' unit tests, the type check, lint, formatting, `check:docs`, `check:shortcuts`. `check:controls` names eleven mutations whose tests gained cases; they are run and recorded again once the slice is committed, which the mutation tool requires.

**Left for the next slices.** Playlists that take a Wayfinding app; the push (the playlist rule, the item, the map row, the refusals); the player's two file routes; then the items sections 14.18 lists.

### 14.20 Phase 3, step 3.1, second part, second slice: the push and the player's file routes (2026-12-22)

**Decided by Michael**, 22 December 2026, asked with both options and a recommendation: maps may play in one zone of a layout only, as web pages ("One zone only (Recommended)"). The plan had not said.

**Built** (Fable 5.2; the portal's part by Sonnet 5.5 to a written brief, read by Fable). No migration, grant, allow-list entry, `// shortcut:` or residual.

- **A playlist takes a Wayfinding app** as it takes a web page: sent as an app item, read back as an item with the app under `wayfindingApp` (`PlaylistWayfindingItemDtoSchema`), and named `wayfinding` among a playlist's kinds. While wayfinding is switched off a save may keep, move, retime or remove a map and may not add one, and a playlist that holds one cannot be copied, as for web pages under their switches.
- **The push judges the app again** (`apps/api/src/wayfinding-app-records.ts`), as the app's own routes judge it at a save, and gives the planning code either what to write or the first reason it cannot: the switch (`wayfinding_not_enabled`); the map deleted or with nothing published (`wayfinding_map_unavailable`); the place not in the published public part (`wayfinding_place_hidden`), so a place hidden by a later publish never reaches a screen; the link revoked, of another map, or an environment with no map host (`wayfinding_link_unavailable`). No message names the place, the map, the link or the token. At a push or a publish the map and the link are locked FOR SHARE until the transaction ends, as the app's rows are, so a publish, a withdrawal, a deletion or a revocation waits and the version pinned and the link shown are the ones that held.
- **The item** is the app's place as the document spells it, its direction and categories, the pinned version's id, size and SHA-256, and the link's address on the map host, which carries the link's token. The token is read only by the loader and goes into the manifest; it is in no log line, audit row, issue or playlist answer. The publish route returns the manifest it wrote to the operator, token included, as it returns every manifest; that gives a member nothing new, since the link routes already show a link's token to every member who can read content. The publication gets one `publication_map_asset` row per map item, at the item's position, which migration 0030's guard holds to the manifest and the stored document.
- **One zone** (`wayfinding_in_two_zones`). The code's first name was 32 characters long, which the audit row scan takes for a token in a refused publication's `reasons`; it was renamed, and a unit test now holds every publish code under that length.
- **The player's file routes.** `POST /player/media-urls` signs an address for a map by its version's id when the display's current publication names it; `GET /player/media/:assetId` serves the public document under the same four checks as a media file, as JSON that is never sniffed, never a document in a browser and always a download. The response register says so (`ROUTE_RESPONSE_SCHEMAS`: bytes, or a format 2 map).
- **The portal** shows and keeps a map item in the playlist editor and on the screen page (`apps/portal/src/lib/playlistDraft.ts`, `SequenceTile.tsx`, `screenDetail.ts`): its name and "Map", its time, move and remove. Nothing adds one yet: that is step 3.4, with the app's own pages.
- **Tests.** `apps/api/test/wayfinding-push.integration.test.ts`: the manifest, the map row, the download with its headers, size and hash, the public part only, another organisation's player refused with the answer of a file never issued, each refusal through publish, the plan and the push, the pinned version across a later publish, one zone, and the token in no audit row or log line. `packages/domain/src/wayfinding-screen.test.ts`: the playlist rule and the one-zone rule. The delete rule of the app's routes now uses a real playlist. The portal's unit and component tests for a map item.

**Review.** Opus 5.5, by reading the working tree; it ran the type check, lint, the unit tests of the planning code, the contracts, the API and the portal's library, and three document checks; no integration or browser test. Fit to commit: no Critical, High or Medium; five Lows, all taken, and observations.

1. Low: the loader took a plain `lock: boolean`, so a later caller inside a read could have asked for a row lock and failed at run time. Fixed: it is generic over the transaction as the other loaders are (`LockOn<T>`), and the read-only guard's type test names it.
2. Low: the map's file route read the whole document (up to 8 MiB) before it looked at `If-None-Match`. Fixed: the hash is read first and a cached copy is answered 304 without the document. A HEAD still reads it: no player sends one for a map, the route's rate limit bounds it, and the response check takes no JSON answer without a body.
3. Low: the public document was parsed once per place an app stands at, on every push plan, which a Viewer may load. Fixed: one read per map version returns every place needed.
4. Low: behaviours with no test. Added: a link of another map and an environment with no map host at the push; the same map twice in a playlist and a map in a schedule (one row per item); another screen of the same organisation refused this screen's map by both file routes; HEAD and Range on a map. Not added: settings that name another organisation's map or link, which every statement's `org_id = app_org_id()` already answers as missing; and the lock races, below.
5. Low: wording. This record said the token goes "nowhere else" and "one row per map" (corrected above); the protocol document's header list lacked `Cross-Origin-Resource-Policy` and `Content-Length` (added); and four items section 14.18 left for this part were neither done nor carried forward (now under "Left").

Observations taken: the map tile's icon is decoration, as an app's and a web page's, so a screen reader hears "Map" once. Left: a playlist that holds only a map shows no kind in the portal's playlist list, as one that holds only a web page does (step 3.4); a map version that an earlier publication names stays downloadable by its signed address after a withdrawal, as a media file does, so withdrawing a map takes it off a screen only at the next push, which the portal's wording should say (step 3.4).

**Not held by a test, on record.** The FOR SHARE locks of the loader and of the app's save against a publish, a withdrawal, a deletion or a revocation running at the same moment (section 14.19): a race case is still to write. A playlist save loads and judges a Wayfinding app as a push does, which parses the map's public document once per save; cheap for a map of ordinary size, and a place to look if a save of a playlist with a very large map is slow.

**Left.** Step 3.3: the player that reads version 7, downloads the map and draws it, with stored-state level 3; play records of a map. Step 3.4: the app's pages in the portal, adding a map from the library, the "older map on N screens" notice. A control for maps on screens in the control matrix, with its mutations, as step 2.7 did for phase 2; the hand-planted version 7 manifest of `tests/integration/cross-org.test.ts`, which a real push can now replace. From section 14.18, still open: `manifestAssetIds` and `manifestStorageBytes` leave a map out (only tests use them today; step 3.3's player needs them); whether a route's `maxAssetBytes` judges a map's size or the format's own limit stands in; a generator of maps for the planning code's property test.

### 14.21 Phase 3, step 3.2: the screen's drawing and the portal preview (2026-12-22)

**Built** (Opus 5.5; Fable reviews it, on how map text reaches the page). No migration, grant, allow-list entry, `// shortcut:`, residual or new dependency, and no change to manifest version 7.

**Stopped once, before any code.** The brief had the renderer check the document and run the route finder itself. `packages/app-render` may import contracts only (`eslint.config.js`, `IMPORT_LAYERS`), and section 6.9 says it stays so and "is handed the route to draw". The directing session answered from the plan (22 December 2026; not a new decision of Michael's): keep the rule, work the screen out in `packages/domain`, and put the type the two share in `packages/contracts`.

- **What a screen shows, worked out** (`packages/domain/src/wayfinding-screen-v2.ts`, `prepareWayfindingScreenV2(document, settings)`). It takes the parsed public document and the item's `hereRef`, `facingDegrees`, `categories` and `code`, checks the document with `checkWayfindingMapV2`, builds the graph and finds each directory row's routes with `findWayfindingRouteV2`, one walking and one step-free search a row. It returns plain data or `{ ok: false, reason }`, and never throws: a document the checker refuses, a document that holds anything hidden (a screen is given the public part only, so it is refused, not filtered), a `hereRef` no place has (looked up by `wayfindingRefKey`), or any throw inside. Positions are projected once into metres about the map's centre with the checker's own projection (`wayfinding-metres.ts`), so the renderer only turns and scales.
- **The shared type** (`packages/contracts/src/wayfinding-screen-view.ts`): `WayfindingScreen` (the view or a failure), `WayfindingScreenView` (the levels with their outline, areas, paths and places; the "You are here" place; the directory rows; the code) and `WayfindingScreenRoute` (one line per level, for phase 4). Plain data, no functions, and only what is drawn: no part of the map format is copied into it.
- **The drawing** (`packages/app-render/src/wayfinding.ts`, `renderWayfinding(screen, env, show)`). The map is SVG built with DOM calls: the level's outline, its areas filled by kind or by category, its paths faintly, one symbol for each kind of place with its name beside it, the "You are here" mark with a wedge pointing to the top, the level's name, and a route when one is given. Every point is turned in code by the viewer's direction, so what is ahead is at the top and no text is inside a transform. The directory is an HTML panel beside the map (landscape) or below it (portrait): a heading for each group (a category with its swatch and its name, or a kind of place with its symbol and its name), then a row for each place with its name, its level, the walking time and an arrow, and the step-free time when it differs. It pages through itself. The code is drawn with `qrPath`, black on white with its quiet zone, as the QR app draws it. `show.level` and `show.route` take a level to show and a route to draw; an unknown level shows the level of "You are here".
- **Map text.** Every string of the map reaches the page by `textContent` only, each name in an element of its own: never markup, an attribute name, an id, a URL or a CSS value. Directory names and the level's name carry `dir="auto"` and `unicode-bidi: isolate`, so a name cannot reorder the time or the level beside it; each map label is an SVG `text` of its own. Names are cut in code (24 characters on the map, 40 in the directory and the level's name) and clipped by their box beyond that. The format's text rules already refuse direction controls in names (`labelSchema`), so this is the second layer for T28. The code is a QR code and nothing else: no link, no address in the text, no request.
- **The portal preview** (`apps/portal/src/features/wayfinding/WayfindingScreenPreview.tsx`): the domain module, then the renderer, as `AppPreview` does for the built-in apps. It takes the document from its caller and fetches nothing. No page, route or API call: where it is shown is step 3.4's.
- **Checks widened.** The package's build check (`packages/app-render/src/build-checks.test.ts`, B9.2) reads every source of the package, so it covers the new file, and now also refuses `DOMParser`, `createContextualFragment`, `href` and the three web storage names; the mutation `app-render-inner-html` is recorded again because that test changed. The component project runs `packages/app-render/src/**/*.browser.test.ts` (`scripts/lib/vitest-projects.ts`). The floors of `tests/test-counts.json` rise by the tests added. `FONT` is exported from `render.ts` for the new file, which also uses the package's DOM helpers (`dom.ts`); its `setPage` (the portal's page control for the Directory app) does nothing, since the screen's directory pages itself.

**Choices the plan left open** (Michael may overrule each):

1. What the directory lists: decided by Michael after the review (22 December 2026, asked because a map with no shop categories would have shown an empty directory: "Every named place (Recommended)"). First the places whose own `category` is among the chosen ones (all categories when the list is empty); the `categories` setting narrows this part only. Then every other named place a visitor looks for, under its kind (`WAYFINDING_SCREEN_KIND_ORDER`; since step 5.5 the emergency places come before all of this, section 14.45): information, toilets, accessible toilets, first aid, defibrillators, entrances, gates, rooms, offices, libraries, food, cafés, shops, kiosks, ATMs, assembly points, accessible parking, parking, docks, weighbridges. Lifts, stairs and escalators are left out (a route goes by them, and the map shows them), and so is the place the screen stands at. A row now carries its `kind`, and its `category` is null under a kind. Left as it is: a shop with no category of its own is listed under Shops. The phone page's rule that such a shop takes the category of the area it stands in lives only in `apps/wayfinding-web/src/core/places.ts`, so it is not copied here; moving it into `packages/domain` would let the screen and the phone agree.
2. Order: the categories in the format's order, then the kinds in the order above, each by name. At most 120 rows (`WAYFINDING_SCREEN_DIRECTORY_MAX`); the rest are counted ("7 more places on the map on your phone"). On this machine the invented shopping centre (59 rows, 118 searches) takes 12 to 30 ms; the Pi 5 is not measured.
3. Times are whole minutes, at least one, rounded to the nearest. The step-free time is shown when its minutes differ; "No step-free route" when there is none; "No route" when no walking route exists, with no arrow.
4. The arrow is the way the walking route sets off: the bearing from its start to the point 10 m along its first leg, relative to the viewer, to the nearest 45 degrees, given as a picture and as words for the preview (`aria-label`). No arrow when the route sets off by a change of level where the screen stands.
5. Sizes, in hundredths of the screen's short side: map labels 2.6, "You are here" 3.4, the level's name 4.5, directory names 3.2, the line under a name 2.4, category headings 2.8. On a 1920 by 1080 screen a directory name is 35 px. Landscape when the width is at least 1.15 times the height: the map takes 62% of the width; portrait: 58% of the height.
6. Paging: a page stays up 3 s and 1.2 s more for each row on it (a page of six rows, 10.2 s), with a 0.4 s fade of opacity, none under reduced motion. On the invented map that is 9 or 10 pages in landscape and 15 in portrait.
7. Symbols: a letter or sign in a circle or a square, white on dark blue (facilities), dark green (safety) or near black (the rest), each pair unlike any other; rooms and shops are a small plain circle and square. Pictograms would read better and are a design job for later; `♿` and `⇅` need a font that has them on the device, which step 3.5 should look at.
8. Colours: the category fills are the phone page's light palette, copied with its source named, so a shop is the same colour on both; the directory is white on dark blue; text on the map has a white halo. Categories are always named beside their swatch, and kinds beside their symbol.
9. A label that would cover another or a symbol is left out (its symbol stays); "You are here" is always drawn.

**Tests.** `packages/domain/src/wayfinding-screen-v2.test.ts` (18): an invented two-level building whose times were worked out by hand from the route finder's constants, each row's level, minutes, step-free minutes and arrow, facing north, east, 100 and 200 degrees, the no-route and no-step-free rows, the category filter, the places with no category under their kinds, the same building with no category at all (every row under its kind, with its time and arrow), lifts left out, the row limit, "You are here" by key, the metres, and each refusal (not a map, an unknown place, a hidden feature, a getter that throws, 20,001 features refused within 2 s), and the join with the publish: the invented shopping centre (`apps/wayfinding-web/dev-map-v2/shopping-centre.json`) is refused as `not_public` as it stands, with its hidden features, and shown once `deriveWayfindingPublicMap` has made its public part and it has gone through JSON. Three of them were seen to fail with the code changed by hand (the arrow's sign, the step-free profile, the hidden-feature refusal). `packages/app-render/src/wayfinding.browser.test.ts` (27, in Chromium), from a view written by hand: the map turned for north and for east, no text under a transform, the level shown and another asked for, the route, a symbol for each kind and no two alike, each row's level, time, arrow and step-free text, the no-route rows, the category headings with their swatches, the kind headings with their symbols, a kind, an area kind and a category outside their lists drawn with a plain default, a code too long for a QR code drawn as the plain state, the paging and its pace, reduced motion, the empty directory, the code present and absent with no link anywhere, the "cannot be shown" state, and names that are markup, carry a direction override or run to 400 characters. `apps/portal/src/features/wayfinding/WayfindingScreenPreview.test.tsx` (3).

**Checked.** The unit tests of contracts, domain, app-render and scripts; the component tests of the two new files (three runs); the type check; lint and formatting of every changed file; `check:docs`, `check:controls` (after the mutation was recorded again), `check:shortcuts`. The drawing was looked at in screenshots of the invented shopping centre at 1920 by 1080 (facing north and east) and 1080 by 1920 (facing 200 degrees). Not run: the integration and end-to-end suites (nothing here touches the database, the API or a page). Not verified: speed and legibility on the Raspberry Pi 5 at distance, and the device's fonts (step 3.5).

**Left for step 3.3.** The player reads version 7, downloads and checks the map, holds the bytes limit before `JSON.parse`, calls `prepareWayfindingScreenV2` once per map (not per page or per resize) and hands the result to `renderWayfinding`. **For step 3.4.** Where the preview is shown, with a text description beside it (the preview is `aria-hidden`, like `AppPreview`), and the published version's document read for it. **For phase 4.** A function in `packages/domain` that turns a `WayfindingRouteV2` into a `WayfindingScreenRoute` in the same metres; the level picker and the steps beside the map; drawing the route along its way.

**After the review** (same day, on the pull request). The renderer fails closed on its own faults: a throw while it builds (a code too long for a QR code) or while it lays out draws the plain "This map cannot be shown." and resolves `ready`. Before, such a throw reached the caller or left `ready` pending under half a screen. The tables keyed by the view's kinds and categories are read by own property (`lookup`), with a plain symbol, fill and name for anything else; `AREA_FILLS['constructor']` had been a function. The test of the publish-to-screen join and the directory of every named place are above.

**Review.** Fable 5.2, by reading the pull request; it ran nothing. No Critical, High or Medium on how map text reaches the page. Found sound: every string of the view reaches the page through `textContent` only; no attribute, id, URL or CSS value is made from map text; `d` and `points` are numbers; `dataset` and `aria-label` values are constants; the code goes to `qrPath` and nowhere else; the domain module checks the document first, refuses anything not public, bounds the directory and never throws; the widened build check; and tests of markup, a direction override and a very long name that can fail. One decision of Michael's was built after the review (what the directory lists, choice 1). Three Lows were fixed (paragraph above): the renderer's own faults fail closed; its tables are read by own property; the join between the publish and the screen is tested. Three observations are left for later steps: the SVG label of a right-to-left name anchors on the wrong side of its symbol (cosmetic); `prepareWayfindingScreenV2` runs on the main thread, so step 3.3 calls it once per map and measures it on the Pi; a level with thousands of places makes thousands of SVG nodes, which step 3.5 measures.

### 14.22 Phase 3, step 3.3: the player that reads manifest version 7, and the first device release of stored-state level 3 (2026-12-22)

**Built** (Opus 5.5; Fable reviews it, on the device's download path). No migration, grant, residual, allow-list entry, `// shortcut:` or new dependency; no change to what manifest version 7 accepts, to the push, to the app's routes, to the renderer or to a release workflow. No release was cut, signed or numbered: the player's code still names its release 0.9.0.

- **The file list carries a map** (`packages/contracts/src/manifest.ts`): `manifestItemDownloads(item)` gives the files a player downloads, stores, checks and counts for an item: `manifestItemFiles` (a media item's file, a web item's fallback image) and, for a wayfinding item, its map as a `MapFile` (`assetId`, `bytes`, `sha256`, and the type `application/json`, `MAP_FILE_MEDIA_TYPE`). `PlayerFile` is the union and `isMapFile` tells them apart. `manifestItemFiles` and `ManifestFile` are unchanged: the manifest's own check of repeated assets reads them, so widening them would have changed what version 7 accepts. `manifestAssetIds` and `manifestStorageBytes` (`packages/domain`) now name and count the map too.
- **The browser player reads version 7** (`PLAYER_MANIFEST_VERSION`, `apps/player-web/src/core/staging.ts`). Its download, storage, garbage and in-use sets (`uniqueAssets`, `manifestHashes`, the zones' `inUse`) are built from `manifestItemDownloads`, so a map is asked for with the publication's other files, downloaded by the same two routes from the API origin, checked for size as it arrives and for SHA-256 before it is kept, counted in the room an update needs, kept offline and after a restart, and removed when no active or staging publication names it. `scheduleOf` gives a version 7 manifest's schedule (it gave none). Nothing else in the player named version 6: the playlists and zones of version 7 already came from the contracts.
- **A map's probe** (`checkStoredMap` in `staging.ts`): in place of the decode probe, the stored document is read back, its size and SHA-256 checked again, and parsed as JSON; one that is not JSON fails the update as `decode_failed`, as a picture that does not decode does, and is removed so it is never kept as good. The previous publication plays on.
- **Drawing** (`apps/player-web/src/core/maps.ts`, `apps/player-web/src/ui/presenter.ts`). `readStoredMap` reads the stored bytes, refuses a size other than the manifest's or over `maxDocumentBytes` and a SHA-256 other than the map's (a card or a cache can change under a file), and only then parses. `MapScreens`, one for a session and shared by its zones, works each map out once per map and item settings with `prepareWayfindingScreenV2` and keeps the last eight; a read that fails is not kept, so the next turn reads again. The presenter draws the result with `renderWayfinding` as an app layer, at each turn.
- **The map is read whole into memory, never as a blob.** On the device, Chromium with its profile in RAM failed to read a blob of 16 MiB from a response, and one of 8 MiB, the format's limit, was never tried (`infra/player-image/README.md` 17.5); bytes read with `arrayBuffer()` do not go through blob storage. So the stores gain `getBytes(sha256, maxBytes)` (`PlayerAssetStore`): Cache Storage reads the response's bytes; the device reads the asset interface's `read` route with the local header (`LocalTransport.readInMemory`), never the media element's address. The read has its limit, the map's `bytes` (itself at most `maxDocumentBytes`): a stored file whose recorded size (Cache Storage's `x-asset-bytes`) or announced size (the supervisor's `Content-Length`) is larger, missing or unreadable is refused as `storage_error` before its body is read, so a manifest that named a large media file's hash as a map would not make the page read it in (fixed after the review). `apps/player-web/src/platform/no-playback-blob.test.ts` is unchanged and still passes: no new code reads a blob.
- **A map that cannot be shown** draws the renderer's plain state, "This map cannot be shown.", for the item's time, as a stand-in (`ShownItem.substitute`): the turn neither fails nor ends early, the other zones go on, and no play record says the map was shown. That covers a document the checker refuses, one with a hidden feature, a place the map lacks, a file missing or changed in the store, and a read that has not answered in 15 s. The 15 s bound the read, not the preparation: `prepareWayfindingScreenV2` runs synchronously, and what bounds it is the checker's budget of work and the directory's row limit (`WAYFINDING_SCREEN_DIRECTORY_MAX`), not a timer.
- **A Directory app** in a version 7 manifest is drawn by `renderApp`, as before; it needed nothing new. `DIRECTORY_APPS_ENABLED` was not touched, nor card CMS-146.
- **The Linux device, first release of level 3** (`apps/player-supervisor`). `StoredManifestSchema` reads version 7, so the state file's records may hold it. `STATE_READS` is `[1, 2, 3]` and `STATE_WRITES` stays 2, with the pins of `state-level-pins/writes-2-reads-1-2-3/`: against level 2's folder they differ only by the version 7 manifest in the records' schema, its probes (three fixtures and two near misses, one for each refinement version 7 adds: a category listed twice, a directory with no text column) and `<sha256>.json` in the media layout. `DEVICE_STORED_MANIFEST_VERSION` stays 6: the state routes refuse to write a version 7 record and the device player reports version 7 as `manifest_unsupported_version`, keeping its content. The media store knows the map as one more kind of file: `application/json` among `ASSET_MEDIA_TYPES` (`packages/player-state/src/asset-routes.ts`), kept as `<sha256>.json`; it reads, lists, serves and deletes one, and refuses to write one (`invalid_request`, whole or in parts) until the level it writes is 3 (`writableType` in `file-asset-store.ts`, from `STATE_WRITES`; `MediaDirectory.open` takes `stateWrites` so the tests show both levels). The page's download of a map to the supervisor is the download of any file (`DeviceAssetStore.receive`, in parts), so the second release only raises the two numbers. The decide step's tests of a release the running one cannot read moved up one level (`reads [3, 4], writes 4`; a recorded level of 4), as CMS-18 moved them.
- **Play records** (`apps/api/src/player-plays.ts`): a map is read from the stored manifest as its Wayfinding app (`app_id`; no media id), and the zone of a version 7 manifest with a layout is the run its index lies in, as for versions 5 and 6. The map version, the place and the code are never read. `apps/api/src/routes/reports.ts` needed no change: a Wayfinding app is an app row, so the report names a map by the app's name, and a deleted one as "Deleted app" (question 1 below, decided by Michael: as an app).
- **Documents.** `docs/player-protocol-v1.md` (which players read version 7, the map as a file, drawing, the code, play records, the probe of section 7, the version rule), `docs/linux-player-update-design.md` 7.3 (level 3), and the two READMEs.

**Choices the plan left open** (Michael may overrule each):

1. How the file list carries a map: a separate helper, `manifestItemDownloads`, over a new type `MapFile` with the type `application/json` (above). Changing `manifestItemFiles` or `ManifestFile` would have changed the manifest's check of repeated assets.
2. Where the preparation runs: on the page's main thread, at the map's first turn while the item before it is still on screen, once per map and settings for the session. Measured in Chromium on this Mac with the invented shopping centre's public part (103 KB, 119 directory rows, 238 route searches): 29.5 ms the first time, 10 to 12 ms after (JSON parse 0.2 ms; the first draw 9 ms). Once per map, that does not stall another zone's playback in any way a viewer would see: a video's decoding and compositing are off the main thread, and an app in another zone may skip one frame. Not moved to a Worker, which would need a second bundle entry; the player's Content-Security-Policy already allows one (`worker-src 'self'`, `apps/player-web/index.html`). Not measured on the Pi 5 (step 3.5); if it takes more than a few hundred ms there, a Worker is the next step. The map is not worked out ahead of its turn (the loop loads web items ahead only).
3. What a failed map shows: the plain state for the item's time, as a stand-in with no play record. A document that is not JSON is refused earlier, at the update, as `decode_failed`, and never reaches the screen: the previous publication plays on.
4. The stored map is checked again (size and SHA-256) at every read for drawing, not only at download: a 103 KB hash costs under a millisecond, and the device's card is where a file can change.
5. The device's first release reads a map that a later release left and refuses to store one, by the level it writes, rather than storing one already: so the release writes only what the release before it reads, as design 7.3 asks.

**The second device release changes exactly this:**

1. `apps/player-supervisor/src/update/state-level.ts`: `STATE_WRITES = 3` (`STATE_READS` stays `[1, 2, 3]`), and the header's sentence on level 3.
2. `packages/player-state/src/records.ts`: `DEVICE_STORED_MANIFEST_VERSION = 7`, and its comment. The device player then takes version 7 (`PlayerPlatform.manifestVersion`) and the state routes store it.
3. A new folder of pins, `apps/player-supervisor/src/update/state-level-pins/writes-3-reads-1-2-3/`, which `state-level.test.ts` writes on its first run; it should be the same text as `writes-2-reads-1-2-3/` (the folder is keyed by both levels).
4. `apps/player-supervisor/src/update/state-level.test.ts`: the compatibility tests say that the release goes back to, and replaces, only the first release of level 3 (writes 2, reads 1 to 3), and not 0.9.0 or older; the number check (`7` at level 3) already holds.
5. `apps/player-web/src/platform/local-transport.test.ts`: the device platform's `manifestVersion` is 7. `apps/player-web/src/core/sync.test.ts` keeps its case of the first release (it names version 6 itself).
6. Nothing in the media store: `writableType` reads `STATE_WRITES`, so the supervisor then keeps maps. `apps/player-supervisor/src/file-asset-store.test.ts`'s case "is not stored while this release writes level 2" then fails and is turned around, and its case at `stateWrites: 3` is the release itself.
7. Documents: `docs/player-protocol-v1.md` ("Which player reads v7"), `docs/linux-player-update-design.md` 7.3, `apps/player-web/README.md` ("Which build shows them"), `apps/player-supervisor/README.md` ("One file per hash"), with both releases' numbers.
8. Outside the code: the release channel offers the second release only to devices that have run the first (the launcher refuses it otherwise as `state_incompatible`), and a push of a map to a device waits for it.
9. To decide with it (from the review): the supervisor's media element route (`GET /local/media/...`, no local header, the browser's same-origin and destination checks) answers a stored file as `read` does, so from this release on it would answer a map's `<sha256>.json` as `application/json`. The page reads a map only through `read` with the local header, and the document is the public part, so nothing secret is behind it; but no media element plays JSON. Recommended: the element route refuses `application/json` (404, as a file it does not have), in the second release, with a test.

**Tests.** `packages/contracts/src/manifest-v7.test.ts` (the map among the downloads; a stored record reads version 7). `packages/domain/src/wayfinding-screen.test.ts` (the map's id and bytes in `manifestAssetIds` and `manifestStorageBytes`). `apps/player-web/src/core/staging.test.ts` (11): a map downloaded by the media routes and kept as JSON with no decode probe; the room an update needs, one byte short and exact; another SHA-256; a body shorter than the manifest's six times; a download that keeps breaking; more bytes than the manifest's; a document that is not JSON, refused and not kept; a resumed request answered with the whole document; a store that takes parts; removed with its publication; kept while on screen. Each refusal keeps the old version and names no address. `core/sync.test.ts`: a version 7 manifest with a map and a directory; the map drawn with the network gone and not downloaded again; the device of this release refusing version 7 as unsupported. `core/maps.test.ts` (14): what the screen shows, once however many turns and items, again for other settings, the plain state for a refused document, a hidden feature, an unknown place, a changed or missing file (read again at the next turn), the eight kept, `readStoredMap`'s refusals, and a version 7 schedule. `ui/wayfinding-presenter.browser.test.ts` (8, Chromium): the map drawn with "You are here", its level and directory; read once over three turns; the plain state as a stand-in for a refused or missing map; the map's file in use while shown; a Directory app alone, after a map in one playlist, and beside a map in two zones. `platform/device-stores.contract.test.ts` (2, a real supervisor process): this release refuses to store a map whole and in parts; a map a level 3 release left is read whole into memory by the page from its own store only, refused unread under a limit below its size, and deleted. `platform/local-transport.test.ts` (5) and `platform/cache-assets.test.ts` (3): each store reads a file within the limit and refuses, before its body is read (a body that throws when read), one larger than the limit or of no recorded or announced size. `apps/player-supervisor/src/file-asset-store.test.ts` (4): refused at level 2; read, listed, served and deleted when a level 3 release left one; stored in parts and whole at level 3 under the same checks; no type but JSON. `state-routes.test.ts`: a version 7 record refused as a write and given back as a read. `state-level.test.ts`: level 3 read, the compatibility with 0.8.0, 0.9.0 and the second release. `apps/api/src/player-plays.test.ts` (3) and `apps/api/test/player-plays.integration.test.ts` (1): a map's record as its app, in a playlist and in a layout's zone, the token and the place in no read. The integration case and the staging, maps and presenter cases were seen to fail with the code changed back.

**Checked.** Unit tests of contracts, domain, player-state, player-web, player-supervisor and the API's play records; the component tests of player-web and app-render; the two integration files of play records and the playback report, in a database of the session's own; the type check; lint and formatting of every changed file; `check:docs`, `check:controls`, `check:shortcuts`. Mutations: three new, each seen to fail its tests and recorded (`play-record-map-unread`, `device-stores-version-7-early`, `staging-map-unchecked`), and three recorded again because their tests changed (`device-reads-any-manifest-version`, which also names the new sync case; `stored-schema-loosened`; `download-bad-list-ignored`). The floors of `tests/test-counts.json` rise by the tests added (49 unit, 8 component, 1 integration). **Not run:** the end-to-end suite (no spec added), the whole integration suite, a build of the device image, anything on a Raspberry Pi. **Not verified:** that an 8 MiB map reads whole into memory on the device with Chromium's profile in RAM (unverified pending runtime; the readings of 17.5 were of blobs), the preparation's time on the Pi 5, and the release builder's copy of the new levels into a release manifest (no release was built).

**Questions for Michael.**

1. How the playback report names a map. Today it is an app (its app's name; "Deleted app" when the app is gone), which needs nothing new. A type of its own, as web pages have `web`, would add a value to `PLAYBACK_ITEM_TYPES` in the playback contracts, with the portal's report page and its files. Recommended: keep it an app for now, and give it a type with step 3.4 if operators ask. **Decided by Michael**, 22 December 2026, asked in chat with the directing session ("Should the playback report keep naming a map as an app for now, or get its own type?"): "Yes, as an app". The report names a map by its Wayfinding app's name, as an app, with no new value in `PLAYBACK_ITEM_TYPES`; a type of its own is looked at again with step 3.4 if operators ask.
2. The number of the browser release that reads version 7, and of the two device releases. Recommended: the next minor number for the Chrome-tab player and the first device release together, and the second device release after a soak, as 0.8.0 and 0.9.0 were for web pages. **Decided by Michael**, 23 December 2026, asked in chat with the directing session ("I recommend 0.10.0 for the browser player and the first device release, and 0.11.0 for the second device release"): "Accept both, proceed with the implementation without introducing bugs". 0.10.0 is the browser release that reads version 7 and the first device release of level 3; 0.11.0 is the second (section 14.26).

**Left for step 3.4.** The app's pages in the portal, adding a map from the library, the "older map on N screens" notice, and the push's judgement of a screen's reported build (section 6.5, "Which players"), now that the release that reads version 7 is known. An end-to-end spec in which a member puts a map on a screen and the player draws it: no test yet drives a real push through the API to a player that draws it (the staging, sync and presenter tests cover each half against fakes), and a member can put a map on a screen only once the portal's pages exist. **For step 3.5.** On the Pi 5: the preparation's time, the read of a large map into memory, legibility at distance and the fonts; the second device release, once Michael cuts the first.

**Review.** Fable 5.2, by reading the pull request; it ran nothing. No Critical, High or Medium on the device's download path or on tenant isolation. Found sound: the file list leaves what version 7 accepts unchanged; a map is asked for only when the player's own manifest names it, by the same two routes from the API origin, with no new host, header or path; its size is held as it arrives and its SHA-256 before it is kept, and both again at every read; a document that is not JSON fails the update and is removed; no fault carries an address, and the item's `code` is read nowhere outside the item; the screen is worked out once and never rejects; the plain state is a stand-in with no play record; the first device release reads level 3, writes level 2, stores no version 7 record and keeps no map, and the list of what the second release changes is exact; the play record reads a map as its app and nothing else of the item. One Low, fixed: a stored file was read whole before its size was known (`getBytes` now takes the map's size as its limit and both stores refuse a larger or unsized file before reading it). Three observations left on record: the media element route and a stored map (item 9 of the second release's list), what bounds the preparation (above, under "A map that cannot be shown"), and the end-to-end spec for step 3.4.

### 14.23 Phase 3, step 3.4: the Wayfinding app in the portal (2026-12-22)

**Built** (Sonnet 5.5, to the directing session's brief; Opus reviews). No migration, grant, `sec.*` function, `// shortcut:`, residual or new dependency, and no change to manifest version 7 or to what the five app routes accept. One entry in a lint list, accepted by Michael (choice 13).

- **The apps, beside the maps.** Apps › Wayfinding (`/apps/wayfinding`) lists the organisation's Wayfinding apps under the maps (`WayfindingAppsSection.tsx`), with Add, Edit and Delete (`AddWayfindingAppDialog.tsx`, `EditWayfindingAppDialog.tsx`, `DeleteWayfindingAppDialog.tsx`; the fields are `WayfindingAppFields.tsx`, the pure part `apps/portal/src/lib/wayfindingApps.ts`). No new route, so the route manifest and the page scans already hold it. Every member reads the list; Add and Edit need `content.write` and the switch, Delete `content.delete` (kept while the switch is off, as for web pages); a Viewer sees no control. With the switch off and nothing stored the section is not drawn (the page already says why); with apps stored it lists them and offers Delete. The list names each app's map and its direction, whether it shows a code, and where it is used. It never shows the place: an app's `hereRef` may be hidden by a later publish, and no hidden place's name or reference may reach the page.
- **The dialogs.** The form has the name, a description, the map (the published ones; the app's own is kept as chosen, labelled, when it is no longer one), then, once a map is chosen, the place, the direction, the directory's categories, the link whose code the screen shows, and the preview with its words. Each refusal of the API goes to its own field in the API's own sentence (`appErrorsFromApi`). Save sends only the fields changed since the dialog opened (D24, `patchOf`), and the API judges map, place and link together at every save, so an edit of the name alone is refused at the link field when a link was revoked since: the revoked link stays chosen and is labelled "(revoked)", beside the links that can be chosen instead. The place of an app that is no longer on the published map is kept and said so, with no reference of it in the text or in an attribute of the page (its option has a value of our own). The held-save table has a row for each of the two forms, and the two dialogs and the delete have scans.
- **The preview** (`WayfindingScreenPreview` in the dialogs). It draws the chosen map's public part as it is being edited: `usePublicPart` reads the published version's document (`map.write`, which every role that may save an app has), `publicPartOf` checks it and derives the public part as the publish does, in the browser, so a hidden place is in neither the preview nor the choices. The box has a landscape (16:9) or portrait (9:16) screen's proportions, chosen by two radio buttons. It is `aria-hidden`; the words beside it (`screenDescription`) say the map's name, the place and its level, the direction, how many places the directory lists and whether the code opens the map on a phone. The preview component got one optional prop, `onListed`, which tells its caller how many places the directory lists (nothing else of it changed). The code is drawn from the link's `address`, which the link routes already give; the token is read nowhere.
- **Adding a map to a playlist.** The library offers the organisation's Wayfinding apps under a "Maps" chip, only while wayfinding is switched on (`LibraryCard.tsx`, `PlaylistEditor.tsx`); a card adds it at the end or by drag, as a web page's does, and it starts at 60 seconds. The layout editor says, as it does for web pages, that maps can play in one zone of a layout only, when two zones' playlists hold one (`MAPS_IN_TWO_ZONES`; the summaries' `kinds` give `holdsWayfinding` as they give `holdsWebPage`). A playlist that holds only a map shows a map in the list's mosaic where an empty playlist shows the video list: its name, its item count and its length are as for any playlist.
- **The "older map on N screens" notice, and its read.** `GET /api/wayfinding/maps/:id/screens` (`org.read`, as the map's other reads; `wayfindingMapScreensPattern`) answers `{ current, older, olderScreens }` (and `screens` since step 4 of CMS-168: the names of all of them, and of each screen that was given something else since and whose player last said that it still plays the map, or holds it to play in its working hours): the screens, not deleted, whose current publication (`display_delivery.desired_publication_id`) holds a row of `publication_map_asset` for a version of the map, each screen once, `current` when every version of the map it holds is the published one, `older` otherwise, and the first five of the older ones by name (`WAYFINDING_OLDER_SCREENS_LISTED`). A map with nothing published (withdrawn) has no current screen. It reads under row-level security with `readOrg`, after the map is found, so another organisation's map is 404 as an id never issued and only the caller's own screens are named; it is not gated by the switch. The counts judge the publication a screen was given, not what its player reports (an offline screen that was pushed counts as given), so the words say "given", not "show". The map's page shows the notice (`MapScreensNotice`) while some screen has been given an older version: how many, the names (each a link to the screen), "and N more", the sentence that screens keep their last push until they are pushed again, and "Review and push", which opens the push dialog for exactly those screens when all of them are named, else for every screen. For a map with nothing published it says the screens still have the map until they are given other content and pushed, and offers no push (it would be refused); while wayfinding is switched off it says a push is refused until TINNOX turns it on, and offers none. It is read again when the push plan changes, so it clears after the push it asked for. It is registered in `ROUTE_PERMISSIONS`, `ROUTE_RESPONSE_SCHEMAS`, the contract and permission tests, the routes list, the cross-organisation test, the licence gate's reads and the roles matrix (the matrix reads every listed route as every role).
- **Wording.** "Screens keep showing what their last push gave them until they are pushed again" is said where a member withdraws a map, deletes one, revokes a link (each with what a screen that shows it does), edits an app and deletes an app. While the organisation's screens are on hold, a sentence before it says that this is about the time after the hold (`screensKeepNote`; Michael, 25 December 2026). An app whose map was withdrawn or deleted says in its row, and in the top of its edit dialog, that it cannot be edited, its name and description too, until it names a published map.

**Choices the plan left open** (Michael may overrule each):

1. Where the list is: a section of the maps page, not a page of its own. One address, one place to look, and the map pages' "off" and "empty" states keep their words.
2. The place is chosen from a list of the public places by name and level ("Visitor kiosk (Ground)"), as the link dialog's starting place is, sorted by level and then name. A member never types a reference.
3. The direction is chosen from the eight points of the compass, each with its degrees ("East (90°)"), and an exact field in whole degrees beside it that follows the choice and is followed by it; a value that is no point of the compass shows "Another direction". The preview shows the result at once. The hint says the map is turned so that what is ahead of the person looking at the screen is at the top.
4. The default time on screen is 60 seconds, as a web page's: a directory pages through itself and a visitor may scan the code, so ten seconds, an image's, is too short.
5. The notice's fact comes from the new read above, not from a field of the map, since the map's list would then carry a count it reads for every map and every member; the page reads it once, beside the map.
6. "Current" is the published version of the map now. A screen that holds two versions of one map (two items pushed at different times cannot happen: a push pins what is published) counts as older if any is older.
7. The notice names five screens and counts the rest; the push button names the screens only when they are all named.
7a. A deleted screen keeps its last publication (the delete is soft) but is in no list and no push, so the read leaves it out.
8. Changing the map in the form clears the place and the link, which belong to one map; the API would refuse them anyway.
9. The preview's shape is the member's choice (landscape or portrait), landscape to start: an app does not know which screen it will be on.
10. A playlist that holds only a map: its row shows the map icon in the mosaic's place and nothing else of it differs. Its kind is not written, as no kind of an app is.
11. The category list uses the phone page's words for each category (a copy of the renderer's table, which is not exported); a type makes the portal's table fail to compile when the format gains a category.
12. The list says "Code shown" or "No code" and never whether the link is still active: the list does not read links. The dialog shows it.
13. **Decided by Michael**, 22 December 2026, asked in chat with the directing session ("Should the delete dialog's lint allow-list entry stand: yes, keep it, or no, remove it?"): "Yes, keep it". `deleteWayfindingApp` stays in `ACTIONS_WITHOUT_A_DRAFT` (`scripts/eslint-rules/no-write-outside-draft-save.ts`): a delete is one press in a confirmation, as `deleteWebPage` and `deleteWayfindingMap` are listed, for the reason the entry's comment gives (a press again after a lost answer changes nothing twice: the app is already gone and the API answers 404).

**Tests.** `apps/api/test/wayfinding-map-screens.integration.test.ts` (9): none, current after a push and older after a publish until the next push, once however often pushed or held, a withdrawal, a screen that was given content without the map, a deleted screen, the five named and the rest counted, another organisation's map and an unknown id answered alike with only the caller's own screens named, and while the switch is off. `apps/portal/src/lib/wayfindingApps.test.ts` (15): the compass, the bodies of create and patch (only the changed fields, a link taken off, a description cleared), the API's refusals by field, the words of the preview. `WayfindingApps.test.tsx` (40): the list by role and with the switch off, the choices (a hidden place never offered or named anywhere on the page), the direction, the preview and its words, the code from the address and the token nowhere, the create body, each refusal at its field, the switch-off 409, an edit of the name alone, a revoked link refused at its field and changed, a stored place that is no longer public, the delete and its playlists, and the notice with none, one and several screens, with a Viewer, for a withdrawn map, with the switch off and after a push; the focus on a refused save, the degrees' error on its own field, the places and the reads that fail, a changed map, the list with nothing drawn and with a deleted map, and the wording of a withdrawal and a deletion. Also: the library's offer and its drag, the editor's add with the 60 seconds and its save, the layout editor's notice, the summary flag, the mosaic, the endpoints, the held-save rows, the dialog scans and their failed-write states, and the registers of the new route. `tests/e2e/28-wayfinding-screen.spec.ts` (4): an Editor makes an app on a published map in the portal, adds it to a playlist from "Maps", assigns and pushes it, a browser player adopts a version 7 manifest and draws the map, its "You are here" mark, a directory row and the code (the renderer's own `data-wayfinding` hooks), with no policy violation, and the map published again is offered from its page for the push of that screen, which clears the notice; it is in the second part with the other wayfinding specs (not timed). `tests/test-counts.json` rises by every test added.

**Checked.** The new integration file and the files of the registers (cross-organisation, roles, licence gate, session and CSRF) against a database of this session's own; the portal's unit tests; the component tests of every file named above, the dialog and page scans in light and dark, and the held-save table; the type check of every workspace; lint and formatting of every changed file; `check:docs`, `check:controls`, `check:shortcuts`. Not run: the end-to-end suite (CI runs this spec first), the whole integration suite, and the sign-in and upload paths of the browser tests. Not verified: the look of the dialogs on a phone beyond the scans, and whether a map published again makes its screens pending in the push plan: the end-to-end spec's fourth test asserts it (the screen's row is ticked in the push dialog); it was not run here, and passed in CI (part 2, at 201bfe02).

**Left for step 3.5 and later.** The push's judgement of a screen's reported build (section 6.5, "Which players"), which waits for the release numbers Michael has not set. On the Pi 5: a portrait kiosk and a landscape screen, readable at distance, a day's soak (3.5). A control for maps on screens in the control matrix. For phase 4: touch and the kiosk's idle time (the app has no setting for them yet). Left, from the plan's section 6.2: revoking a link that screens still show does not first say how many, and "replace" is not built. No table ties a link to a publication (a push writes the link's address into the manifest only), so the count would need more than this step has. The revoke dialog says in general words that screens keep the dead code until they are pushed again. Observation: the app list cannot tell a link revoked since from one in use.

**Review** (Opus, 22 December 2026, by reading at 1d31ad0c, with the unit and component tests and the document checks run): no Critical or High; four Mediums (deleted screens in the new read; the notice for a withdrawn map and with the switch off; the notice after its push; a refused save neither announced nor focused, and the degrees error on the wrong control) and seven Lows, each fixed or recorded here as left. **Fixed, tests first where a test could fail before:** M1, the read joins `display` with `deleted_at IS NULL`, and an integration case pushes to a screen, deletes it and publishes again (it failed first: 2 current, not 1). M2, `screensNoticeWords` words the three cases: for a map with nothing published the screens "still have this map" until given other content and pushed, with no promise of a new version and no push button; with the switch off a push is said to be refused, with no button; tests for both. M3, the notice reads again when the push plan changes (`usePush().plan` keeps its identity while unchanged and is read again after a push, `PushContext.tsx`), tested by swapping the plan. M4, after a refused Save, whether by the form's check or by the API, focus goes to the first field marked invalid (`focusFirstInvalid`), and the degrees' error is on "Exact direction", where the value is typed, and not on the compass select; tests for the name, the degrees and a refused place. L1, the place select takes the value of the place the map spells, so a stored `kiosk` against a republished `Kiosk` shows the place. L2, a links read that fails says so and gives the select a reason; the preview's words say the code is still being read or could not be read, not "no code", and say the map could not be read when its document fails; the preview's words also give the rows it lists and, past 120, how many more are on the map (O2). L3, a refusal of the map or the place reads the maps and the map's places and links again and keeps the draft. L4, "Another direction" is offered only while the degrees are no point of the compass. L5, the categories are a `FieldGroup`. L7, tests added for the Viewer's missing push button, `openPush({})` when some screens are not named, the section not drawn with the switch off and nothing stored, a deleted map's row, a changed map in the form, the notice after a withdrawal and after a push, the wording of a withdrawal and a deletion, a map dragged from the library, and the playlist editor's save (the dead mock is now used); this record no longer claims what is not tested. The end-to-end spec asserts the renderer's own hooks (`map`, `here`, `directory` rows, `code`) and has a fourth test that publishes the map again, opens the push from the notice and sees the notice go. O1, `usePublicPart` says the whole document is in the tab's memory and only the public part is drawn, listed or offered. O3, the delete dialog says its sentence once. O4, the notice and the contract's comment say "given". The comment of the lint-list entry now says why a second press is harmless (the app is already gone and the API answers 404). **Left:** L6, above. **Decided:** the entry `deleteWayfindingApp` in `ACTIONS_WITHOUT_A_DRAFT` stays, by Michael's answer of 22 December 2026 (choice 13). **Unverified:** the dialogs on a phone beyond the scans. CI at 201bfe02 and 5f35592e (End-to-end part 3, the other parts and jobs passed): the Viewer walk of `11-accessibility.spec.ts` failed on `/apps/wayfinding` in both runs, which no local check had shown: two sentences told a Viewer to add ("Add it to a playlist like an image." in the list's introduction, and "Add one to put a published map on a screen." for an empty list), and the map page's notice told a reader who may not push to push. Fixed after the Review above: the introduction states a fact, the empty list is a `Guided` entry (`WAYFINDING_APPS_EMPTY` in `guidance.ts`), the notice's push sentence is said only to a role with `push.publish`, and a component case (`viewerTexts.test.tsx`) reads the empty list as a Viewer. `09-schedules-portal.spec.ts:243` also failed at 201bfe02 on a menu item detached while it was clicked and passed at 5f35592e; it touches nothing of this change.

### 14.24 Phase 3, the loose ends: a control for maps on screens, the race tests, a real push in the cross-organisation test, and one player fault (2026-12-23)

**Built** (Opus 5.6, to the directing session's brief). No migration, grant, `sec.*` function, residual, allow-list entry, `// shortcut:` or new dependency, and no change to what a route accepts, to the push, to the portal or to what the renderer draws.

- **Control B28, maps on screens** (`docs/security/control-matrix.md`, `docs/security/controls.json`), in six parts: the pinned version (B28.1), the app judged again at every save and push (B28.2), the player's file routes (B28.3), the player's own checks (B28.4), text as text (B28.5) and the read of a map's screens (B28.6). The threat model has a section 25 for phase 3, and its rows T24, T26, T27 and T28 name the parts; T27 and B27 no longer say that codes drawn by the player are not built. Every promise is held by a test, so none needed a residual.
- **Mutations.** Twenty-eight new ones in `docs/security/mutations.json`, each seen to fail every test it names, and three recorded again because a test they name changed (`tenant-policy-open`, `staging-map-unchecked`, `download-hash-unchecked`).
- **Tests written because a promise had none**: a push whose app names another organisation's map or link is refused with the answer an id never issued gets (`apps/api/test/wayfinding-push.integration.test.ts`; the settings are written as the migrator, since no route saves them), and the player asks its store for no more than the map's own size (`apps/player-web/src/core/maps.test.ts`). One test was made stronger: the stored file that changed is now still JSON and still a map, so only the check of its hash refuses it; before, the parse alone would have.
- **The cross-organisation test pushes** (`tests/integration/cross-org.test.ts`): each organisation's map reaches its screen by a push of a playlist that holds its Wayfinding app, in place of a version 7 publication and `publication_map_asset` rows planted by hand. The test fails if the push stops writing the row (mutation `push-map-row-unwritten`). Every probe is kept.
- **A map whose drawing fails is no longer counted as a play.** The renderer showed "This map cannot be shown." for a map that passed every check and then failed to be drawn (a code too long for a QR code, or a fault while it is laid out), and the player recorded the turn as a play. The view the renderer returns now says whether the map was drawn (`WayfindingAppView.drawn`, `packages/app-render/src/wayfinding.ts`), and the player's presenter reports a stand-in when it was not, as it does for a web page's fallback (`apps/player-web/src/ui/presenter.ts`). Two cases, both seen to fail before the fix.

**What the race tests showed** (`apps/api/test/races.integration.test.ts`, 20 cases, each with one side stopped before its `COMMIT`; no fault found, so no code changed):

| Against | A push | A save of the app |
|---|---|---|
| A publish of a new version | First: the publish waits, and the screen keeps the version that was published; the next push pins the new one. Second: the push waits and pins the new version. | Each waits for the other; saved in both orders. |
| A publish that hides the app's place | First: as above, and the next push is refused (`wayfinding_place_hidden`). Second: the push waits and is refused for the same. | First: saved, and its next push is refused. Second: it waits and is refused at the place. |
| A withdrawal; a deletion of the map | First: the change waits, and the next push is refused (`wayfinding_map_unavailable`). Second: the push waits and is refused for the same. | First: saved, and its next push is refused. Second: it waits and is refused at the map. |
| A revocation of the link | First: the revocation waits, and the next push is refused (`wayfinding_link_unavailable`). Second: the push waits and is refused for the same. | Neither waits, by design: a save reads the link and does not lock it. The app is saved in both orders, and its next push and its next save are refused, so no code of a revoked link reaches a screen by it. |

No case ended in a database error or a deadlock, a refused push wrote its failure row and no publication, and a refused save wrote nothing. The locks are what the tests hold: with the push's lock on the map, its lock on the link, or the save's lock on the map taken out, the cases fail (mutations `push-map-unlocked`, `push-link-unlocked`, `wayfinding-app-map-unlocked`). This closes the point "not held by a test" of section 14.20.

**Checked.** The six changed integration files (races, push, app routes, map screens, migration 0030, cross-organisation) against two databases of this session's own; the unit tests of `apps/player-web`, `packages/app-render` and `scripts`; the component tests of the renderer, the player's presenters and the portal's preview; the type check of every workspace; lint and formatting of every changed file; `check:docs`, `check:controls`, `check:shortcuts`. Not run: the whole integration suite and the end-to-end suite, which CI runs.

**Still not verified.** Nothing here ran on a device: B28.4's checks on the Pi 5 wait for a device release that carries a map (section 14.22, step 3.5). The race tests set two requests against each other; three at once were not tried.

**Review.** Fable 5.2, 23 December 2026, by reading the pull request; it ran nothing. No Critical, High, Medium or Low. Read: the control's row and its six parts in the register; the threat model's section 25 and the changed rows; every new mutation's change, the file it edits and the tests it names (28, each aimed at one promise: the guard trigger, the row's write, each lock, each judgement of a save and of a push, each header of the player's file route, each of the player's checks, text as text, the read of a map's screens); the frame of the race tests and their table of changes; the cross-organisation test's real push in place of the planted rows; and the player's fix (`WayfindingAppView.drawn`, asked after the item is ready). Found sound: no residual, allow-list entry, migration or grant was added; the one behaviour the race tests describe that is not a lock (a save reads the link without locking it) cannot put a revoked link's code on a screen, because the push locks and judges the link itself, and is written into the control's limits; it goes to Michael as a described limit, not as a residual. Not read line by line: each of the 20 race cases' bodies and the changed player tests. Unverified: the mutation runs themselves (recorded by the session), the whole integration suite and the end-to-end suite, which CI runs.

### 14.25 Phase 3, step 3.5, first part: the run sheet for the sitting at the Pi (2026-12-23)

**Written** (Opus 5.6, to the directing session's brief): `docs/wayfinding-step-3-5-run-sheet.md`, one document to follow at the bench: what must be true before, an early look with the browser player, the sitting in portrait and landscape, the measurements, the day's soak, the record to fill in, and what each bad result would mean. Documentation only: no code, test, version number or workflow changed, and no release was built, signed, numbered or offered. **Nothing in it was tried on a device.**

**Read for it.** Sections 3.5, 5.6, 6.5 and 14.11 to 14.24 here; the release tool, its workflow (`.github/workflows/player-release.yml`) and its trust files' README; `docs/linux-player-update-design.md` sections 2, 7.3 and 14.2; `infra/aws/README.md` and its scripts; `infra/player-image/README.md`; the two earlier bench records (`docs/hardware-test-pi5-round-1.md`, `docs/bench-2026-12-13-cms18-web-pages.md`); the player's map code, the renderer and the portal's Wayfinding pages. The expected directory values were worked out by running `prepareWayfindingScreenV2` on the invented shopping centre's public part on a Mac.

**Gaps found in how a release is cut, offered and soaked** (each is in the sheet's section 1.7, with the way it goes round it):

1. The Player release workflow signs for production only. A test-site release is built and signed by hand on the Mac that holds the test key, and no single runbook has the steps; the sheet puts them together from four documents.
2. The map's address needs the test site's stack updated from the current `infra/aws/environment.yml`, `bootstrap.sh` run again and then a Deploy. Section 14.16 says that 14.11 has the steps; it names the parts, with no order and no command for the stack's update. Without that update the site's release script stops (`MAP_HOST`).
3. No document says how long the first release soaks. The written rule is only that it is confirmed on every screen of the channel. Proposed: one full day.
4. No list of used sequences, and no rule for `--min-sequence`.
5. The staff tool moves a channel to the second release even when a screen never ran the first; the device's refusal (`state_incompatible`) shows only in its own log.
6. The bench Pi's image is older than level 3. After the second release its built-in release would start only in repair mode, unless it is flashed with an image built from the first release's commit.
7. A push does not look at the screen's player (section 6.5, "Which players"; decided in section 14.26: it stays so).

**Found by calculation, to be measured:**

- **The directory needs longer than a map's usual time.** The invented map's 119 rows need about 170 s in landscape and 190 s in portrait. A map is added at 60 s, and each turn starts again at the first page, so by the code about two thirds of the directory would never be seen. The sheet uses 240 s.
- **The code is small in portrait.** On a 24-inch monitor its pattern is about 40 mm in portrait and 54 mm in landscape. By the rule of ten times its side, a phone reads it from about 0.4 m and 0.5 m, and the gate asks for the distance where a person stands.

**Cannot be taken with what exists** (the smallest way to take each is in the sheet, as a proposal, not built): the preparation's time on the TINNOX image, which writes no time down and has no developer tools; the read of a map near 8 MiB; anything of step 1.7 near its limits. The preparation can be timed on a stock Raspberry Pi OS on the same Pi.

**The early look** uses a stock Raspberry Pi OS card and the Mac's own stack through an SSH tunnel, which makes it the Pi's `localhost`, or the test site over https once it is deployed. Plain `http` on the local network does not work: the service worker, Cache Storage and `crypto.subtle` need `https` or `localhost`. The TINNOX image cannot open it, and that stays so.

**Unverified pending runtime.** Every command of the sheet; the black time of the switch with these releases; that the image's two font families have `→`, `♿` and `⇅`; that `fc-list` is on the image; the page counts and times of the directory; the code's size on the glass.

**Checked.** `check:docs`. Prettier does not format Markdown in this repository (`.prettierignore`), so its check says nothing about these two files.

**Review.** Fable 5.2, 23 December 2026, by reading the pull request; it ran nothing. No finding to fix. Read: the sheet's order and checklist, the first release's steps, the list of what the documents do not say, the early look, the proposed thresholds and this record. Checked against the repository: the scripts the sheet names exist (`player-release`, `start:built`, `org-feature` with its `--request-ref` and `--executed-by`), the test key's place and the upload's `--no-overwrite` are as `infra/player-image/trust/README.md` and `infra/aws/README.md` give them, and the update window and the 20 hours between attempts are the design's. Found sound: the sheet numbers and cuts nothing, keeps the second release's change off `main` until the first is built, asks for no weakened browser or stack setting (the early look reaches a secure context by `localhost` through a tunnel, or by the test site over https), and marks every threshold as proposed and every command as not run. Two results of its calculations go to Michael before the sitting, because they are design questions and not measurements: a 119-row directory needs about three minutes to page through, three times a map's default time on screen, and the code's pattern in portrait is about 40 mm, read from about 0.4 m. Not checked: each command's exact flags against the tools' help, the directory's page counts, and anything on a device.

### 14.26 Phase 3, step 3.5, second part: release 0.10.0 (2026-12-23)

**Built** (Opus 5.6, to the directing session's brief). No migration, grant, residual, allow-list entry, `// shortcut:`, dependency, manifest field, route or publish code. No release was built, signed, uploaded or offered: that is Michael's, by the run sheet.

- **The number.** `PLAYER_RELEASE` is 0.10.0 (Michael's decision, section 14.22, question 2). The heartbeat says `player-web/0.10.0` in a Chrome tab and `player-device/0.10.0 r<sequence>` on a device. Every document and comment that names the release that reads version 7, or the two device releases of stored-state level 3, now gives 0.10.0 and 0.11.0.
- **Nothing else of the first release changed.** `STATE_READS` is `[1, 2, 3]`, `STATE_WRITES` 2, `DEVICE_STORED_MANIFEST_VERSION` 6, and this change moved no file of `state-level-pins/`. The folder of these levels did change before the release, for the optional `touch` object of section 14.30, which has its own pull request (286) and must be on `main` first.
- **The version string still has room.** 0.10.0 is the first release number of six characters. A test now holds that the longest sequences the staff tool records (8 digits each) still fit beside it in the heartbeat's 40 characters, exactly, so a failed update is still reported (RES-117, whose text gave the figure for five).

**A push does not judge the build a screen reports, for maps as for web pages.** The brief was to follow the web pages' form exactly. Read again, web items have two rules, and neither reads the reported build: the player's own refusal (`manifest_unsupported_version`, its last content kept, and a sentence on the screen's Overview tab), and a plain reason at push when the organisation's switch is off or the screen's route cannot carry the item (`docs/portal-v2/stage-c-web-pages.md` section 3.6: "Publish cannot tell them apart"). For directories, which version 7 also carries, Michael decided against a push refusal for an older player (Q8 b, `docs/portal-v2/directory-app-plan.md` section 11); that answer was about directories only. Maps already followed both rules, so no product code changed. What was missing were tests, now written:

- the push plan and push give the same answer for a screen that reports 0.9.0, 0.10.0 or 0.11.0, in a tab or on a device, and for one that never reported (`apps/api/test/wayfinding-push.integration.test.ts`);
- the maps' plain reason shows in the push dialog, the playlist editor's push card and the screen's content card (`apps/portal/src/features/push/webPageIssueText.test.tsx`);
- the Overview tab says that the player is too old for `manifest_unsupported_version` and for no other error (`OverviewTab.test.tsx`; no test held this sentence).

The options put to Michael: a) leave it as web pages have it; b) a notice in the push plan and dialog that names the screens whose reported build cannot show a map, which needs a new field in the plan's answer; c) a refusal with a publish code of its own.

**Decided by Michael**, 23 December 2026, asked in chat with the directing session ("should I leave the push as it is and fix the Overview tab (show the player version, correct the Linux advice), or do you want a notice in the push dialog as well?", with the recommendation to leave the push and fix the tab): "Follow your recommendations". So option a: no notice and no refusal for maps. The reasons given to him: a mismatch lasts only while a release rolls out, and devices update themselves; the screen keeps its old content; the reported version can be out of date, since an offline screen may update before it fetches; and web pages and directories behave the same. To be looked at again if customers have many screens stuck on old versions. The Overview tab's fix is a pull request of its own.

**The run sheet corrected.** It told Michael to read the running release (`r<number>`) on the screen's Overview tab. No page of the portal shows it: the player reports it in every heartbeat, and the server reads it only for the failed-update alert. The sheet now reads it on the Pi, from the supervisor's status address, and names the missing display as gap 10. (Closed the same day by pull request 284, section 14.29; the sheet says so now, and the Overview tab's advice, in the observation below, is corrected by it too.) `infra/player-image/README.md` (its check of "the status the page reads") says the same wrong thing and was left, as outside this step.

**Observation.** The Overview tab's sentence says "Reload the player page on the screen to update it". That is right for a Chrome tab and wrong for a Linux device, which updates by its release channel. It has said so for web pages since version 6, and it is what a device on 0.10.0 will show when a map is pushed to it.

**Not verified.** No release was built from this change, and nothing ran on a device.

**Review.** Sonnet 5.6, 23 December 2026, by reading at ae2e3674; it ran no test. No Critical, High or Medium; three Lows, all wording (the run sheet's results row, section 6.5, a test comment), fixed. Checked: nothing of release 0.11.0 is in the change and no pin moved; nothing compares, sorts or shortens a version string; the longest reported version is exactly 40 characters; each new test fails if its behaviour is broken; the supervisor's status route and the sheet's command are real, read-only and print no secret. Unverified: that command on a Pi.

### 14.27 Phase 3, step 3.5, third part: release 0.11.0, the second device release (2026-12-23)

**This change must not reach `main` before release 0.10.0 has been built from `main`** (design 7.3; the run sheet's P5 and P7). The proof is the built release's `release.json`: its `state` says that it writes 2. If this change were merged first, no release that reads level 3 and writes 2 could be cut, and no device could take 0.11.0 or go back from it. **Met on 23 December 2026:** 0.10.0 was built from `main` at e8889990 and signed as sequence 8, not below 7; the manifest in its signed `release.json` says writes 2, reads 1 to 3 (SHA-256 `01b5e8fe05bb171285c52237bd0e8baea1d9386e5f420b84dad9ef3e4a23d044`).

**Built** (Opus 5.6, to the directing session's brief): the nine points of section 14.22, "The second device release changes exactly this", and nothing beyond them. No migration, grant, residual, allow-list entry, `// shortcut:` or dependency. No release was built, signed, uploaded or offered.

- **The levels.** `STATE_WRITES` is 3, `STATE_READS` stays `[1, 2, 3]`, `DEVICE_STORED_MANIFEST_VERSION` is 7 and `PLAYER_RELEASE` 0.11.0. So the supervisor stores a version 7 record and a map's document, and the device player takes version 7 from the server.
- **The pins** of `writes-3-reads-1-2-3/` are a copy of `writes-2-reads-1-2-3/`, and the test finds every stored format equal to them: no format changed, only which level is written. The test does not write the folder by itself, as point 3 of section 14.22 says; it asks for it.
- **Which releases it may replace or go back to.** By the rule of both manifests: 0.10.0 both ways, and 0.9.0, 0.8.0 and anything older neither way.
- **Point 9, as recommended there.** The supervisor's media element route answers 404 for a map, with the same body as for a file it does not have; the page's own read, with the local header, still gives it.
- **What follows from the levels:** the image check's line for a factory release reads `state writes 3` (its test names it), as it moved with 0.9.0; and the mutation `device-stores-version-7-early` is turned to the same promise from the other side (the stored version is 7 while the supervisor says that it writes 2), because the refusal it took out before is no longer this release's.

**Tests turned around, not removed.** The store's cases of a release that writes level 2 now name that level, so the rollback to 0.10.0 stays held (it reads, lists, serves and deletes a map, and stores none). The rule that a route refuses a version above its level stays held with a lower number (`state-routes.test.ts`), and the player of 0.10.0 refusing version 7 in `sync.test.ts`. A real supervisor process now stores a map whole and in parts (`device-stores.contract.test.ts`).

**Not verified.** Nothing ran on a device: the update from 0.10.0 to 0.11.0, the way back, and a map drawn from the device's own store are the run sheet's sections 1.4 and 3.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 4da1e328, by reading and by running 3,823 unit tests, the type check and the document checks in a copy. No Critical, High or Medium; three Lows and three observations, fixed or recorded. Sound: the nine points and nothing beyond them; the way to 0.10.0 and back with a map current or half downloaded; the download path; the local routes; the pins. Unverified: two signed releases on a Pi, a map drawn from the device's store, Node 24.

**What the review changed.** No behaviour; each new check was seen to fail with its cause broken.

- The comments of `packages/player-state/src/asset-routes.ts` name the element route's exception for a map.
- A version 7 manifest with `touch` is a case of the shared store contract, beside version 6's, so it goes through the page's store, the state routes, the file and a real supervisor process, each with a restart. The two single tests that section 14.30 names are gone in its favour.
- `state-level.test.ts` holds the pins of `writes-3-reads-1-2-3/` equal to those of `writes-2-reads-1-2-3/`. With an optional field added to version 7 and level 3's pins written again, it is the only test of that file that fails.
- The element route is seen to close each file it refuses.
- The release number and the stored version are held together (`device-platform.test.ts`): a release below 0.11.0 may not store version 7. So a 0.10.x cut from `main` after this change fails its tests.
- The run sheet (1.4, step 1) says where a corrected 0.10.x can still be cut from.

### 14.28 Phase 4, step 4.1: the design note for the touch kiosk (2026-12-23)

**Written:** `docs/wayfinding-kiosk-design.md`, one note for steps 4.2 to 4.8, from section 6.9. Written by Fable 5.2 (chapters 0 to 19). Finished by Opus 5.6 when the Fable usage limit stopped that session (Michael, 22 December 2026: "switch to opus 5.6 if Fable 5.2 reach limit in the middle"): one reading for contradictions between the chapters, this record and the pull request. Documentation only: no code, migration, test, grant, residual, allow-list entry or dependency. Section 14.27 is in pull request 282, open when this was written.

**Confirmed by Michael**, 23 December 2026, in chat with the directing session, before the note was written. Asked: "The kiosk reading for 4.1. Is the session's reading right, with its five assumptions: small sites in English first; TINNOX's Linux player with a touch display; no pan or pinch in the first version; a map-only screen as the normal case; security means a visitor at the panel, not someone opening the enclosure." His words: "Accept both, proceed with the implementation without introducing bugs" ("both": this and the release numbers 0.10.0 and 0.11.0).

**What the note holds.** The session as three screens and one warning, with every transition; a keyboard the page draws and the search behind it; the idle rule; which playlists take touch; sizes in millimetres and the reach rules; threat T31 path by path, each with its control, the step that builds it, its check and what stays; the list of escapes for step 4.5 (5 first checks and 41 lines); privacy, with a paragraph proposed for the privacy draft; four modules, their interfaces and eight test seams, the fourth of which runs the player with and without a session and requires the same bytes; the portal's settings; the device image; what depends on measurements; what is left out; and what each step takes from it.

**Decided by Michael**, 23 December 2026, in chat with the directing session, on nine points put to him with their recommendations (section 16 of the note has each point's options and costs). Asked: "Do you accept all nine recommendations, or which would you change?" His words: "For Q2, is there any automated approach? Would that be better? How does normal touch screen software do? For other questions, all accept". His Q2 is K3; the other eight are decided as recommended.

- K1: touch only where the map plays alone or alone in its zone.
- K2: the touch setting, the idle time and the panel's size reach the player in an optional object, `touch`, on the wayfinding item of manifest version 7, added before release 0.10.0 is built. The session of step 3.5 builds it in a pull request of its own; nothing writes it until step 4.4.
- K4: one image source, with the image work as its own track and an early test image. So the image's half of step 4.6 leaves this phase's card.
- K5: a touch kiosk opens no other web sites, and so shows no web pages. RES-129 is not widened.
- K6: 60 seconds, then a 20 second warning; adjustable from 30 to 180 seconds.
- K7: controls always within 400 mm of the panel's bottom edge, in one layout.
- K8: no session in the portal's preview in the first version.
- K9: with a player too old for touch the map shows without it, and a push gives no warning. The refusal named in step 4.4 is not built.

**The last two, the same day.** Asked: "Do you accept both, or would you change either?", put as: "1. Panel size: staff type it in first. Automatic reading comes after the touch panel test, if panels report their size truthfully. 2. Re-pairing a kiosk removed from the portal: the button works only with a mouse plugged in, so a visitor can't use it to take over the screen." His words: "Yes, we can accept both, and please plan the model routing and use the you can use Opus 5.6 for all tasks. You can turn on the Ultra code and open subsessions with remote control. We want to speed it up."

- K3: staff type the panel's size, required when touch is on. The device's own reading, with a typed size overriding it, follows step 4.5 if real panels report their size truthfully.
- K10: on a touch image, "Reset this player" takes a mouse only, never a touch, and asks a second time.

The residuals of the note's section 8.14 are not accepted by these decisions; Michael decided them later the same day (section 14.38).

**K11 and the mounting height, the same day.** Asked three things with a recommendation each, he answered "Yes for all three".

- K11: "Leave speech out of the first version? ... Leave it out and tell buyers (my recommendation): this suits small private sites. A transport or government buyer may refuse the kiosk, so we'd plan speech before bidding for one. Please have a lawyer check this, as none has." So a person who cannot see the screen is not served by the first version, and buyers are told. The lawyer's check is still owed.
- "Add the mounting height to the touch settings? I recommend yes." So the `touch` object gains `panelLowerEdgeMm`, the height of the panel's lower edge above the floor, 0 to 2,000 or null. The first version does not use it; it lets a floor-standing kiosk be supported later without a new format.
- The build sessions of steps 4.2, 4.3 and 4.4 and of the image track have started from the note.

No point of the note is open.

**The figures were checked**, 23 December 2026, by a research agent against published sources; the directing session sent the results. No Australian Standard was itself read (secondary sources only), and EN 301 549 in excerpts. What it moved in the note: the font size for a given capital height (0.72 was wrong for Liberation Sans, whose figure is 0.688); the text of a session, from capitals of 5 mm to 7.5 mm, in one size with no smaller one; the gap between controls, from 3 to 3.2 mm; keys of 19 mm where there is room, 15 mm where there is not; the panel's lower edge at 800 mm, or 850 mm for a panel under 350 mm tall, with one of each kind of control between 900 and 1,100 mm. By calculation both screens still fit every supported panel, so no supported size changed. To put the controls at those heights their order changed (section 7.6).

**Who builds the rest of phase 4.** On the same words of Michael's, Opus 5.6 builds and reviews steps 4.2 to 4.8. This replaces the builders and reviewers named in the phase 4 table of section 9, and the rule there that a review never runs on the model that built the step. What stays is that the reviewer is always a fresh one that did not build the work.

**The object of K2** was merged with pull request 286 (record 14.30). Checked against the note's section 12.2 on 23 December: at 9695ff98 the same idle time and diagonal, bounds and null, strict, and the planning code copies and compares them; at cb5cc143 `panelLowerEdgeMm`, decided after that, with the note's bounds and null.

**Where the note differs from this plan.**

1. Step 4.6 says the flags and policy keys ship "as a signed release". They are in the image and reach a device only by a reflash. The restart's two halves, in the page and the supervisor, do ship in a release.
2. T31's row in section 7.2 counts on the managed policy blocking "every address but the device's own page and the API". Since web pages in frames, the kiosk browser's allowlist holds `https://*` (RES-129, accepted for supervised pilot devices). A touch image will not have that entry (K5).
3. Step 4.4 and section 6.5 have the push judge the build a screen reports (15 December). Michael has since decided that a push does not: for directories on 21 December (Q8 b, `docs/portal-v2/directory-app-plan.md`) for maps on 23 December (record 14.26), and for touch the same day (K9). No code does.
4. Section 8 has a control that brings everything lower for a seated visitor. Decided otherwise: one layout that is always low (K7).

**Read for it.** Sections 1 to 4 and 6 to 12 here in the parts the note's section 19 lists, and records 14.18 to 14.24; record 14.25 and the run sheet; the deep-link contract, the privacy draft and the protocol; the image's README and recipe, the player's input, storage and network code, and the tender packs, partly through gathering agents that read and reported only. **Not read:** any standard; the tender files, except by an agent; the playback loop's body and the supervisor's watchdog line by line.

**Not verified.** Nothing was tried on a panel, a device or in a browser. No tender on file gives a figure for a kiosk. The figures were first written from memory and then checked (next paragraph); two of the 15, about Chromium, wait for step 4.5. What Chromium and the compositor do with a touch, and whether the image's policy is in force on a device, stay unknown until step 4.5.

**Changed in the last reading** (Opus 5.6): the refusal of an older player, which the note had taken as settled, is now K9; option (b) of K2 costs one device release more than (a), not two; without the device's page-in-front restart, a covering tab stays until the browser next restarts, not for a minute; a long press acts once, when it lifts, in every chapter; and smaller disagreements about where the route's code sits, "Done" during the warning, the 80 seconds and three wrong section numbers.

**Checked.** `check:docs`. Prettier does not format Markdown here (`.prettierignore`).

**Review.** Opus, 23 December 2026, by reading at 78bf56bf; nothing was run. One High, ten Mediums and thirteen Lows, each fixed or answered here. Unverified: everything a panel, Chromium or the compositor does with touch, focus and visibility on the device; the figures of section 17; all timing on the Pi 5.

- **High, fixed.** A panel whose size was not set was taken as 15.6 inches, with which no 16:9 landscape panel would ever have taken touch and portrait controls would have spread far above the band. A session now needs a size, with none to fall back on, and the smallest panels are stated: 15.6 inches in portrait, 21.5 in landscape.
- **Mediums, fixed.** (1) False touches could close the warning for ever: past the 10 minute cap only "I am still here" or "Done" closes it. (2) One stuck touch made every real finger the second: it is let go after 5 seconds. (3) A map's zone high on the panel takes no touch. (4) The restart waits for a signal that step 4.5 has proved and for a page that has once been in front, so a healthy kiosk cannot restart in a loop. (5) The pairing code of an unregistered kiosk can be claimed by another organisation: K10. (6) The plain state "This map cannot be shown." is not kept across turns. (7) The object K2 adds is given field by field, with who adds it and when. (8) K9 rests on the decision for maps of 23 December. (9) The two-run test is a component test, run for each ending. (10) The rules that close gestures hold on every device build from the first script; only taking a touch waits for the image's answer.
- **Answered in part.** For (9), the review expected changes to the player so that the test can hold its time, random numbers and requests. The player's component test (`apps/player-web/src/app.browser.test.ts`) already replaces `fetch`, the platform and the clocks, and the rest are the browser's own functions, which a test can replace. The note therefore names the rig, and a change to `PlayerEnvironment` only if one of them cannot be held that way.
- **Lows and observations, all taken**, among them: a push ends a turn at once, not at its end; a kiosk with no link shows a route that cannot be taken away; a blind person is not served by the kiosk without the link; 44 pixels are about 8 mm on a 32 inch 4K panel, so the installer measures a key on the glass.
- **Made after the review, for the next reviewer to read** (Opus 5.6, with the checked figures; the directing session let them stand): a panel under 350 mm tall is mounted at 850 mm, not 800 (7.3); the order of the controls, with "Done" at the top right, Route's steps under their controls, and a start 45 mm above the lower edge on taller panels (7.3, 7.6); and a map's zone in a layout of at least 190 by 340 mm or 380 by 230 mm, low on the panel (6.3, 7.6). The directing session read what changed after the review, by reading, on 23 December 2026: no finding.
- **Had no owner then, done since:** the page on mounting a kiosk, `docs/wayfinding-kiosk-installation.md` (section 14.40). (The other, checking the figures, was done the same day: above.)

### 14.29 Phase 3, step 3.5: the screen's Overview tab says which player it runs (2026-12-23)

**Why.** Michael decided on 23 December 2026 that a push gives no notice and no refusal for a player too old for a map, and that the Overview tab is corrected instead ("Follow your recommendations"; the question and the reasons are in section 14.26, which comes with release 0.10.0). A pull request of its own, from `main`, so that it does not wait for a release.

**What the tab says now.** A row **Player version**, for every role:

| The last report | The row |
|---|---|
| `player-web/0.9.0` | Browser player 0.9.0 |
| `player-device/0.10.0 r13`, with or without an update's result after it | Linux device, player 0.10.0, release r13 |
| `player-device/0.10.0` | Linux device, player 0.10.0, release number not reported |
| Any other text | Reported in a form TINNOX CMS does not recognise |
| None from the player paired now | No player version reported |
| One older than the history is kept | Not known. TINNOX CMS keeps the version for a limited time after a report. |

When the last report is stale the row adds that it comes from that report and that the screen may run another version now.

**The advice under `manifest_unsupported_version`.** "Reload the player page" stays for a browser player. For a Linux device: it normally updates by itself in its update window (02:00 to 05:00 in the device's time zone, unless another window was set), once TINNOX offers it a release that can show this content, and that may take more than one update. "Normally" and "once" are there because the update design makes them true (sections 5.3 and 14.1): a display that staff have not assigned to a channel is offered nothing, and a release can fail its trial or be skipped. More than one update, because a new stored format takes a device two releases (7.3): one on 0.9.0 that is sent a map still reports the error after 0.10.0, and shows the map from 0.11.0. The device's time zone, because the image is set to Australia/Sydney unless `TINNOX_TIMEZONE` says otherwise, so the window of a screen in Perth set up without it runs on Sydney's clock. With no known kind the tab says only that the content appears once the player is updated.

**The API.** The status answer (`GET /api/displays/:id/status` and the list) had no version. It gains one field, `playerSoftware`: the kind, the release and the running release number, read under row-level security from the newest `heartbeat_log` row of the active registration, the read the update alert already does. The device's text is parsed by a strict pattern in `packages/domain/src/delivery-state.ts`; what does not match is `unknown`, and the text itself is never in an answer. An update's result (`f14`) stays with TINNOX staff (update design 14.4). No migration, grant, residual, allow-list entry or dependency.

**Two limits.**

- The version is kept only in the heartbeat history, 24 hours by default (`LIMIT_HEARTBEAT_LOG_RETENTION_HOURS`), so a screen that has been silent for longer shows "Not known". Keeping it for good needs a column on `display_delivery`, which is a migration; it was not made.
- The answer's schema is strict, so a portal tab that was open before the release cannot read the new status until it is reloaded, as with the parked fields (shared decision 13 of `docs/licence-parked-screens-design.md`: such releases are grouped, with one reload note).

**With the run sheet.** Section 14.25's sheet reads the running release on the Pi and stays as it is. Once this is released, the Overview tab can be used for the same reading.

**Also corrected.** Checks 9 and 10 of `infra/player-image/README.md`, which said that the portal shows the heartbeat's version.

**Tests.** The parser and the view (`delivery-state.test.ts`), the closed form of the answer (`portal-v2.test.ts`), the API with its own, another organisation's and an unknown screen, a Viewer, unreadable text, a new pairing and a purged history (`dashboard.integration.test.ts`), and the tab for each row and each advice (`OverviewTab.test.tsx`). The cross-organisation test already compares the two 404 answers of this route. Nothing here ran against a real device.

**Observation, not changed here.** The layout editor (`LayoutEditor.tsx`, line 843) and the schedule editor (`ScheduleEditor.tsx`, line 469) still tell everyone to reload the player page on each screen, which is wrong for a Linux device in the same way.

**Review.** Sonnet, 23 December 2026, by reading at 5a55be0f; it ran no test. No Critical, High or Medium; four Lows (the device's advice, the time zone, two missing tests), fixed. Sound: the version is read under row-level security with the organisation named, in one statement; the device's text is matched by a strict bounded pattern and never echoed; no migration, grant, allow-list entry or residual. Unverified: anything on a device.

**On the two tests, after the review.** The first gap was real: no case held the registration's condition in the query, and the new one fails with it taken out. The second was held already: the text match in this Vitest version takes the whole text, not a part, so four cases failed with the condition on `stale` taken out; a check that says it in words was added.

### 14.30 Phase 4, before release 0.10.0: the optional `touch` object on version 7's map (2026-12-23)

**Why now.** The touch kiosk needs three facts from the manifest: how long a visitor may be idle, the size of the panel, and the height it hangs at. Michael was asked to "Add them to the current content format before 0.10.0 is built", with the kiosk note's other points, and answered on 23 December 2026 "For other questions, all accept" (point K2 (a) of `docs/wayfinding-kiosk-design.md`, section 12.2, pull request 283). It is possible only now: no released player reads version 7. The height came later the same day: asked "Add the mounting height to the touch settings? I recommend yes. The note now needs different heights for different screens: 800 mm for most, and 850 mm for small ones. It has to go in before you build 0.10.0.", he answered "Yes for all three". After 0.10.0 the same facts would need manifest version 8, a new stored-state level and one more device release.

**The order this sets.** This change first, then the run sheet (279), then release 0.10.0 (281); Michael builds and signs 0.10.0; then 0.11.0 (282). 0.10.0 must not be built before this is on `main`.

**The change.** `ManifestWayfindingItemSchema` takes an optional strict object `touch`: `idleSeconds`, 30 to 180, `panelDiagonalMm`, 250 to 3000 or null, and `panelLowerEdgeMm`, the height of the panel's lower edge above the floor in millimetres, 0 to 2000 or null; whole numbers, all three required when the object is there. Absent means that touch is off. Nothing writes it: the app's settings, the routes, the push, the portal and the visitor's session are steps 4.2 to 4.4. The player reads it and ignores it.

**What copies or compares the item field by field.** Three places in `packages/domain` do, and each would have lost the object with no error, since an optional field that is missing is no type error. So all three know it now:

| Place | Without the change | Now |
|---|---|---|
| The planner (`playlist.ts`), from the app's row to the draft | A setting written by step 4.4 would not reach the draft | Copied when the row resolved to one; no row does today |
| `buildManifest` (`manifest.ts`), from the draft to the manifest | It would not reach the manifest | Copied when it is there; no key is written when it is not, so an item without it has the same keys in the same order as before |
| `firstDraftManifestDifference` (`push.ts`) | Switching touch on or off, or changing the idle time, would show no changes waiting | A field of its own, `touch`, in the comparison |

The player's `MapScreens` names the settings that decide what is drawn and leaves `touch` out on purpose: the screen is the same.

**The pins.** `writes-2-reads-1-2-3/` holds this schema, so it was written again, on purpose. It belongs to no release that shipped (0.9.0's folder is `writes-2-reads-1-2/`, unchanged). Compared as data with the folder on `main`: `records.txt` is equal once the property `touch` is taken out of the version 7 item in the active and in the staging record; `recordProbes.txt` is equal once the one new record, `v7touch`, is taken out of each; the other eight files did not change. The level stays 3 and its meaning is that of the first release that ships it.

**Who could already hold version 7.** Production is not deployed. The released device players store versions 1 to 6. The test site's browser player was deployed after pull request 270 and reads version 7: what it stored has no `touch` and stays right, and a tab left open there would refuse a manifest that has one until it is reloaded. Nothing writes one.

**Tests.** The object's bounds and near misses, and an item given back byte for byte with it and without it (`manifest-v7.test.ts`); the three places above (`wayfinding-screen.test.ts`); the device's and the browser's stores keep it over a restart (`file-state-store.test.ts`, `idb-store.contract.test.ts`); the same screen with it and without it, worked out once (`maps.test.ts`) and drawn in Chromium (`wayfinding-presenter.browser.test.ts`); and a stored manifest of versions 1 to 6 is read exactly as release 0.9.0 reads it, held against 0.9.0's own pins (`state-level.test.ts`). No migration, grant, residual, allow-list entry or dependency.

**For step 4.4, which writes the object.** A portal tab loaded before this change refuses a push's answer that holds it, until the tab is reloaded (`packages/contracts/src/playlist.ts`, `PublishResponseSchema`): the push itself has succeeded. And an API rolled back past this change cannot read a stored manifest that has the object.

**Not verified.** Nothing here ran on a device.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 9695ff98, by reading and by running 213 unit tests in a copy. No Critical, High or Medium; one Low (the protocol's wording), fixed. `panelLowerEdgeMm` was added after it, on Michael's decision, and was checked by the directing session, by reading, at 79bbc35b: no finding.

### 14.34 Phase 4, step 4.4: touch in the portal, and what a push does with it (2026-12-23)

**Built** (Opus 5.6, to the directing session's brief), from chapter 12 of `docs/wayfinding-kiosk-design.md`. No migration, grant, `sec.*` function, `// shortcut:`, residual, allow-list entry or new dependency, no new route or key, and no change to the `touch` object of 14.30.

- **The setting.** A Wayfinding app has one more field, `touch` (`WayfindingAppTouchSchema`, `packages/contracts/src/wayfinding-screen.ts`): null for off, or the manifest's object with the panel's size required (K3). So an app cannot be stored with touch on and no size, whatever writes it, and nothing of the panel is kept for an app with touch off. An app stored before reads as off: the stored schema has the default, and the bodies of the two routes have none, so an edit that does not name `touch` leaves it alone. With touch off the row holds no key of it, so its settings are what they were before this step. The `app` table's own check asks for an object of at most 4,096 bytes and no more (0007, 0031), so no migration. The routes, their keys and their roles are as they were; `app.update` lists `touch`, never a value.
- **The form** (`WayfindingAppFields.tsx`, in the add and the edit dialog, which only a member who may edit can open). Off, it says what touch does. On, it says what touch needs and does not do, asks for the size in inches (whole millimetres are stored), the height of the lower edge in millimetres (optional, with the mounting rule of the note's 7.3) and the idle time, warns while no link is chosen, and says as the size is typed when a 16:9 panel is supported upright only (under 21.5 inches), is smaller than supported (under 15.6), takes touch on a 3840 × 2160 screen only (from 56) or on neither (from 112). These are said and not refused: an app knows neither which way its screen is turned nor its pixels, and the player judges the panel. Each refusal, the form's or the API's, is at its field, with focus on the first.
- **The push.** `apps/api/src/wayfinding-app-records.ts` is the one place that gives a push the object, and only when the setting is on; with it off the item has no key of it, and is byte for byte the item of before. A change of the setting alone is a change to push (14.30's comparison).
- **The refusal** (12.3, item 1): `wayfinding_touch_with_web`, judged by `touchWithWebIssues` (`packages/domain/src/playlist.ts`) in all three plans: a playlist, a schedule over all its playlists, and a layout over all its zones. Its sentence names nothing of the map or the page. It arrives where a push's other reasons do. The playlist and the layout editor say it before the push, to every role and as a fact. For the layout editor a playlist's summary says `holdsTouchMap: true` when a map in it has touch on, and has no such key otherwise.
- **A player too old** is neither refused nor warned about (K9). The form says which release touch needs.

**What the note left open, and how it was settled** (Michael may overrule each):

1. One nested field and not three flat ones, for the reason above. The audit row therefore says `touch` for any of the three facts.
2. The size takes at most one decimal ("15.6"), so that what is shown again is what was typed. A size another client stored that is no tenth of an inch (1,000 mm) shows rounded; while that text stands, the stored millimetres are kept, in the check and in what is sent.
3. What was typed stays in the form when touch is switched off and on again before Save; Save with touch off sends null, so the size is asked for again the next time.
4. "Which player release": no release has the session yet, so the form says "later than 0.11.0". The release that brings the session should put its own number there (`TOUCH_LIMITS`, `apps/portal/src/lib/wayfindingApps.ts`).
5. The height's hint says that the screen does not use the number yet, since the first version of the player does not (12.2).
6. The schedule editor has no early notice: the push says it. The step names the two other editors only.
7. In a schedule the refusal covers the whole schedule, also when the map and the page never play in the same hour: the publication holds both, and a touch image shows no web page at all (K5).
8. The upper limits come from the player's own fit rule (`wayfindingKioskFits`, step 4.2, read at 6038baa9 and run here over the sizes from 10 to 118 inches): no control is under 44 pixels, so on a larger panel the controls no longer fit low enough. A 16:9 screen 1920 pixels long stops at 56 inches and one of 3840 at 112, both ways up; one of 1280 already at about 37, which the hint says as "with fewer pixels, smaller still". Whether that floor should change is with Michael; in the form it is one constant, `TOO_LARGE_AT_1920`. The same rule takes a landscape panel from 18.5 inches, so the form says "supported" of the note's 21.5 and not that a smaller one takes no touch.

**An open tab, and going back.** A portal tab loaded before this change reads the API's answers strictly. Until it is reloaded it refuses the list of Wayfinding apps, a playlist that holds a map, the playlists' list once one holds a map with touch on, and a push's answer that holds the object; that push itself has succeeded. An API put back to a version before 14.30 cannot read a stored manifest that has the object, and one before this step cannot read an app with touch on; an app with touch off it reads as before.

**Tests.** The setting's bounds, its default and the two bodies (`manifest-v7.test.ts`); the refusal in the three plans, and that it is none with touch off or without a web page (`wayfinding-screen.test.ts`); the routes, the stored app of before, and the audit row's fields (`wayfinding-apps.integration.test.ts`); the object in the manifest, the same item again with touch off, a change of it alone, and the refusal by publish, the plan and push (`wayfinding-push.integration.test.ts`); the form's conversions, errors and words (`wayfindingApps.test.ts`), the form itself (`WayfindingApps.test.tsx`), the notices (`PlaylistEditorMap.test.tsx`, `LayoutEditorWebPages.test.tsx`), and the dialog's scans with touch on, at rest and in its write states; and one end-to-end case, from the switch to the manifest a paired browser player holds (`28-wayfinding-screen.spec.ts`).

**Not verified.** No player has the visitor's session yet, so nothing here was seen to take a touch. The smallest sizes of the form are the note's figures for a 16:9 panel and the largest come from the player's arithmetic; none was measured on a panel. Until a player with the session is released, a member could switch touch on and nothing would happen at the screen: this change waits for it.

**Left for step 4.7.** A row of the control matrix for the refusal, with its mutation (the review's O3).

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 277ec02e, by reading and by running the unit and component tests of what changed in a copy. No Critical or High; one Medium (no upper limit said for the panel's size) and four Lows, fixed. Unverified: anything that takes a touch.

### 14.35 Phase 4, step 4.3: what a touch kiosk draws (2026-12-23)

`packages/app-render` draws a visitor's session: Find, Route, the warning and the resting screen's invitation, from the plain views of step 4.2. The specification is `docs/wayfinding-kiosk-design.md` (pull request 283), sections 3, 7, 8.3, 8.4, 8.6 and 11.2. Nothing mounts it here: the player's part is step 4.2's.

| File in `packages/app-render/src/` | What it holds |
|---|---|
| `wayfinding.ts` | The map's drawing, now shared, with a route's line, its end and its changes of level. The resting view is the same: 36 views gave the same elements and attributes before and after, and its present tests pass unchanged |
| `wayfinding-kiosk-layout.ts` | Every figure of section 7 as a named constant, and the arithmetic; `wayfindingKioskFits` for conditions 4 and 5 of section 6.3 |
| `wayfinding-kiosk-touch.ts` | Rules I1 to I7 on the drawing's own element |
| `wayfinding-kiosk.ts` | `renderWayfindingKiosk`, with the interface of section 11.2 |
| `wayfinding-kiosk.shopping-centre.json` | For the tests alone: the invented shopping centre's ground floor and the engine's 119 routes from its Information Desk, since this package may not import the engine |

**The sizes, drawn against calculated.** The layout holds at every panel of section 7.1, in portrait and landscape, with the widths of both device fonts.

| | The note | As drawn |
|---|---|---|
| Controls with 19 mm keys | 246 mm, never over 255 | 246 mm; 260.5 mm on 43 in at 1920 px, where 44 px is 21.8 mm and is the larger rule |
| The lift on a panel of 350 mm or more | 45 mm | 45 mm; 40 mm on that same panel, so that "Done" still ends 300 mm up |
| Steps in the smallest box | Five lines | Five lines, one fewer in DejaVu Sans when "Done clears this route from the screen." takes two |
| Capitals | 7.5 mm | 7.5 mm rounded up to a whole pixel, 7.9 mm at most: Linux draws a letter's height in whole pixels, and on 32 in at 1920 px the exact size came out at 7.38 mm |
| The code | About 70 mm | 73 to 79 mm with its white edge, because each module is a whole number of pixels |
| 65 in at 1920 px | Not named | Refused: 44 px controls put "Done" over 300 mm |

**What the note left open, and what was done.**

- **The code never covers the map.** The map is drawn beside it or above it, whichever draws that building larger. On 15.6 inches in portrait that leaves the map about 110 mm wide on Route. On a large landscape panel the code goes above the controls.
- **The link's code on Find** shows only where the map beside it is at least 75% of its size without.
- **"That is as long as a name gets here.", "No place matches. Pick a group below." and "Keep typing to see fewer places."** each take the place of one row, since the note's heights have no line for them. A full box with no match says only the second.
- **Level buttons** carry full names where all fit in one row, else short names; with more than two rows of short names, those nearest the level that is showing.
- **A name longer than its box** is measured and its text cut, with an ellipsis, as the renderer cuts names: no `text-overflow` and no line clamp, which the stylesheet scan (`scripts/lib/stylesheet-scan.ts`) and RES-95 keep to the portal.
- **A change between two levels of one height**, such as a door to the outside, says "To" and the level's name, with a doorway in its mark and no arrow.
- **A session's map measures its names.** "You are here", the destination and the changes of level stay inside the map, clear of one another and of the route's line, on the side that hides the fewest symbols; one with no free side is left out, "You are here" never. "You are here" can also stand over the wedge that shows the way the viewer faces. A test draws the way to all 119 places of the invented shopping centre at three panels, also turned round: those words are never on the line, nor on the defibrillator's or the first aid sign.
- **A fault at rest calls `onFault` too**, once for each: a second fault while the first is being answered is not told, because the answer is to draw the resting view again.
- **The pressed blue and the invitation's strip are `#0950b5`**, a little darker than the route's line, so that white on them is over 7 to 1.
- **A sentence of ours is a row that the engine does not count.** A list can so have one page more than its rows alone; a test holds it to that one. The drawing cannot go to a page that the view does not offer, so the engine counts the row (step 4.2).
- **On 15.6 inches a group's name in the box can be cut** beside "All groups" and "Done".

**Tests.** Seam S5 (`wayfinding-kiosk.browser.test.ts`, 92 tests in Chromium): what the page is made of, hostile names, one own action for each finished touch and none for the rest, nothing left after a session, a change of size, faults, what is left after `dispose`, the sentences, the sizes at 12 panels in two fonts, contrast. 14 faults were planted in the code one at a time, and each fails it. The layout has 40 unit tests. Beside them the screens were drawn once in Linux's Chromium with the real Liberation Sans and DejaVu Sans at the 12 panels: no capital is under 7.5 mm and nothing overflows. On the smallest panel the pictures showed a destination's name running off the map in DejaVu Sans; a session now keeps such a name in. S5 found two faults that the pictures had not shown: the route's line had no length when its movement was set, so it never moved; and in DejaVu Sans "Previous steps" wrapped over the steps.

**Limits.** S5 names the device's fonts and falls back to Arial and Verdana, of about the same widths, on a computer without them. On the resting view, which is unchanged, names are placed by an estimate of their width; in DejaVu Sans a few touch each other and one can run past the map's edge. No migration, grant, residual, allow-list entry, shortcut or dependency.

**Not verified.** Nothing ran on a real panel: a finger, glare, the angle of view and a phone reading the code are steps 4.5 and 4.8.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at cc72c2d2, by reading, running the package's tests, planting faults and drawing the screens. No Critical or High; two Mediums (the words for a door between two levels of one height; a last page out of reach, fixed in step 4.2) and four Lows, fixed. The resting view was byte-identical to `main` in 80 renders. Unverified: a real panel, the device's fonts and speed.

### 14.36 Phase 4, step 4.2: a visitor's touches in the player (2026-12-23)

The player takes a visitor through Find and Route on a map whose item has `touch`. The specification is `docs/wayfinding-kiosk-design.md` (pull request 283), sections 3 to 6, 8 and 11. No server writes `touch` before step 4.4, and a device needs an image with `touch-1` (pull request 290), so nothing changes on a screen until both are there. **It must not merge before release 0.11.0 has been built.**

| Part | What it holds |
|---|---|
| `packages/domain/src/wayfinding-search.ts` | The search rule, moved from the phone page, so both use one |
| `packages/contracts/src/wayfinding-kiosk-view.ts` | The plain views and actions between the engine and the drawing |
| `packages/domain/src/wayfinding-kiosk.ts` | The engine: a pure function from a state, an action and a time to the next state and its view |
| `apps/player-web/src/core/kiosk.ts` | The driver: one clock, one `try` around every way in, one report for each fault |
| `apps/player-web/src/ui/presenter.ts`, `core/maps.ts`, `app.ts` | Where touch is on; the drawing kept across turns of the same map; the endings from outside |
| `apps/player-web/src/ui/input-rules.ts`, `index.ts` | Rules I1 to I6: on a device from the first script, in a tab while such a map is on the page |

**What each seam holds.**

- **S1, S2** (`wayfinding-kiosk.test.ts`, `.property.test.ts`): every transition, the idle rule and the cap; the line, the times, the levels and the steps equal to what the route finder and the directions give, from and to every place of the two-level map, on foot and avoiding steps; any sequence of actions, foreign ones included, returns to rest, never throws, and gives a code only at the pushed link's own address.
- **S3** (`core/kiosk.test.ts`): the driver on a made clock: late ticks, a device that slept, faults in the engine, the drawing and the report.
- **S4** (`kiosk-two-runs.browser.test.ts`): the whole player, with and without a visitor, for every ending on both builds (the storage lost on the browser's only). Every request with its body and time, every store write and every console line are the same, but for the one fixed entry after a fault; so are the whole document and the names of the globals afterwards.
- **S6** (`kiosk-gestures.process.test.ts`): the built device player, on its first screen, the pairing screen and the map. A pinch, a swipe from each edge, a long press, a mouse's other buttons and Ctrl with the wheel change nothing. The same gestures on a page without the rules zoom, scroll and select, or the test fails. The fingers are single touch points, since Chromium on Linux, as in CI, does nothing for the ready-made pinch: before that was corrected the control failed in CI, and the pinch there proved nothing. Without the first-script rules the test fails. A pinch before the first script changes nothing either.
- **S7** (`page-surface.test.ts`, `scripts/lib/kiosk-session-lint.test.ts`): no source of the player or the renderer makes an element or a call of section 8.4, but the framed web page and the one reload; the session's modules import no transport, store or log, load no module with `import()`, name no store, transport or global object, and write no console line. The scan reads the sources of both packages, so the renderer's own build check needed no second list.
- **The escape fixture** for step 4.5: `tests/fixtures/web-pages/pages/escape.html`.

**What the note left open, and what was done.**

- **Pages of a list** are cut by the drawing, which knows its height; the engine holds the whole list and the page's number. After a change of size "Previous" can need more than one press. The engine counts one row more than the list has, for the sentence the drawing may add; `kiosk-presenter.browser.test.ts` pages both to the end together.
- **Picking a group empties the box; typing leaves the group.** The item's categories choose the groups only, and the search finds every place. Kiosks are not destinations; lifts, stairs and escalators are found by name and are in no group.
- **Under the warning** only "Done" and "I am still here" do what they say; any other touch closes the warning. At the cap those two are all that close it.
- **A device that slept** through the warning (20 seconds late or more) goes to rest without showing it.
- **Two walking times** show only where their minutes differ by two or more.
- **`touch-1`** is asked at every turn, for one second at most; before the first answer the map rests. An answer that is late leaves the last one standing. A yes is `true` and nothing else.
- **The same map pushed again** with the same settings keeps the session. Any change of the map, its settings, its place on the panel or `touch` ends it.
- **A fault's report** waits for the next ordinary heartbeat, since one sent at once would tell the time of a visit.
- **"Reset this player" asks twice on every build**, not only on a touch image, so there is one behaviour to test. Presses less than a second apart are one press, and after ten seconds without the second one it asks again from the beginning.
- **The limits of I8 count from the end of the work**, so a tap that waited behind a route does nothing to the screen that follows. **A changed reading, 24 December 2026 (section 14.46, L2):** "Done" is outside the limit of 100 ms, because a press that ends the session must never be lost; every other action is under it as before. Held by `apps/player-web/src/core/kiosk.test.ts`, "never drops "Done": it means the same on every screen, and works nothing out".
- **The stage is hidden from assistive technology** except while it holds a kiosk's controls. That names the buttons for a keyboard or a reader; it does not make the kiosk usable without sight (K11).

**Limits.** `panelLowerEdgeMm` is read and not used. Levels of the same name in two buildings are not told apart in the search. The two-run test proves the endings it runs, not every sequence. The source scan does not see a name made at run time, or an element a dependency makes. No migration, grant, residual, allow-list entry, shortcut or dependency.

**Security review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 6038baa9, by reading, by running the unit and component tests and by planting faults in a copy. No Critical or High; one Medium (the checks passed planted leaks) and five Lows, fixed. Held: the ways out, the endings, the code's address, floods and faults. Unverified: anything on a device or a panel.

**Correctness review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 6038baa9. No Critical or High, and no regression for screens without touch; three Mediums (S6's control on Linux, a slow answer from the supervisor, S1's missing comparison) and three Lows, fixed. The phone page's search gave the same results before and after its move on 4,000 random cases. Unverified: anything on a device.

The five leaks of the security review, each planted again in the driver, which sent the typed letters:

| Planted | Lint | S4 |
|---|---|---|
| `indexedDB.open` | caught | caught |
| `document.body.dataset` | caught | caught |
| `caches.open`, then `put` | caught | caught |
| `Object.assign(globalThis, …)` | caught | caught, in the first run only: the name stays |
| `import('../platform/api.ts')` | caught | not seen while nothing is sent; a request it made would be |

**Not verified.** Nothing ran on a device, on the image's Chromium and compositor, or under a finger: steps 4.5 and 4.8.

### 14.37 Phase 4, step 4.6, its first half brought forward: what the page says of itself (2026-12-23)

Line 20 of the kiosk's escape list asks whether the page's visibility or its focus changes when something covers it, and step 4.6 takes its restart signal from the answer. Nothing reported either, so line 20 could not be read. This adds the report and **no restart**. No decision of `docs/wayfinding-kiosk-design.md` changes.

- **The page** (`apps/player-web/src/platform/device-platform.ts`), on an image that lists `touch-1` and on no other, adds three facts to each alive report: `visible`, `focused` and `touchPoints`. They are what the browser says, side by side, with no judgement of whether the page is in front. They are read when the report is sent, every ten seconds; no event sends a report or moves one.
- **The supervisor** (`apps/player-supervisor/src/alive.ts`) keeps the last of them in memory with the time of its report, logs `player_page` when one changes, and shows them in `GET /local/health`.
- **To read them on a test image, over SSH:** `sudo journalctl -b -u tinnox-supervisor --no-pager | grep player_page` for every change since the boot, and `wget -qO- http://127.0.0.1:7421/local/health` for the last values and their time. A cover that lasts less than ten seconds can fall between two reports.
- **Two releases side by side.** An older page sends no `page`, and nothing changes. An older supervisor refuses the field (400), which would leave the page uncounted and the browser restarted; the page sends the same report again without it, at once, and leaves it out from then on.
- **The pointer's type (line P2) is left out.** The kind of the last pointer would say that somebody had touched the screen. The bench's touch probe answers P2.

**Nothing of a session is in it, with one thing to look at.** The two-run test (S4) compares these reports too, and fails when a fact is made to follow a session. Its presses are made events, which move no focus. If a real first touch gives the page the focus on the device, `player_page` is logged within ten seconds of that touch, once for each start of the browser. It stays in the device's own journal and memory and is sent nowhere. Line 20 shows whether this happens; if it does, `focused` must go, or be read otherwise, before a pilot.

**Not verified.** Nothing ran on a device: whether either fact changes there is what line 20 will tell. No migration, grant, residual, allow-list entry, shortcut or dependency.

### 14.38 Phase 4, step 4.7: the kiosk as a whole, and threat T31 (2026-12-23)

The parts of steps 4.2, 4.3, 4.4 and the first half of 4.6 (pull requests 289 to 293) in one tree for the first time, with a journey through all of them, threat T31, control B29 and the residuals for Michael. Release 0.11.0 is built without it. The branch holds pull requests 294 and 295 too, whose records are sections 14.39 and 14.40, so it is the whole of the phase's software as built so far.

**Where the parts meet.**

| Meeting | Result |
|---|---|
| The setting the portal writes, the push's item, what the player reads | They agree: one schema. The journey types a panel of 32 inches and 30 seconds in the form, and the player's stored item has 813 mm and 30 |
| The form's words about panel sizes and the drawing's fit rule | They agree at every tenth of an inch from 15.6 to 118, both ways up, at 1920 and at 3840 pixels. No test tied the form's numbers to the rule; `apps/portal/src/lib/wayfindingApps.test.ts` does now |
| The engine's view and the drawing | They agree. The code on the glass, read from the screen's pixels, is the code of exactly the expected address |
| The image's `touch-1`, the supervisor's answer, the page | They agree: one name, one constant, and a yes is `true` alone. The field build of the touch image does not list it, so no kiosk at a site takes a touch before step 4.6 is finished |
| Test counts | 290 and 292 both changed a test of the page's image features; 293 had put it right. The floors here are the combined tree's |
| Sentences the merge made untrue | Two, put right here: the header of `tests/e2e/28-wayfinding-screen.spec.ts` (a player without the session), and section 21.2 of the image's README (no page asks yet) |

No fault in the safety of the product was found where the parts meet. Two faults in what a visitor sees:

| Fault | Owner |
|---|---|
| The "You are here" label lies over the first stretch of the route on the kiosk's map | Session wayfinding-4-3, whose drawing it is: fixed in its commit e606eeb8, merged here. The words now stand clear of the line (section 14.35) |
| At 1280 × 720 pixels in landscape, 26.4 to 28.0 inches takes no touch, though smaller and larger panels do. No other shape tried has such a gap in landscape (1280 × 800, 1366 × 768, 1600 × 900, 1920 × 1080, 2560 × 1440, 3840 × 2160) | Step 4.7: words only, and the rule stays. The portal's form (step 4.4's file), the run sheet of step 4.5 and the installation page advise 1920 × 1080 or more |

**The journey** (seam S8, `tests/e2e/29-wayfinding-kiosk.spec.ts`), touch emulated in Chromium: an Editor switches touch on in the app and pushes; the screen invites; a visitor types a room's code, picks the place and avoids steps; the code opens the same route, step-free, on an emulated phone, none of whose requests names the start or the destination; "Done" clears, and the idle time clears once more. Then the typed letters, the place's reference and its name are in no request of the player, its last play records included, in no more rows of the database than before the visit, and not on the screen's page. **It does not prove** a finger, a panel, the device's Chromium or compositor, reading the code with a camera, or the device's own log.

**Control B29**, in seven parts, each title under a mutation that failed it on 23 December 2026: what a session leaves (B29.1, B29.2), ways out (B29.3), where touch is on (B29.4), the code's address (B29.5), the push beside a web page (B29.6), floods and faults (B29.7). `docs/security/threat-model.md` section 27 has every path of the note's section 8.5 with its part, and what waits for a panel.

**The residuals, decided.** Michael, 23 December 2026, in chat with the directing session, after a table of each risk with its condition, asked "Do you accept my recommendations on the 15 risks, or would you change any?": "Yes, I accept recommendations." So:

- **Nine are accepted, each with its condition,** and are in `docs/security/controls.json` as RES-148 to RES-156, with a review at the pilot (step 4.8) and by 23 March 2027 at the latest.
- **Five are not accepted: 1, 3, 7, 13 and 14.** Each must be settled before a kiosk goes to a customer. They are open here and in section 1 of `docs/wayfinding-step-4-8-run-sheet.md`, and are not in the register. The panel test (step 4.5) answers 1, 7 and 14; for 3 the panel test comes first and then the restart is switched on; for 13 `focused` is removed.
- **One was decided before,** on the same day: 11, no speech (K11). A lawyer's check is owed before the first sale.

Numbers 1 to 10 are the note's section 8.14, against what was built; 11 is K11; 12 to 15 are what the build and its reviews added.

| # | What stays | In practice | Recommendation | Michael, 23 December 2026 |
|---|---|---|---|---|
| 1 | A gesture or a screen of Chromium or its window manager that nobody found | Someone gets the map off the screen, or a menu of the browser on it. The touch image is built to open no address but the player's own, so they reach no website, if the panel test confirms it (residual 7) | **Decide after the panel test (4.5).** Accept what is left then: no test can show that no such gesture exists | **Not accepted.** Open until step 4.5 |
| 2 | A route can be read by others, and stays after a visitor who leaves without "Done": 80 seconds as set, 200 at the longest setting. False touches, such as water on the glass, can hold it for up to ten minutes more | The next person sees that somebody looked for a clinic or a prayer room, not who | **Accept.** Advise sites with sensitive places to keep 60 seconds or less | **Accepted:** RES-148 |
| 3 | A page that is not the player's stays on the screen until something restarts the browser: Chromium's crash page about a minute, its error page up to about three. **Another tab or window: until 03:30 the next morning**, because the restart for it is built and switched off (section 14.39). Even when it is on, two covers are not noticed, and stay until the browser next restarts, at the latest at 03:30: a page already covered when the supervisor itself restarts, and a page covered within about its first ten seconds, before it has said that it is in front (section 14.39) | A kiosk that shows the wrong thing for most of a day, until staff restart it. Nothing leaks | **Do not accept as it is.** Make "the restart is on" a condition of the first kiosk at a site, and switch it on only when line 20 has proved a signal on a real panel and the page sends one more report as soon as the image's answer arrives, which closes most of the second gap (section 14.39); `focused` is gone by then (residual 13). Then accept about 25 seconds and what is left of the two gaps | **Not accepted.** Open until step 4.5, and then the restart switched on |
| 4 | A mouse or a touchpad plugged into the device works as a finger | Somebody who reaches the ports can use the map, as anyone at the glass can. Wheel and other buttons do nothing | **Accept** | **Accepted:** RES-149 |
| 5 | The ports, the memory card, the power and the start-up program are open to whoever opens the enclosure | They can switch it off, take the card, or start other software. In the first seconds of a boot a keyboard works, before the image shuts it off | **Accept, on the condition** that every kiosk hangs in a locked enclosure with no reachable port, checked before the first kiosk at a site: `docs/wayfinding-kiosk-installation.md` section 4 asks for it. You have already said that this phase is about a visitor at the panel, not someone opening the enclosure | **Accepted:** RES-150 |
| 6 | A name on the customer's own map can mislead ("Screen locked. Scan here") | It shows only where names show, never as a button or as the kiosk's own message. Only a member who may publish that map can write it | **Accept** | **Accepted:** RES-151 |
| 7 | Nobody has yet seen on a device that Chromium obeys the policy file that blocks other addresses, downloads, printing and developer tools | If it does not, several rows of the threat's table have one layer less | **Do not accept.** The panel test reads it off the device in minutes; decide on the result | **Not accepted.** Open until step 4.5 |
| 8 | A fault during a visit sends one fixed error line, at most once an hour, with the time | The portal can tell that somebody was using that kiosk then, and nothing of what they looked for | **Accept.** Without it a faulty kiosk is never noticed | **Accepted:** RES-152 |
| 9 | A kiosk that was removed in the portal and shows a pairing code can be claimed by another TINNOX customer who reads the code | It takes someone with a mouse at the ports, or present while a technician pairs it. They could then show their content on that screen. On the device it never happens to a screen that is still paired: that takes a keyboard, which the device shuts off, if the panel test confirms it | **Accept.** `docs/wayfinding-kiosk-installation.md` sections 5 and 6 say to pair with no visitor watching; it must be followed from the first kiosk at a site | **Accepted:** RES-153 |
| 10 | A broken panel that keeps pressing real buttons holds a visit open | The kiosk is useless until the panel is replaced; at most ten presses a second, so the device keeps working | **Accept** | **Accepted:** RES-154 |
| 11 | **K11: no speech.** A visitor who is blind cannot use the kiosk, and nothing tells them that a code is there. The warning before it clears is by sight alone | They need the link beforehand, from the customer's website or a message. The kiosk does not meet the standard AS EN 301 549 on this, and a transport or government buyer may refuse it for that | **You decided this on 23 December: leave speech out and tell buyers.** What is owed is **a lawyer's check**, under the Disability Discrimination Act, before the first kiosk is sold; no lawyer has seen it. The portal's touch setting already says it | Decided before: K11. The lawyer's check is owed before the first sale |
| 12 | In a Chrome tab on a touch computer the map takes touches with none of the device's lockdown around it | Anyone can leave the map for the whole browser and the computer | **Accept for trials and demonstrations only.** `docs/wayfinding-kiosk-installation.md` section 1 says never to use a Chrome tab; from the first kiosk at a site, a public kiosk is TINNOX's Linux player with the touch image | **Accepted:** RES-155 |
| 13 | The device's own log can show the first touch after each start of the browser, because the page gets the focus then (seen in a container, section 14.39; not on a device). It is sent nowhere and is lost with the log | Someone with TINNOX's key to a test device could tell when that touch was, once a day, and nothing else. A field device has no such login | **Do not accept: remove it.** `focused` comes out of the report and the log before the pilot, whichever signal the panel test picks | **Not accepted.** Open until `focused` is out, before the pilot |
| 14 | Where Chromium writes a crash dump on the image is not known. It would hold the page's memory, a visit's included | Believed to be in memory and gone at the next start, and never sent | **Do not accept yet.** Step 4.6 looks, as the note's section 8.10 says; it costs one look during the panel test | **Not accepted.** Open until step 4.5 |
| 15 | A kiosk can be dead to the touch, and nobody is told: a panel that also reports keys is shut off whole; an ordinary image or an older player takes no touch; a panel's size may not fit | The map shows as on any screen, without "Touch to find your way". The portal does not say it, and a push does not either. Nothing leaks | **Accept, if** the installer checks that "Touch to find your way" shows and that one touch works: `docs/wayfinding-kiosk-installation.md` section 5, check 9 | **Accepted:** RES-156 |

**The privacy draft** (`docs/wayfinding-privacy-draft.md`) has the kiosk's paragraph and what each sentence rests on. It says two things the note's proposal left out: how long the screen keeps a visit whose visitor walked away, and that the code also holds the choice to avoid steps, which can say something about a person. It stays a draft until a lawyer has read it.

**Security review.** The `security-review` skill on the whole branch, by a fresh Opus 5.6 reviewer, 23 December 2026, at 95dfb145, by reading. No High or Medium vulnerability in the code. Three Mediums where a document or a proof said more than the code holds, and seven Lows:

| Finding | Answer |
|---|---|
| M1: the privacy draft and the protocol named one trace of a visit where residual 13 lists a second | Both name it now. The paragraph for visitors speaks only of what they typed or chose, and stands |
| M2: the mutation of the gestures left the styles that stop pinch and swipe in place | Two more mutations, `kiosk-touch-handling-allowed` and `kiosk-first-paint-unheld`, take the styles and the page's first class away; the two tests of them carry B29.3 |
| M3: an element that loads an address (`img.src`) in a session's module passed every check | Planted, and it did. The source scan refuses the common ones in the session's modules now, and since the review below the two-run test sees every load, under the mutations `kiosk-picture-carries-letters` and `kiosk-style-carries-letters`. The presenter is under neither rule, and the row says so |
| L1: this paragraph was missing | Written |
| L2, L3, L4, L7: sentences on the image's answer, the second reset button, the routes a second and "alone" | Corrected |
| L5: the journey looked at the phone's POST requests only | It looks at every request of the phone, for the start and the destination |
| L6: the mutation of the lint rules covers part of them | A second, `kiosk-driver-imports-unlinted`, takes away the driver's import rule. The other rules stay tested without a mutation |

Held, by the review: every publish and push goes through the three planners that refuse a web page beside a touch map; the code's address; text as text; the endings; where touch is on; the image's guards. It adds one question for the panel test, which the run sheet already asks (line P2): a panel that presents itself as a mouse would pass the "mouse only" check.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 6c551d2d and 0ff117ad, by reading, by running the kiosk's unit and component tests and by planting all 29 mutations and nine faults of its own, eight of them caught before this fix, in a copy. The ninth, a `performance.mark` with what was typed or chosen, stays in the page's memory only; the two-run test records marks and measures now, lint refuses `performance` in the session's modules, and `kiosk-session-marked` holds it. No Critical or High; two Mediums (two more loads the scan could not see; the label over the route) and seven Lows, fixed. Unverified: anything on a panel or a device.

**Not verified.** Nothing ran on a device, on the image's Chromium and compositor, or under a finger: steps 4.5 and 4.8. No migration, grant, allow-list entry, shortcut or dependency.

### 14.39 Phase 4, step 4.6, before the panel test: the restart of a covered page, switched off, and the gestures by script (2026-12-23)

What step 4.6 can have ready before a touch panel is on the desk. No decision of `docs/wayfinding-kiosk-design.md` changes, and no flag or policy key is anywhere: they wait for step 4.5.

- **The restart of 8.11 is built and off** (`apps/player-supervisor/src/watchdog.ts`). `IN_FRONT_SIGNALS`, the list of what a page must say of itself to be in front, is empty, and `covered.test.ts` holds it empty. Line 20 of the escape list turns it on: whoever has its result puts the proved signal into that list and changes that test. Until then it is no control of T31.
- **It follows 8.11:** only on a touch image, only after this load of the page has said "in front", two reports in a row 10 seconds apart, through the watchdog's own action, counted in its ladder. The second report counts from 9 seconds after the first, so that a timer a little early does not make it three.
- **Two rules the note does not have**, both to restart less. In an update's trial a covered page is left alone until the trial is over: a visitor could otherwise fail an update by covering the page. And after a restart that did not come, the same load is asked for again only after the watchdog's 120 seconds.
- **How a new load is known:** its first report says nothing of the page. That was so already, and is now relied on. Nothing changes in the page or in what it sends.
- **Two gaps, for the residuals of step 4.7.** A page already covered when the supervisor itself restarts is not seen, since that supervisor never heard it say "in front". It stays covered until the browser next restarts, at the latest at 03:30. And a page covered within about its first ten seconds is never restarted: its first report says nothing of the page, so it never said "in front".
- **Before the restart is switched on**, all of these: line 20 has proved a signal on a real panel; the page sends one more report as soon as the image's answer arrives, which closes most of the second gap (the first report must still say nothing of the page, or a new load is not known); `focused` is gone from the report, or the signal is not the focus.
- **G5 is `infra/player-image/pi-touch-gestures.sh`.** The test image can make a touch device with what it has; nothing was added to it. What it plays, what it needs and what was seen in a container is in `infra/player-image/README.md`, 21.6.
- **Two things seen in that container, for step 4.5 to confirm.** The page was visible and had no focus until the first touch; covered by a tab, it was hidden. So visibility looks like the signal and the focus does not, and `player_page` in the device's journal does show the first touch after each start of the browser, which 14.37 says must be settled before a pilot. And on Chromium's own pages a hold opened a "Copy" menu and a spread zoomed.

**Not verified.** Nothing ran on a device or with a panel. No migration, grant, residual, allow-list entry, shortcut, dependency or image package.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 8a026cdc, by reading, by running 329 unit tests and by planting 15 faults in a copy. No Critical or High; Lows only for this part, fixed: the second gap above was not named; four planted faults passed the tests, and each now fails one (what the ladder forgets at a silence, the hour that arms the device restart, and the two lines of `main.ts` that hand the watchdog the page's facts and the image's answer); the script did not say that nobody has run it on a Pi; the comment on the page's facts said that they hold nothing of a visitor; and the run sheet of step 4.5 still said that the script and the restart were to be built. Unverified: everything on a device or a panel.

### 14.40 Phase 4, before the pilot: the installation page and the pilot's sheet (2026-12-23)

Documentation only. No decision of `docs/wayfinding-kiosk-design.md` changes.

- **`docs/wayfinding-kiosk-installation.md`**, for the person who mounts a kiosk. The design note gives it to step 4.7 and wants it before the pilot. This repository has no folder for installation guides; its one other guide, `docs/led-install-runbook.md`, lies in `docs/`, so this one lies beside it, with a row in `README.md`. Every figure is the note's, and what nobody has proven is marked.
- **`docs/wayfinding-step-4-8-run-sheet.md`**, the pilot. The thresholds marked (p) are proposed, for Michael. Its words on consent and privacy have not been read by a lawyer.
- **Found while writing: pairing again (K10) is done with a mouse that nobody can see.** The image draws no pointer (`infra/player-image/README.md`, 14.9), and it shuts off a mouse that has keys on the same node (14.8). The way in the page is the button's own background, which lights up under the mouse (`button:hover`, `apps/player-web/src/styles.css`). Line 33 of the escape list should try exactly that, with the mouse a technician would bring. If it is too hard, how a kiosk is paired again is a question for Michael.
- **One reading of the note:** its "lower edge of the panel" is taken as the lower edge of the picture, not of the frame, because the page starts its controls from there.

**Not verified.** No kiosk exists; nobody has followed either paper.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 5e2b63fc, by reading, by running 329 unit tests and by planting 15 faults in a copy (the tests and the faults are of pull requests 293 and 294, reviewed with this one). No Critical or High; three Mediums and four Lows for these papers, fixed. Mediums: that a kiosk comes back by itself after a power cut is not established; on an upright panel the pairing page, and the mouse with it, lie on their side; and the words read to the people named 15 minutes for everyone and did not say that somebody walks behind them. Lows: a person in a wheelchair could have been sent towards a stair; the typed results that stay were not named; the privacy sentence for the customer had no mark that no lawyer has read it; and `focused` must be settled before the pilot. Unverified: everything on a device or a panel.

### 14.41 Phase 5, steps 5.3 and 5.4: a map's history, an earlier version published again, and the export (2026-12-23)

**What existed.** The list of versions with its status, and a publish that refused every version published before (409 `already_published`). The database already allowed the rest: 0027 sets a version's publish columns once, and lets the map name any published version. So no migration and no grant.

**Publishing an earlier version again.** The same route, key (`map.publish`), confirmation and `replacesVersionId`. The request carries when the member saw that version published last (`again: { publishedAt }`, `WayfindingPublishRequestSchema`). Without it, an earlier version is refused as before; with another time than the version's last publish, read under the map's lock, the answer is 409 `stale`, with its audit row. So a page left open, or a request sent twice, cannot bring back a map somebody has withdrawn: the first request made a publish the second did not see. (As first built, `again` was only `true`, and a repeated request could.) The stored document goes through today's checker, and its public part is derived again. That must give the very bytes stored at the first publish, compared by SHA-256; if the rules have changed since, the answer is 409 `check_failed`, and the member downloads the version, imports it and publishes the new one. The version's row is not written; the map names it, and the audit row is the one every publish writes. A version is not copied, so its hash, its phones' cached copy and the players' files stay valid.

**When and by whom.** The list says when each version was imported and last published, and by whom. The row holds the first publish only, so the last one is read from the audit trail (`wayfinding.publish`, success), and from the row when the trail no longer has it.

**What changed.** `compareWayfindingMaps` (`packages/domain/src/wayfinding-difference.ts`) compares two documents by reference and counts, for each layer, what was added, removed, renamed, is now hidden or now public, and otherwise changed. A path may have no reference; one drawn another way then counts as one removed and one added, and the dialog says so. The portal reads both documents by the route that needs `map.write` and shows counts only, never a name, so a member without that key does not see the comparison.

**What a publish says first.** For every publish, not only an earlier version's: the links that start at a place the version does not show (the publish is refused), the Wayfinding apps that stand at one (their next push is refused), the places visitors can find now and not on this version (ten named, the rest counted), and that screens keep their map until the next push. The Wayfinding apps are read each time the dialog opens, and the member cannot confirm before they are read, or before the dialog has said that they could not be.

**The export.** Made in the browser from the document route that exists, so there is no new route and no file on the server. It needs `map.write`, works while the organisation is read-only or wayfinding is off (it is a read of what the customer owns), and the dialog says the file holds the hidden places and paths.

| File | What it is | Imported again |
|---|---|---|
| GeoJSON | One valid `FeatureCollection` (RFC 7946) of every feature, each with its layer in `properties.layer`, and `format` beside the features | In the import dialog: the same document |
| IMDF | A ZIP: `manifest.json` and one `<type>.geojson` for each type | Not in the import dialog, which reads no IMDF yet, and the download dialog says so. By the domain's importer only (`importImdf`), and then not the same map: see below |

The document itself is six collections in one object, which is not GeoJSON, so the first build's file opened in no other tool. One collection was chosen over a ZIP of six valid files because it is smaller to write and to read back (`apps/portal/src/lib/wayfindingGeojson.ts`), and a tool opens it as it is. A file in the format 2 form still imports.

What an IMDF file loses or changes, by the mapping table (R06 to R17):

- Left out and counted in the dialog (`leftOut`): every path; entrance connectors, those for vehicles only and lifts that are not step-free; places of kind gate, dock, weighbridge, assembly point and kiosk, a room or office no area can name, and a business or amenity in no exported area; hidden connectors, and hidden places on a public level outside a hidden area.
- Changed, and not counted: a reference that is not a UUID comes back as a UUID (the same one on every export); a public place in a hidden area comes back hidden; a two-way escalator comes back as two one-way ones; an area of kind building comes back as other, and one of kind shop as a room unless a business is in it; a place that becomes an area's label takes the area's reference, and its name where the area has one.
- Dropped, and not counted: a connector's name, its `max_height_m` and its mode `both` (comes back walk); a place's category, logo and opening hours (ours are the door's own words, IMDF's a notation); an area's category.

IMDF asks for a venue's category and address, which a map does not hold, so the dialog asks for them and puts them into the file only. The dialog then says how many places, paths and connectors were left out. The ZIP writer is the project's own (`apps/portal/src/lib/zip.ts`: stored, not compressed, held byte for byte against Python's `zipfile`), so there is no dependency. It refuses any name but `manifest.json`'s and `<type>.geojson`'s form, so no archive can leave its folder. The file's own name is the import's day and the first eight characters of the version's id: no text of the map is in it.

**Two faults found and fixed.** Both were on `main`.

- The publish dialog could show the places of the version opened before it while the next one was loading, or when its read failed, and let the member confirm it (`useCheckedVersion.ts`). It now shows nothing until the version's own document is read.
- `exportImdf` gave a business a made id when its reference is a UUID, because its anchor had taken that id first. An imported archive exported and imported again then had other references for its shops and cafés, and links and Wayfinding apps name a place by its reference. The anchor and the address now take made ids, and the business keeps its own, as R16 says.

**Tests.** The route: `apps/api/test/wayfinding-history.integration.test.ts`. The comparison and the round trips: `wayfinding-difference.test.ts`, `wayfinding-imdf.test.ts`, `wayfindingExport.test.ts`, `zip.test.ts`, `wayfindingHistory.test.ts`. The page and its dialogs: `WayfindingHistory.test.tsx`, `ExportMapDialog.test.tsx`, and the accessibility scans. No migration, grant, residual, allow-list entry, shortcut or dependency.

**Not verified.** The IMDF file has not been opened in Mappedin or another tool, or in Apple's own validator. The GeoJSON file has not been opened in another tool either; its form is held by a test. A map near the size limit has not been downloaded, and the dialogs were looked at on a phone's width in a browser only.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 97e2c819, by reading, by running the changed unit and component tests and by planting 14 faults in a copy. No Critical, High or Medium; five Lows, fixed. Unverified: the IMDF file in another tool, the phone's width, a map near the size limit.

### 14.42 Phase 5, step 5.2: closures (2026-12-23)

**Built** (Opus 5.6, to the directing session's brief). A member with `map.write` closes paths, lifts, stairs or doors of the published map for a time. A phone that opens the map from then on is routed round them, with no publish, and by them again once the closure ends or is ended. No new table, `sec.*` function, check, residual, allow-list entry, `// shortcut:` or dependency.

- **Migration 0034** (written as 0032; renumbered twice at the merges of 24 December 2026, because `0032_play_totals.sql` and then `0033_layout_zone_names.sql` reached `main` first) gives `tinnox_app` two grants on `wayfinding_closure` and nothing else: `INSERT` of the organisation, the map, the two lists of references, the reason, the start, the end and who made it; `UPDATE` of `cleared_at` and `cleared_by`. So the id and the creation time stay the database's, a new row cannot arrive already cleared, and nothing of a closure but its clearing ever changes. No `DELETE`.
- **The routes** (`apps/api/src/routes/wayfinding-closures.ts`): list (`org.read`), add and end (`map.write`). The list gives what is in force, what is to come and what ended in the last 7 days (at most 50), and the places the organisation's screens stand at and its active links start at. An add names the version it was made from.
- **What it cuts off** (`packages/domain/src/wayfinding-closure-effect.ts`): which public places could be reached before and cannot be with this closure and every other of the same time, on foot, step-free and by vehicle (a vehicle of every height the map tells apart: one under the lowest clearance, and one as tall as each clearance a way for vehicles names, since the lowest car is the one a closure hurts least; what any of them loses is said and counted under "by vehicle"), from the entrances and gates, from the places of the screens and from those of the links; and from which nobody can get back out to an entrance or a gate (only the down escalator closed: everybody still gets up). The API works it out itself, in the worker that checks imports, and refuses what cuts places off (409) until the request confirms it; the same when it cannot be worked out: no entrance on the map, or too much work (about a second, counted in places, paths, starting places and heights of vehicle), so a hazard can be closed on a map of any size.
- **A publish never opens a closed path unsaid.** A closure holds references, so a version that renames, splits, redraws or hides a path leaves the closure closing nothing, or only a part of what it closed. Two things are judged under the map's lock, for a first publish, one again and one after an edit alike, each with 409 `conflict` and a denied audit row. First, the request names in `closuresSeen` every closure in force or to come that the dialog showed; one that is not among them, such as one added while the dialog was open, refuses the publish (`closure_unseen`), whatever it closes. Then a closure of which any path or connector is missing from the new public part, or is there with another line or another level, refuses it (`closure_reopened`) unless the request names that closure in `reopensClosures`. "Another line" is decided from the two public documents, the published one and the new one (`wayfindingSameWays`, `packages/domain/src/wayfinding-same-ways.ts`, which the portal asks too): the same points in the same order or in reverse, each within a tenth of a metre, on the same levels. With nothing published there is nothing to compare, so every closure needs its tick. Both lists hold ids only, at most 50; the success row counts what was accepted (`closuresReopened`). The dialog lists every closure: those to tick, with what may open and until when it was closed, and those still closed on this version. It waits until they are read, and reads them again after either refusal. A closure of something that visitors' map lacks and the new version has (an earlier version published again after its closure was accepted as opened) closes again from the publish: that needs its tick too, in those words.
- **What the standing closures cut off on a new version** is worked out and said by the publish dialog, before the confirmation: a closure was judged on the map of its day, and a version without the lift it left open makes the closed stairs the last way up. The dialog asks the same route finder about the new public part with everything that every closure in force or to come closes, as if all at once, from the entrances and the starting places the server lists, and shows a danger banner with the places cut off, or says that it cannot be worked out. The server does not judge this and does not refuse the publish for it: the dialog's warning is the whole measure, as Michael decided on 24 December 2026 ("Publishing a version that makes a closure cut places off: warn, don't refuse."). Because it is the whole measure, the confirmation is taken back whenever the closures are read again (after a refusal, or after a reading that had failed), so it is always given on the sentences shown; what the member accepted of single closures stays.
- **The portal**, on the map's page: a card with what is closed, to come and ended, "End now" or "Call off", and "End all" with one confirmation. "End now" says when another closure still closes the same thing. The picker marks what is closed already. The dialog chooses by name ("Lift A (lift, Car park, Ground, Level 1 and Level 2)", "Path between Lift A and Bay B1-11 (Car park)") in a list or on a picture of the level, takes the reason, and the times in the zone of the map's site (this browser's for a map with no site). The first press, "Check what it does", says what is cut off; the second, "Close it", saves. A change in between, or another version published, asks for the check again. Enter in the list or its search field saves nothing; when the server asks for a confirmation that the check in the browser did not (it asks with what it holds at the save), the dialog offers the tick and says so. A closure whose start has passed is ended with the careful words ("End it only when the way can be used"), whatever the list read a minute before said. A member who may close and cannot is told why: wayfinding is switched off, or nothing is published. In a read-only organisation the card still offers the closing, and says that the organisation is read-only (the decision of 24 December 2026, below).
- **The phone** says "Some paths are closed for now (a lift out of service). Routes go around them. Follow the signs.", and where no way is left "There is no step-free way between Main Gate and Alder Outfitters. Choose Walking to allow steps. Some paths are closed for now." For a closure of which its map has nothing it does not claim that routes go round it: "Something here is closed for now (a hazard), but it could not be placed on this map, so a route may still lead that way. Follow the signs." After a publish that was accepted with a part of a closed path open, the phone goes round what still has the closure's reference and leads along the rest: it cannot know that the rest was closed, which is why its sentence always sends people to the signs. A closure whose end comes while the page is open is dropped within a second.

**Limits, proposed here** (`packages/contracts/src/wayfinding-closure.ts`): 1 to 200 references in a closure; 50 closures in force or to come per map, the number the open sends at most; 20 added a minute per client address; at most 180 days long; a start at most 15 minutes ago and at most 180 days ahead.

**Security.**

- *Text on a public page:* a reference is looked up in the public document published then and stored as that document writes it, so what is sent holds only references that were public when the closure was made; a hidden path is refused like one that never was. The reason is a code. Nothing a member typed is stored. After a publish that was accepted with a closure's way missing, the closure is still sent with its reference, which the new public map lacks, until it ends or is ended: the phone says that something is closed that it cannot place, and the publish dialog tells the member to end it. Where the new version keeps that way as a hidden one, visitors still read its reference (public before), the reason and the end of its closure: put to the directing session as a question of T24.
- *One account closing everything* (T29): the confirmation, an audit row with the actor and the counts of places cut off, and one action to undo ("End now" for one, "End all" for every one: one request each, so one audit row each), which any Editor has, also while the organisation is read-only or wayfinding is switched off. Adding one is allowed while read-only too, and not while switched off.
- *Races:* the write decides again under the map's lock. A version published since, or another closure of the same time added since, answers 409 `stale`; a deleted map 404; a publish waits for a closure that is committing, and is then refused because the member was not shown it; the 51st of a map 409; two that end one closure end it once, with one audit row. A closure ended since only means that less is cut off than was confirmed.
- *Times* are instants, judged by the database's clock. The portal turns wall-clock times into instants in the named zone, and refuses a time that summer time skips.
- *Size of the public answer:* 50 closures of 200 references of the usual length add about 670 KB before compression; a test holds it under 1 MiB.
- *An id in `closuresSeen` or `reopensClosures`* is never looked up: it is compared with the map's own closures, so one of another organisation reads as one never issued.
- Control B27.9, with eight recorded mutations.

**Choices the plan left open** (Michael may overrule each): vehicles are counted too, and the starting places of links count as places visitors set out from; an area cannot be closed as one, its paths can; the picture is a second way to choose and not the only one, and is hidden from a screen reader, which has the lists.

**Limits to know.**

- *Paths without a reference.* A map file may leave them out (no customer map is known to, and a map TINNOX prepares gives every walk one: DEC-63). On such a map only the lifts, stairs, escalators and doors can be closed. The dialog says so and what to do.
- *A page that is already open.* A closure added, or ended early, after a phone opened the map is unknown to that page until it is opened again; the same for one that was still to come. The portal says so. To ask again whenever the page becomes visible was considered and not built: the only public route is the open itself, which sends the whole map and counts as a visitor's open, so it would need a second public route.
- *The confirmation is a yes, not a list.* When another member adds a closure between the check and the save, the request that already confirmed is judged with both and may cut off more than was read. The audit row has the true counts.
- *A reference used again for another path* closes that path and opens the first. The server refuses such a publish until the member accepts that closure, as it does for any other line or level; with nothing published it cannot compare, and asks for every closure. Accepted, the closure closes the other path until it ends or is ended.
- *A read-only organisation* can add a closure as well as end one, decided by Michael on 24 December 2026 ("After a licence lapses: staff can still close a path or lift."): the add's row in `ROUTE_PERMISSIONS` is `always`, as clearing an emergency message is, and the card offers "Close something" and says that the organisation is read-only. Nothing else of a map opens with it: creating, importing, editing, publishing and making links stay refused, and the add is still refused while wayfinding is switched off.
- Closures are kept for good, as versions are (6.1), and no index serves the ended ones.

**For Michael: screens and kiosks.** A screen holds the map it was pushed and knows no closure. A screen without touch draws no route, but its directory gives a walking and a step-free time for each place, which a closure can make wrong; the code on it opens the phone's map, which knows the closure. The touch kiosk (steps 4.2 to 4.4, merged on the same day and not yet at any site) draws routes, so there a closed path is drawn as the way.

| Option | Manifest and devices | Offline | Safety |
|---|---|---|---|
| (a) The portal says plainly that screens and kiosks do not know the closure, and to put up a sign. **Built in this step** | None | Nothing changes | A kiosk sends people to the closed place; only the sign stops them |
| (b) A push carries the closures in force and to come in the manifest, and the player applies them by its own clock | A new field, so a new manifest version once a player that reads version 7 is released, and with it a new stored-state level: two device releases | Works, and an end that was known at the push is kept | Every closure and every early end needs a push of each screen (DEC-33). A forgotten push after the add leaves the closed path in use; after "End now" it sends people a long way round, which is the harmless side |
| (c) The player fetches the closures of the map it shows, about once a minute | No new manifest version. A new device route under the device credential, closed to other organisations' maps, and one device release | Keeps the last answer and lets each closure end by its own time; a closure added while it is offline is unknown | Acts within a minute with no push. It changes what a screen shows without a push, which DEC-33 does not foresee, so it needs Michael's word |
| (d) Touch stays off at real sites until (c) exists | None | Nothing changes | No kiosk draws a route, so none draws one through a closed place; the directory's times can still be wrong |

**Recommended:** (a) now, and (c) with the touch kiosk, before a kiosk that draws routes goes to a site, which makes (d) the rule until then; not (b), which costs more releases and still depends on somebody remembering to push.

**Decided by Michael**, 24 December 2026, through the directing session ("Accept all" to its ten recommendations): on touch kiosks the portal says plainly that screens do not know closures and to put up a sign, which is (a), as built; an automatic check comes later as its own work, before any customer gets a touch kiosk.

**Decided by Michael**, 30 December 2026 ("Accept all"): (c), for screens with and without touch, as DEC-62; the design and its answers are in `docs/wayfinding-kiosk-closures-design.md`, which also settles the three things below.

(c) leaves three things to decide: whether the last answer must survive a restart with no network (it then has to be stored on the device, or a kiosk that restarts offline knows no closure); what a kiosk does when its answer is old (goes on drawing routes, says that closures may be missing, or stops drawing routes); and the device's clock, by which each closure starts and ends, and which can be wrong.

**Tests.** The effect and its bounds (`wayfinding-closure-effect.test.ts`) and the reach it rests on, held to the route finder's own answers by a property test; the contracts; the migration, with what each grant does not allow; the routes and seven races against a real database; the registers of roles, licence, audit failure and cross-organisation ids; the portal's card and dialogs, the held-save table and the accessibility scans; the phone's sentence; and end to end, an Editor closes Lift A, a phone is routed by Lift B, and by Lift A again after "End now" (`tests/e2e/27-wayfinding-journey.spec.ts`).

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 2ee041de, by reading, by running the changed tests and by planting 13 faults in a copy. No Critical; two Highs (a publish that silently opened a closed path; two missing register rows), two Mediums and five Lows, fixed. Unverified: a real phone, a very large map on the real server. Its fixes were reviewed again by the same reviewer at f66b081c: one Medium (a closure added while the dialog was open, on a path split under its old reference) and one Low, fixed. Fable 5.2 reviewed the same head on 24 December 2026, with a review of the portal and one of the route code beside it: locks, time, tenant isolation, audit and the migration held; one High (the end-to-end case stopped at its first click, so it had never run to its end in CI), Mediums (an instruction read by a Viewer; a standing closure that cuts places off on a new version, unsaid; Enter in the picker saving the closure; a closure that applies again on a publish, unsaid; "Call off" for a closure already in force; only the lowest vehicle asked about) and Lows, fixed here, with the closure while read-only as Michael then decided it. A last review for the directing session at 4a6673bc, 24 December 2026: nothing in the server half; in the portal one Medium (the confirmation still stood when the closures were read again, so a second press could publish under a warning the member had not seen) and five Lows on words that were not true in every case (a published map not read called "no published map"; closures never shown said to have "changed"; a closure of something neither map has; a closure called off before its start; the end dialog on a clock that stands still while the computer sleeps), fixed.

### 14.43 Phase 5, step 5.1: editing the places of a map (2026-12-23)

**What a member does.** On a map's page, in the Versions card, "Edit places" opens an editor. The member finds a place by its name, code, level or kind, changes its name, kind, code, opening hours, audience or position, sees every change with its own undo and what it does to others, and saves. The result is a new draft that an Admin or Owner publishes as before.

**How a draft lives: as a version, and before that in the browser.** Saving sends the whole edited map to the import route that exists, `POST /api/wayfinding/maps/:id/versions` (`map.write`), and the API judges it as a file from a stranger: the strict schema, the checker, the size and number limits, the audit row `wayfinding.version_import`. Work in progress is a list of edits in the tab, held by the portal's draft guard, which asks before the page is left. No table, migration, grant, permission, residual or dependency. The points the step had to check:

| Question | Answer |
|---|---|
| Two members at once | The import takes an optional `versionsSeen`, how many versions the page saw the map have. When another came since, the API answers 409 `stale` under the lock it already takes to count versions, stores nothing and writes a denied audit row with the closed reason `stale`. The page keeps the edits and offers to put them on the newest version. An edit names a place by its reference, so it changes that place and nothing else. The page takes the new number of versions only with the newest version open: when the member picks another one under "Start from" and one was added meanwhile, the newest opens instead and the page says so. Where the newest version holds another value than the one the edit was made on, the list says so at that change. A count, not a version's id: it tells a caller nothing about another organisation, and versions are never deleted one by one |
| The version limit | Each save uses one of the 50 versions a map may have, for good. The page says so from 40 on, and does not save at 50. **Open, for Michael:** a higher limit, or removing old drafts (TR-86) |
| The size limits | An edited map passes the same 8 MiB limit as a file |
| The audit | The row of an import. It says who and which version, not which places changed: the two stored documents do |
| The history (step 5.3) | An edited version stands in the list as an import by the member. Nothing marks it as made in the editor |
| An answer that is lost | The page reads the newest version: when it holds every change, the save went through and the edits are settled; otherwise they stay |

**The edits as data.** `WayfindingPlaceEdit` (`packages/contracts/src/wayfinding-place-edits.ts`) sets one thing of one place, named by its reference, or adds a whole place (14.65) or removes one (14.74), and `applyWayfindingPlaceEdits` (`packages/domain/src/wayfinding-place-edits.ts`) applies a list to a checked map and gives back a checked map, or a refusal for each edit in plain words. No edit can change a reference. Step 5.6 (places as a spreadsheet) uses the same two.

**Position.** By dragging on the picture, or by two number fields in metres east and north of where the version has the place, which take the arrow keys. A drag moves in steps of 0.1 m, a press of a field's button 0.5 m. What the checker demands decides: a place stays inside its level's outline and near enough to a path visitors may use. A drag that breaks this is put back with the reason; a typed value stays with the reason at the field, and nothing can be saved until it is right. The picture is drawn by the portal: `packages/app-render` draws a whole screen of the public part, with no hidden place and nothing to take hold of. It takes no focus, because the list and the fields do everything it does.

**What a change does to others**, before saving: a place that becomes public; a Wayfinding app that stands at a place now hidden; a link that starts at one; a place moved at which an app stands (its "You are here", arrows and times change at the next push); a place that becomes a lift, stairs or an escalator, which directories leave out; a directory category left with no place; a place that loses a route it had, and where links with no start begin (both 14.77); the room of a hidden or renamed place (below); and the checker's new warnings. The apps and links are read again with every version opened. The checker runs when the typing pauses (0.3 s), and a save waits for it.

**Threat T24.** An Editor's save makes nothing public. The publish dialog now names, above the confirmation, every place that becomes public and that visitors do not see now, and every place they see now that gets another name, code or level, and the confirmation waits until that comparison is made; when what visitors see now cannot be read, or nothing is published, it says that instead. **A fault found on the way and fixed:** the dialog kept the last version's places while another version's were read, and when that read failed. A member could have confirmed one version on the sight of another (`useCheckedVersion.ts`; two tests that fail on the old code).

**A place's room (T24).** What is drawn for a shop or an office is an area, a feature with a name and an audience of its own, and hiding or renaming the place changes nothing of it: visitors would still see the room under the old name. In the invented shopping centre 56 of the 121 places have such a room. The editor says so before the save, the publish dialog before the confirmation, each naming the room, and the checker has a new warning for a file (`hidden_place_room_public`: a public area with the name of a hidden place of its level). A place's rooms are the public areas of its level that it stands in or that have its name or its old one (`packages/domain/src/wayfinding-rooms.ts`), without a corridor, lobby, building outline, yard or car park that merely holds it, and without the room of another public place. The checker's warning looks at one hidden place for each name of a level, so the import dialog can miss a room that the publish dialog names. A warning, never a refusal. **Open, for Michael:** whether hiding or renaming a place should change its room too. The list of edits is closed but can take one more, for an area by its reference, and the helper already gives those references.

**Opening hours.** The format had none. `hours` is one line of text, at most 120 characters, on a place of the organisation's map. It is left out of the public part, because the players of releases 0.10.0 and 0.11.0 read that part strictly and would refuse the map. The field's hint says that visitors do not see opening hours yet. **Open, for Michael:** showing them needs a new manifest version for screens, or the phone page alone first.

**Left out on purpose.** A place's category, logo and level, and adding or removing a place: hide it instead, which keeps its reference for links, screens and closures. (Changed on 27 December 2026: a place can be added, with its category; 14.65. Changed again on 29 December 2026: a place can be removed, except an emergency place; 14.74.)

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 2115182b, by reading, by running tests and probes and by planting 12 faults in a copy. No Critical or High; two Mediums (the guard between two editors; a hidden place's room staying public) and seven Lows, fixed. Unverified: a finger on a real phone, a screen reader, typing on a map at the format's limits.

**Tests.** The edits and their refusals (domain and contract), the page's logic (`apps/portal/src/lib/wayfindingPlaces.test.ts`), the editor as a member uses it (`PlaceEditor.test.tsx`), the rows of the held-save table and of the accessibility scans, the 409 in the API's integration tests, and the journey: an Editor renames a shop and changes its hours, a phone keeps the old name until an Admin publishes, then shows the new one under the same reference; and two members who change places at once, whose newest draft holds both changes.

### 14.44 Phase 5, step 5.6: a map's places from a spreadsheet (2026-12-23)

**Built** (Opus 5.6, to the directing session's brief). No migration, grant, residual, allow-list entry, `// shortcut:`, route or dependency: the CSV reader is our own. It stands on step 5.1's edits (`applyWayfindingPlaceEdits`) and on its `versionsSeen` check of the import route. Since 30 December 2026 a list can also add hidden places (14.76); what this section says of places that are there still holds.

- **The reader** (`readWayfindingPlaceList`, `packages/domain/src/wayfinding-place-list.ts`). Text into rows, or one plain refusal with the row's number. Commas, semicolons or tabs, whichever makes the header row name the most columns; quoted cells with quotes and line breaks in them; a byte order mark; CRLF, LF or CR. The columns are found by name, in any order. The cells themselves are read by `parseDelimitedText` (`delimited-text.ts`), moved out of the Directory app's `parseTable`, which now calls it: one tokenizer, not two. A quotation mark that is not closed in its own cell, so that later rows run into it, refuses the text with the row's number, here and in the Directory app's paste and import, which until now lost those rows without a word.
- **The match** (`matchWayfindingPlaceList`). One answer for each row: it changes a place, says nothing new, fits no one place, or is refused.
- **The writer** (`writeWayfindingPlaceList`). Every place of the version, hidden ones too, in the columns the reader takes, and a last column "Audience" (public or hidden), so that whoever the file is passed on to can tell. The reader does not take that column and says so. Reading the file back changes nothing.
- **The portal.** A card "Places as a spreadsheet" on the map's page, for who may change maps (`map.write`; the download also while the organisation is read-only or wayfinding is off), with "Download places as CSV" and "Update from a list" (`PlaceListCard.tsx`, `PlaceListDialog.tsx`, `apps/portal/src/lib/placeList.ts`). The dialog takes a file or pasted cells and shows every row in three lists (Changes, Left out, Unchanged) with counts, 50 to a page. Each place is shown with its reference, since names repeat. A row can be taken out. The card says how many versions are left from the fortieth, as step 5.1's editor does (`VersionLimitNotice`), and takes no list at the fiftieth; the download stays. A fault the server finds at a place is shown with the place's row and name. "Save as draft" sends the whole map made from the rows that are kept, through the import route; an Admin or Owner publishes it with the dialog that exists. `DataTable`'s selection got an optional `disabled`, so that the checkboxes hold still while the save is pending.

**The columns and their words.** Capitals, spaces, hyphens, underscores and a last `.` or `:` do not matter. A list needs Reference or Room code, and Name or Use; any other column is named on the page as not read.

| Column | Headings it is known by |
|---|---|
| Reference | reference, ref, place reference, place ref |
| Building | building, building name, building code, block |
| Level | level, level name, floor, floor name, storey |
| Room code | room code, code, place code, room number, room no, room, number, door |
| Name | name, place name, room name, shop name, shop, tenant, tenant name |
| Use | use, room use, usage, type, room type, place type, kind, place kind |

A use is one of the format's place kinds by its own name ("accessible toilet"), or one of these words: classroom, meeting room, seminar room, lecture theatre and laboratory (room); retail (shop); restaurant (food); café and coffee shop (cafe); entry (entrance); cash machine (atm); reception and information desk (information); toilets and wc (toilet); accessible toilets; lifts and elevator (lift); stairwell (stairs); defibrillator (aed); first aid room; assembly area (assembly point); car park and carpark (parking); accessible car park (accessible parking); loading dock (dock).

**Security.**

- The file is read in the browser and never sent. What is sent is a whole map, which the API checks as it checks any import from a stranger; the API trusts nothing the browser concluded.
- Limits in the browser: 1 MiB, held before a file is read; 5,000 rows; 100 columns; 500 characters in a cell that is read; a name by the format's own rule. In the API: the import's limits, unchanged (threat T28).
- Text of the file reaches the page as text nodes only, and a sentence that quotes it cuts it to 60 characters without its invisible ones. The download's name is always `map-places.csv`.
- No formula is run by us. A cell we write that begins with `=`, `+`, `-` or `@` (also after quote marks, and in the full-width forms) gets a quote mark in front; the reader takes it off again. That holds for a file opened with commas between its cells, as we write it. A name such as `x;=1+1;y` is written as it is: a spreadsheet told to split our file at semicolons would see a formula in it.
- A hidden place cannot become public: no column for it is read, the "Audience" column of a download is named as not read, and the form says so. A new name for a hidden place stays hidden with it.
- A room is a feature of its own and keeps its name when a list renames its place (threat T24, 14.43). The dialog names such rooms before the save (`roomsOfList`), ten at most and then how many more; the publish dialog names every one (`RoomsNotice.tsx`).
- The form says that a list of staff or other people is not what this is for. The card says that the download holds hidden places.

**Choices the plan left open** (Michael may overrule each):

1. Of a place that is there, a list changes the name and the use, and nothing else. A differing room code, level or building is said beside the row and not taken: the code and the level are what a row is found by, so a wrong cell there would otherwise move or rename the wrong room.
2. A row with a reference is matched by it alone. A reference the map does not have is "not matched"; the row's room code is not tried instead.
3. By code, the row's building and level must fit exactly one level of the map, by name, short name or reference. A row with no reference and no code is never matched by its name; with coordinates it can add a place (14.76).
4. Two rows for one place are both refused, however each found it, also when the name of one cannot be used. A row that could not be read at all (choice 6, or a cell that is too long) does not count: its cells may be another row's.
5. A blank cell changes nothing. A use the map does not know leaves the use as it is, with a note, and the row's name is still taken.
6. A row with more cells than the header is refused: a comma without quotation marks has moved its cells. A quotation mark that is not closed in its own cell refuses the whole file, with its row; `"A" Block` and `"A, B" Block` on one line are plain text.
7. The change starts from the newest draft when it is newer than the published version, else from the published version, as step 5.1's page does (`startingVersions`). A version added by someone else in the meantime refuses the save (409 `stale`) and nothing is stored.
8. The download is of that same version.
9. Pasting is a plain text field beside the file: cells copied from a spreadsheet are tab-separated text, which the same reader takes.
10. A reference or a room code that is a plain number is not matched while the map has another of the same value (`3.1` and `3.10`, `7` and `007`, `1E5` and `100000`; codes on the one level): a spreadsheet writes them alike, so the row could name the wrong place. The row says so and names them. This holds for either of the two, also in a file nothing was changed in: such places are changed in step 5.1's editor. The same holds for the level cell of a row found by room code: a number that more than one level has as its name, short name or reference, written differently, matches no row, and the row names them. This is so even where the row's building would settle it.
11. A name that is the same number as the map's, written another way (`3.1` for `3.10`, `7` for `007`), is not taken: the map keeps its own, and the row says so. Such a name is changed in step 5.1's editor.

**Limits to know.** A spreadsheet may turn "3.10" into "3.1" by itself, a reference as well as a room code. While the map has both, neither is matched (choice 10). When it has only "3.10", the row is not matched and says why. When it has only "3.1" and the cell once named something the map no longer has, the row is matched: the page shows the old name beside the new. A map with more than 5,000 places downloads whole but goes back in parts. Excel's plain "CSV" is not UTF-8 when it holds an accent; the refusal says which format to choose. A stray quotation mark that a later cell happens to close at its very end (`a,"Smith` on one line and `b,Pipe 6"` on the next) reads as one cell of two lines, and the text cannot say which was meant. So a row with a line break in a cell that is read is refused and says that a quotation mark may have joined two rows; a name written over two lines in a spreadsheet is refused with it. In a column that is not read, two lines are taken unless the cell also holds the list's separator, which is refused the same way: notes of two lines with a comma in them, in a comma-separated list, are therefore refused too.

**Tests.** The reader, match and writer by example and by property (`wayfinding-place-list.test.ts`, `wayfinding-place-list.property.test.ts`): never throws, gives every cell in its own row and place (held against a second reading of the same rules), reads back what any spreadsheet writes, and stays quick on text made to be slow. The Directory app's own tests of `parseTable` pass unchanged, and its import has new ones for the stray quotation mark. The portal's part (`placeList.test.ts`, `PlaceList.test.tsx`), the endpoint's `versionsSeen`, the held-save row, the dialog scans in light and dark and in each state of the save. `tests/e2e/26-wayfinding-portal.spec.ts` has a fourth case: an Editor downloads the places, changes two names, one of them of a hidden place, and saves the draft, in which the hidden place is still hidden.

**Not verified.** The end-to-end case runs in CI only: this machine's global set-up asks for a media worker with PDF documents on, which other sessions share. It passed alone at 65c79c52 and failed on the joined branch at db9b32cb, where step 5.3's case had left a third version before it; its expectation now names the three. No file saved by a real Excel, Numbers or Google Sheets was tried, only text in the forms they write. No screen reader was used.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 65c79c52, by reading, by fuzzing the parser and the match and by planting 32 faults in a copy. No Critical or High; two Mediums (a stray quotation mark that swallowed rows; a reference shortened by a spreadsheet) and four Lows, fixed. Unverified: files saved by a real Excel, Numbers or Google Sheets.

The fixes after each review and the joining were reviewed by a fresh Opus 5.6 reviewer on 23 December 2026 at db9b32cb: no Critical or High; two Mediums (three causes in CI, the rooms warning with repeated names) and five Lows, fixed. What changed:

- **CI.** The end-to-end specs 26 to 29 are spread over three parts, since together they passed the ten imports a minute the API takes. `npm run lint` is two runs, `apps/portal` with `packages` and everything else, since one run needed more than its 6 GB heap; `scripts/lib/lint-runs.test.ts` holds that no file is in neither.
- **Rooms that do not follow their places** (`wayfinding-rooms.ts`). Many places may have one name, "Vacant" for one. A room is no longer a place's by name alone while another place of the name stands in it, each room is named once, and the answer for a map of 10,000 places and 10,000 rooms of one name takes well under two seconds.
- **The publish dialog.** What could not be read is read again at each opening and on "Try again". The confirmation is taken back when what it was compared with changes. While what visitors see now is being read, it says so; when it cannot be read, it says that the rooms of renamed places are not known.
- **A name a spreadsheet shortened** (choice 11), the emergency places a screen does not list in the preview's words for a screen reader, and "1 more emergency place".

A Fable 5.2 reviewer read the server and domain half at 349cecb8 on 24 December 2026: no Critical, High or Medium, and four Lows. A stray quotation mark in a column the list does not read no longer swallows rows in silence: a cell there that holds a line break and the list's separator refuses its row, with the reason. The other three were tests that no fault could fail, now written: the room warning's level, the early stop of the search for the nearest emergency place (the allowance for where a way ends, and a vehicle's pace), a hidden place before a renamed one of a name, unknown members of a publish request's `again`, and features whose members come in another order.

The directing session found two things in the publish dialog on that head, fixed here. The dialog holds the version it replaces as the page had it when the dialog opened, for the comparison and for the request, so a colleague's publish meanwhile changes nothing under the member and answers 409 `stale`, and the page says what changed. And when the answer of a publish is lost and the map read again shows this version as what visitors see, published at another time than the member saw, the dialog closes and says so, in words that hold also when it was a colleague's publish of the same version.

A Fable 5.2 reviewer of the portal's places code read the joined branch at db9b32cb on 24 December 2026, by reading: no Critical or High, four Mediums and twelve Lows. Three Mediums are fixed here:

- The editor no longer says that a place "is no longer listed in the directory" when it becomes a first aid room, a defibrillator or an assembly point: a directory lists those first.
- The place editor of a read-only organisation says that nothing can be changed, offers no save, is not marked busy, and lets either version be looked at.
- The card "Places as a spreadsheet" is shown to who may read a version's document (a member who may change maps, also while the organisation is read-only or wayfinding is switched off), with the download alone; "Update from a list" needs that the map can be changed now. A list that is open when that ends stays open until the member closes it: the API refuses its save and says why.

Left to that reviewer, after this pull request and the closures' merge: the fourth Medium (the editor sorts every place again at each render once a draft exists), the Lows and the simplifications.

A Fable 5.2 reviewer read the portal, phone and kiosk half at 349cecb8 on 24 December 2026: one High, four Mediums and sixteen Lows. Fixed here:

- **The phone's "nearest" (High, step 5.5).** Any usable fix pinned the answer for good: a first fix 40 m off, or the place the phone was at ten minutes before, sent a person to the further defibrillator. An answer now stays only once it rests on a good fix that came after it was asked for. One from an earlier fix or a weak one is given at once, says "This is from your last position and may change." or "GPS is weak, so this may change.", and is worked out again when a better fix comes, so the words change at most twice. It is asked again when the position is lost for good (the start before it is used) and when the position is chosen as the start again. After that it does not change as the person walks, as before.
- **Rooms and paths that become public** (publish dialog). A room, path or connector that visitors do not see now is named or counted beside the places, the notice is a warning, and a hidden place's room that is new on the visitors' map is said to become public, not to stay. Every room that does not follow its place is named there, while the place is still in the map: the room of a removed place is named in the editor only, before the save (14.74). The list dialog still names ten and counts the rest.
- **The phone at 1280 wide.** The rule that makes room for the emergency buttons is for the narrow layout and the destination picker only, so the map keeps its height beside an open picker.
- **A screen's emergency row.** Only the level's name gives way; where the row says what the place is, the step-free words stand on a line of their own, as on the kiosk.
- **Search.** "emergency" names no kind, so a place whose name holds it (the Emergency Department) is listed before the places found by their kind alone, however many there are; "aed" or "evacuation" still give those places first. "Meeting point" finds an assembly point; "meeting" alone does not, because of meeting rooms.
- **Small ones.** Enter at a row's box or at "Rows to show" no longer saves a list; a row taken out stays out while the pasted text is changed; the chosen row of the editor's list is readable in dark; the note "visitors see nothing now" leaves with the next publish or withdrawal; the export's warning names no paths for IMDF; a level a spreadsheet shortened (choice 10).

Not fixed here: a lost save of the place editor that went through and is said to come back as unsaved (not reproduced from its one line; the existing test of that case passes), and the "another value here" note, which compares every change with the first version changes were made on (it needs a record for each change of the version it was made on). An ordinary row of a screen's directory with a long level name still loses the end of its step-free words: those rows were to keep their bytes.

An Opus 5.6 reviewer read those fixes (349cecb8 to 3fd11956) on 24 December 2026, by reading and by planting 24 faults, of which the tests caught 22: no Critical or High, two Mediums and seven Lows, and one end-to-end test that read the publish dialog before its readings had ended. Fixed here, each with a test that failed first:

- **The phone's "nearest" with nothing to go back to.** With no kiosk and no place chosen as the start, a position lost for good, or "My position" chosen again on a rough fix, left "Nearest defibrillator" with no place. The place of the answer before now stays, with "This is from your last position and may change.", and the next usable fix works it out again. A place chosen by its name, or the nearest of another kind, is never kept so.
- **Which fix is where the person is.** The page gives the time with each press. A good fix of the last 5 seconds (`SESSION_LIMITS.freshFixMs`) when the nearest is asked for counts, so the answer is theirs at once and is not dropped at the next fix. When the way of travelling or what is closed changes, the answer worked out again stays only if it rests on a fix from then on: after ten minutes away, "Avoid steps" no longer makes an answer from the old position good for good.
- **One comparison at a publish** (`publicChange` in `apps/portal/src/lib/wayfinding.ts`): the public part of the version against the public part visitors see now, for places, rooms, paths and connectors, in place of three functions. With nothing published it is compared with an empty map, so at a first publish and after a withdrawal the public rooms are named, the paths and connectors counted, and the room of a hidden place "becomes public" (it was said to "stay", which a test held). When what visitors see now could not be read, the rooms are listed in neutral words ("Visitors will see 1 room or other area:", "is on the visitors’ map"), none called new. A public room that gets another name is said. A public connector that visitors get only when a hidden level is shown is counted, because the two derived public parts are compared, not the `audience` of the whole maps.
- **A lost publish found done** tells the page as an answer does, so the page's note of what changed leaves. The tests now fail without either half of that rule (the same version, at another time): the fixtures' two publish times differ, and the cases of another version and of the same time are added.
- **The list: a row taken out** stays out by its place's reference, not by its row number, so a line pasted above it changes nothing.
- **A screen's emergency row on a square screen with a code** (1080 by 1080): the list was 24 px too low for the heading and one row of three lines, and the row was cut. Where the list is too low for one row under its heading, the map above gives the height, up to 15 % of its own (`MAP_GIVES`); the code keeps its size. Section 14.45 says what the taller rows cost.

**Where the parts of phase 5 meet.** Steps 5.1, 5.3, 5.4, 5.5 and 5.6 went in as one pull request, and four things changed where they met:

- The publish dialog reads the published version once, for the places a publish makes public (5.1) and for those it takes away (5.3). Two reads could fail apart, and the dialog then said both that it knew what visitors see and that it did not.
- The publish dialog says once, not three times, that screens keep their map until the next push.
- A version's download is called "Download map", beside "Download places as CSV".
- The editor and the list share one notice of the version limit (`VersionLimitNotice.tsx`).

`apps/portal/src/lib/wayfindingTogether.test.ts` holds that the editor and the list make the same document of the same changes, that the history counts them alike, and that a map downloaded after such changes imports again as the same map. A version saved in the editor or from a list is still said to be "imported", as every version is.

### 14.45 Phase 5, step 5.5: emergency places first (2026-12-23)

Sections 14.41 to 14.44 are kept for the other steps of phase 5. No migration, grant, residual, allow-list entry, `// shortcut:`, dependency, format or manifest change.

**What was so before**, measured on the invented shopping centre, which has one defibrillator and one first aid room, 4 m apart.

| View | In the list | On the map |
|---|---|---|
| Screen | At the Main Entrance the first aid room came on page 3 after 22 seconds, under "Health and beauty", and the defibrillator on page 10 after 97. Upright: page 4 after 24, page 16 after 116. A place whose category the app's `categories` setting left out was not listed at all; past 120 rows one could be left out. | The first aid symbol covered half of the defibrillator's, whose name was left out: names of these kinds were the first to go. |
| Kiosk | Not on the first page of groups. The first aid room was only inside "Health and beauty". | As on the screen. |
| Phone | Fourth group from the top, below the fold, shut, with the information desk. Assembly points were under "Meeting points". | No symbol until the map was zoomed in, so none when the page opened; then hidden by an information desk or an entrance near by. |
| Search | "defib" found one by its name only; one called "Lobby" was not found, and "emergency" found nothing. | |

Format 2 has three kinds for emergencies: `aed`, `first_aid` and `assembly_point`. It has **none for an emergency phone** (question 1 below).

**What was built.**

- **One rule.** The closed list, its order and every word a visitor reads are in `packages/contracts/src/wayfinding-emergency.ts`, because `packages/app-render` may import nothing else. What works with them is in `packages/domain/src/wayfinding-emergency.ts`: the order of the places (kind, then name, then reference), the words that find them, and the nearest one.
- **First in every list.** A screen's directory, the kiosk's groups, and both lists of the phone begin with "Emergency and first aid", whatever category such a place has and whatever the `categories` setting says. On the invented centre both are on page 1 at once, in both directions. With several of a kind a screen's list begins with the nearest of each, so a long list cannot push the first aid room off the first page; the nearest without steps follow where they are others.
- **On the map.** Their symbols are larger, square for a defibrillator ("AED") and first aid (a cross), white on green with a white edge, and carry their name in bold. Symbols that would overlap are moved apart, on a screen with a line to the place where that is far; none stands under the phone's zoom buttons where there is room beside them. Another symbol or name gives way to them. On the phone they show at every zoom. In a list the words "Defibrillator (AED)", "First aid" or "Assembly point" stand beside a name that does not say it.
- **Search** finds them by "AED", "first aid", "1st aid", "muster point", "emergency" and the like, by any word that begins "defib" or one of its five usual misspellings, and with words such as "nearest" or "kit" beside those: a closed list. What is typed in full puts them first; the first letters of "defib", "first" or "emergency", from three on, put them after a name that begins with the same; other parts of a word ("ext", "mus", "point") do not find them. English is the only language there is.
- **The nearest one**, on the phone and the kiosk: "Nearest defibrillator" and "Nearest first aid" give the way by the least walking time, by the route finder and round what is closed. On the phone it waits for a start if there is none, keeps "Avoid steps", turns "Vehicle" to walking, and once found from the phone's position does not change as the person walks. If none can be reached it says so; if none was found among the nearest 120 and there are more, it says only that none was found.
- **A map with none is unchanged.** Digests of the drawn map, the directory, the kiosk's lists and the phone's lists, taken from the code before this step, are held by `wayfinding-emergency.unchanged.test.ts` and the two browser tests beside it.

**Every new sentence a visitor reads.** None has been read by a lawyer.

| Words | Where |
|---|---|
| Emergency and first aid | Heading of the list, everywhere |
| Emergency | The kiosk's heading where the whole has no room; the phone's heading is for screen readers only on a page under 608 pixels high |
| In an emergency, call 000. This map may be out of date. | Under that heading |
| In an emergency, call 000. | With a route to one of them, and under the kiosk's two buttons |
| Nearest defibrillator; Nearest first aid | The two buttons, and the phone's status |
| There is no route to a defibrillator from here. There is no route to first aid from here. | When none can be reached |
| No route to a defibrillator was found. No route to first aid was found. | When none was found and not all were tried |
| Avoid steps goes to another defibrillator. Avoid steps goes to another first aid point. | On the kiosk's route, when the nearest without steps is another place |
| This is another defibrillator, the nearest without steps. This is another first aid point, the nearest without steps. | The same, once "Avoid steps" is on |
| 126 more emergency places on the map on your phone (or: not listed) | On a screen, under the six it lists |
| Choose Walking to allow steps. Check the height, or choose Walking. Some paths are closed for now. | On the phone, under the line above, when it may be why |
| Defibrillator (AED); First aid; Assembly point | Beside a name that does not say it; on the kiosk's route before the level |
| On this map (2) | The phone's list under the buttons |

**What the plan left open, and how it was settled.**

1. An assembly point counts as an emergency place, last of the three; no button finds the nearest one, because in an evacuation the one to go to is the site's to say.
2. The signs stay as the code draws them: "AED" and a cross. The usual heart with a flash is not drawn.
3. On the kiosk's groups page the "nearest" rows come first, then the sentence about 000, then the group, which is on page 2 where the list has one column and both rows. This changes the order in section 4.4 of the design note, which says so now.
4. On the kiosk, "Avoid steps" pressed after "Nearest defibrillator" goes to the nearest without steps, as on the phone. Where that is another place the route says so before and after, and turning it off goes back to the first. A place chosen by its name stays that place. (Until the review the kiosk kept the first place, which could be a dead end.)
5. A screen lists at most six emergency places, the nearest of each kind in turn, and counts the rest in one row: with 130 of them no shop was listed. Past 100 on one level, a screen leaves the symbols where they are; on the phone, one with no room near by waits for a closer zoom. All three are for a campus, which phase 6 designs.
6. On the phone the emergency places stand first under "To", above the search field, and the map gives up some of its height while they are offered. The first button is then in sight when the page opens at 390 by 664, 360 by 640 and 375 by 553, with a title of one line. A title of several lines may push it down on the smallest.

**Questions for Michael.**

1. **An emergency phone.** (a) A new kind, with the next change of the format; recommended, since the tender's row 19 names emergency points. (b) Leave it: it is a place of another kind, found by its name only and not first in any list.
2. **000 is Australia's number.** Fine for the first customers; a site elsewhere needs another, which would be a setting.
3. **A screen that turns pages** shows them on page 1 only. Keeping them on every page would take room from every other place; not built.
4. **A `tel:` link on the phone**, so that a press on the sentence about 000 starts the call. Raised by the review; not built.

**Review.** A fresh Opus 5.6 reviewer, 23 December 2026, at 6d8e7723, by reading, by running tests, by planting 30 faults and by drawing the phone, a screen and the kiosk in a copy. No Critical or High; one Medium (the nearest one up steps with no word of one on the flat) and six Lows, fixed. Unverified: a real phone, panel or screen reader, and the start-up time on a Pi.

**What the taller emergency rows cost** (24 December 2026, after the reviews recorded in 14.44). An emergency row that says what the place is puts its step-free words on a third line, so that they are never cut. Such rows are taller, and fewer fit on page 1. Measured in Chromium with ten defibrillators that all have those words, against ten that have none: with a code, four fit in place of six at 1280 by 720, three in place of four at 1080 by 1920 and five in place of six at 1920 by 1080; without a code, six in place of nine at 1280 by 720 and four in place of six at 1080 by 1920. The rest are on the next pages. On a square screen with a code (1080 by 1080) one emergency row fits a page either way, and the map gives the list the height a row of three lines needs. The phone's "nearest" keeps its last place while there is no position and no other start, and takes a good fix of the last 5 seconds for where the person is; 14.44 has both.

**Not verified.** Nothing ran on a phone, a panel or a device, or with a screen reader; the pictures are from Chromium. The phone's page and its MapLibre map are tested in headless Chromium (`emergency-map.browser.test.ts`), with software rendering. On a 15.6 inch kiosk the heading of the open group may still be cut, as every group's is. The full integration and end-to-end suites were left to CI. White on the green is 9.1 to 1, and 5.0 on the phone's dark page.

### 14.46 Phase 4, after the merge: the kiosk reviewed again by another model, with tools (2026-12-24)

The kiosk of sections 14.30 to 14.40 was built and reviewed by Opus 5.6. Michael asked on 23 December 2026 for a second pass: "They can do the review, do the code analysis, make use of tools like static analysis or something like that, and then plan the fix and execute the fix, all using Fable 5.2". This is that pass, at `c4431bfc`, by Fable 5.2: the reading, the judgement and every fix; Opus 5.6 subagents ran the strict compiler, the strict lint and the planted faults, and their output was judged here. The earlier reviews' findings were not read first, so that they would not lead. No decision of `docs/wayfinding-kiosk-design.md` changes.

**Result.** No Critical, High or Medium. Eleven Lows: eight fixed, each with a test that failed first; one left as a limit of the first version (L7); one for the image track; one answered by Michael with words in the installation page (L10). Nothing found lets a visitor out of the app, shows the next visitor on the glass what the last one looked for, or sends anything of a visit off the device.

| # | Where (at `c4431bfc`) | What failed | What was done |
|---|---|---|---|
| L1 | `packages/domain/src/wayfinding-kiosk.ts:381`, `:390`, `:437` | The engine trusted the shape of any action: a key of 40 foreign characters went into the typed letters, a choice that was no yes or no into the view, and a group that was no group ended the session as a fault. No visitor can send one: the drawing hands back the view's own actions | `step` checks every action against the contract's closed list. A foreign one changes nothing, time goes on, and "Done" clears in any shape. A time that is not a number ends the session |
| L2 | `apps/player-web/src/core/kiosk.ts:57` | "Done" pressed while a route was being worked out arrived right behind it, was dropped by the limit of I8, and the route stayed up | "Done" passes that limit: it means the same on every screen and works nothing out, and a press that ends the session must never be lost. **A changed reading of I8** (the note's 8.3 says at most one action in 100 ms), said also at I8's own record in section 14.36; Michael may overrule it. Its test: `apps/player-web/src/core/kiosk.test.ts`, "never drops "Done": it means the same on every screen, and works nothing out"; the two tests of the limit itself still hold it for every other action, under mutation `kiosk-limits-off` |
| L3 | `apps/player-web/src/ui/presenter.ts:359-364` | A push that only turned the screen round, or moved the map's zone sideways, kept the visitor's session | What is compared also holds the zone's rectangle, the canvas and the turn |
| L4 | `packages/app-render/src/wayfinding-kiosk.ts:1053`, `:1075` | The resting box set itself `visible`, which shows through the hidden layer a map is prepared in: over the content on screen, and taking touches | The property is taken off instead |
| L5 | `packages/app-render/src/wayfinding-kiosk.ts:1046` | A session that ended while its box had no size left its whole screen in the page, unpainted, until the box had a size | Such a box is cleared at rest |
| L6 | `packages/app-render/src/wayfinding-kiosk-touch.ts:68`, `:90-93` | The five seconds of I7 were only a timer: on a busy page a lift after 7.1 s pressed the key | The lift is also judged by the two events' own times, and so is the next finger's going down: one that comes behind a finger down for more than five seconds is the first (the second review's addition) |
| L7 | `packages/app-render/src/wayfinding-kiosk.ts:690` | Three levels with wide short names (eight letters, or eight Chinese characters) take three rows of buttons and leave the steps one line a page, on the panels from 15.6 to 21.5 inches | **Left as a limit of the first version.** The first cure, the showing level alone, was wrong: only a level's button changes the level, so the other levels could no longer be reached (the note's 3.1 and 3.4). The second review found it; the line is as it was, and a test now holds that the levels beside the one that shows always stay, at five panels and with three sets of names |
| L8 | `apps/player-supervisor/src/web/assemble.ts:99` | The supervisor said `touch-1` for an image whose list also has a web feature; only the build guard kept them apart | No touch beside a web feature, and the log says why |
| L9 | `apps/player-supervisor/src/alive.ts:152` | `player_page` had no cap: a fact that changes by itself would write six lines a minute for good | At most 30 lines an hour; the thirtieth says so |
| L10 | `packages/app-render/src/wayfinding-kiosk-layout.ts:111` | The 45 mm lift of the note's 7.3 is given up silently where the map's 110 mm competes with it. An upright 16:9 panel of 350 mm to under 385 mm (15.9 to 17.3 inches) is "tall", hung at 800 mm and gets 10 to 45 mm: its top row of keys started at 869 mm above the floor. The same in a low zone of a layout | **Decided by Michael, 24 December 2026:** words only. Asked "Upright 15.8 to 17.4 inch touch panels: mount them at 830 mm" among ten recommendations, he answered "Accept all". The installation page has the third height, and the note's 7.3 and the two run sheets name it. At 830 mm the top row of keys starts at 899 mm or higher and "Done" ends at 1,101 mm or lower: within a millimetre of the note's 900 to 1,100, where the recommendation had said inside it. `wayfinding-kiosk-layout.test.ts` reads the page's lengths and holds them against the layout. The form's hint is the portal's. A low zone of a layout is not helped by a mounting height and stays as it is: a limit of the first version |
| L11 | `infra/player-image/recipe/layer/tinnox-supervisor.d/hooks/postbuild20-check-supervisor:933`, `infra/player-image/test-guards.sh:755` | Before a field image lists `touch-1`: the guard lets the name through with the watchdog's actions or the nightly restart off; one line in another hook refuses the bench switch on a field build, and CI runs no planted fault for it; a `G4:` fault counts as caught by any refusal that holds the word "touch" | **Not changed**: the guards' own test needs a built image. For the image track, with step 4.6 |

**What each tool showed.**

| Tool | Result |
|---|---|
| The type checker with `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature` and the unused-name flags, in configurations beside the repository's | 13 hits in the kiosk's files, all optional-property and index-signature style. No defect |
| ESLint's strict and stylistic type-checked sets on those files | 69 hits, none a defect (40 `dot-notation`; ten `no-unnecessary-condition` over values a closure changes) |
| Import cycles and unused exports, by a script over the TypeScript API | No cycle through a kiosk file. 35 exports no other file uses |
| `check:docs`, `check:controls`, `check:shortcuts` | Pass. `check:sast` did not run: it compares a CodeQL result, whose query pack is a download |
| 139 faults planted one at a time | 103 caught, 36 survived. Four survivors were gaps and have tests now: a second session of one driver; a fault report that throws; a lifted finger's timer; touch beside any playlist of one (mutation `kiosk-touch-beside-a-playlist-of-one`). The others are boundary values and changes that do nothing |
| Fuzzing the engine: 18 properties on drawn maps and the invented ones, with actions and times of no form | Found the wider form of L1. After the fix 14 hold. Four fail only outside what the engine promises: a clock that runs backwards, an event of no kind, and the warning's 20 seconds counted from the tick that shows it, so a route stays 81 seconds at most and not 80 |
| Fuzzing the drawing in Chromium: 300 runs of 60 pointer events, updates, resizes, timers and a dispose | Held: only actions of the view last given, never two for one event, none after dispose, nothing left at rest |
| A long run in Chromium, the heap read over CDP after a forced collection | 3,000 sessions: 10.40, 10.52, 10.53 MB at the start, the middle and the end. 6,000 mounts and disposes: flat from 1,000 on. Three made days at rest, with and without false touches: flat. Nodes and listeners came back to where they began |
| The largest maps the format allows | 20,000 features: 3 to 6 s to make ready on a loaded Mac, nearly all of it the resting screen's own preparation; about 100 MB of heap a map, and the player keeps eight. A route: 34 to 82 ms. 19,000 places with long names: a key up to 106 ms. A Pi 5 is several times slower: rows 1 to 5 of the note's section 14 are for the panel test |

**Rejected, with its reason.** A subagent reported that a second load of the page defeats the restart of a covered page (section 14.39). The ladder's arithmetic is as it said, but a second tab never reports: it waits for the first tab's lock before the platform starts (`apps/player-web/src/platform/leader.ts`). Not a finding.

**Seen and left.** The diagnostics panel's second reset button has no rule of K10 (control B29.3 says so: it needs the `d` key). On the unregistered screen the image is asked once; when the supervisor is away then, the button stays for a mouse alone. No build guard names Chromium's `master_preferences` or `initial_preferences`, and whether Chromium reads one under `--no-first-run` is not known: one more look for the panel test. `pi-touch-gestures.sh` leaves the `uinput` module loaded until a restart.

**What held, by reading and by the runs above:** every ending gives the one resting state; the drawing redraws only when what it shows changes, so a touch on no control rebuilds nothing; `touch-1` is a yes only as `true`, and the unregistered screen's button fails closed; the code's address; names as text; the page's listeners, timers and observers after a dispose.

**The second review.** An independent Opus 5.6 reviewer, 24 December 2026, at `d2791ee1`, by reading and in Chromium. Eight of the nine fixes held, and "Done" outside the limit cannot flood (10,000 alternating presses gave two drawings). One Medium: the cure of L7 cut the other levels off; it is taken back, as the row says. One Low: L6 judged the five seconds at a lift alone; the next finger's going down is judged now. Two more: I8's row of the note had no word of "Done", and has; and no test failed when the canvas was taken out of what the presenter compares (L3), and one does now.

**After the merge, one more Low (24 December 2026).** Found by review D of the layout editor (pull request 305) and confirmed here by a failing test: after a push that changes the canvas or the rotation, a touch map in a zone beside the main one drew without touch for its whole first turn. A later zone takes the new publication as soon as the main zone has loaded it, which is before the main zone has shown its first item; until then the page has no box for the later zone (LYX-01), and the presenter read "no box" as "takes no touch". `DomStage.boxInView` (`apps/player-web/src/ui/stage.ts`) is now worked out from the zone's own view, as `layoutBoxes` lays it out, and no longer read off the page: it says where the box will be. `stage.browser.test.ts` holds it against the page at every rotation, fitted and at scale 1, with and without zones, and a fault planted in its arithmetic fails there. Nothing else asks for that box.

**Not verified.** Nothing ran on a device, a panel or the image's Chromium: steps 4.5 and 4.8. The five risks of section 14.38 that Michael did not accept are as open as they were. No migration, grant, residual, allow-list entry, shortcut, dependency or image package; the pins, the levels and the manifest are untouched, and a screen without touch draws as before.

### 14.47 The route engine reviewed again: an independent judge, the fixes, and what is simpler (2026-12-24)

Card CMS-156. Michael asked on 23 December 2026 for Fable 5.2 to review, analyse with tools, fix and simplify the wayfinding app. This is the route engine's part: the graph, the route finder, the directions, the crossings and the metres (`packages/domain/src/wayfinding-graph-v2.ts`, `-route-v2.ts`, `-directions-v2.ts`, `-crossings.ts`, `-metres.ts`), and what pull requests 297 and 301 add to them. No decision of this plan changes, and neither does the format.

**What was found.** No Critical or High fault. On `main`:

- Low: a spoken distance's number had float dust (`wayfindingSpokenDistanceV2(16050).metres` was 16100.000000000002). The words were right. Fixed.
- Low: many of the guards that refuse a route which does not match its graph were never taken by a test, or only where another guard stood behind them: with "a hidden path on a public route", "a hidden connector", "a hidden place" or "connector for this profile" taken out, all 104 tests of the directions passed. Each of the 26 guards has its own line of one test now, told by what it says, and the test reads the source and fails for a guard with no line. Proven by taking each of the 26 out in turn: the test fails every time. (The review of pull request 309 found seven the first version of the test had missed.)
- Observation, closed: the directions' guard did not compare a vehicle's height with the lowest clearance of its route, so a route altered to a taller vehicle was described under a roof too low for it. The route finder never makes such a route. The guard refuses it now ("a clearance no higher than the vehicle").
- Low: a stretch too short to say after a change of level is counted in the step before it, and no test held that. It has one now.
- Low: two tests measured the wall clock. The limits test timed a graph built in 217 ms at 4.2 s while six sessions shared the machine; it reads the process's CPU time now, as the directions' cost test does, and both have a wide limit of their own (30 s), which is the clock's. The one-junction property asked for more than 20 forks among 800 unseeded stars and got 20 or fewer in 16 of 3,000 seeds; its generator now draws forks on purpose (never fewer than 70 in 3,000 seeds), and the floor stays.

In pull request 301, told to its session and to the directing one, not fixed here:

- Medium: `wayfinding-closure-effect.ts` asks about one vehicle, 1.5 m high. A closure that cuts taller vehicles off is then called harmless: with a road of no clearance and a road under a 2 m roof between a gate and a dock, closing the first leaves a 3 m truck no route, the effect says nothing is lost, and no confirmation is asked. In 890 random maps the effect was silent for a taller vehicle 41 times, and asked for no confirmation 3 times. The truck is told "no route", never sent under the roof.
- Low: `wayfindingReachV2` reads a profile of an unknown kind as a walker, where the route finder answers `invalid_profile`. Only an untyped caller can do it.

Recorded here as no fault, and wrong: `nearer` of the route finder treated distances within a micrometre as equal, which is not transitive, so of three paths whose distances from an end step by under a micrometre the order of the paths layer could choose. This note said that no map meets it, because a coordinate is kept to 1 cm. A valid map does: the distances between such coordinates come as close as one likes. Corrected in section 14.59. Not a fault, recorded: the step-free rule and `modesAdmit` are written twice, in the route finder and in the directions' guard; if one changes alone, the directions refuse a good route, which fails safe.

**The tools, and what each showed.**

| Tool | Result |
|---|---|
| The type checker with nine flags the project does not set (`exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUnusedLocals`, `noUnusedParameters` among them) | One unused parameter. Nothing unsafe. |
| ESLint's `strictTypeChecked` and `stylisticTypeChecked`, with complexity and length | Nothing unsafe. `findWayfindingRouteV2` 184 lines and complexity 57; `describeWayfindingRouteV2` 248 lines; `turnsOf` 155; `findSegmentContacts` 190. |
| Branch coverage of the engine by its own tests, by Node's inspector | 97 to 99% of code lines; what was not covered is the second finding above, and lines no checked map reaches. |
| An independent judge: random sites the real checker accepts, at latitudes 12 to 43 south; each request answered by trying every way through the document, in haversine metres, with the costs of section 5.4 restated | About 6,000 maps, 15,000 routes and 35,000 refusals: the same answer every time. It is now `wayfinding-route-v2.judge.property.test.ts`, 100 maps a run. |
| The directions against the line: left and right by cross product, up and down by ordinals, names, landmarks, sums | No fault in 15,000 routes. |
| The map mirrored, turned a quarter, moved, its layers shuffled; there and back; the derived public map | Shuffled: the same words every time. Mirrored, turned, moved: the same in 98 to 99%; the rest sit on a threshold and flip when coordinates are rounded to 1 cm again ("about 5 metres" for "about 6 metres"), never left for right. |
| 301's nearest emergency place, reach and closure effect against routes asked one by one | 5,900, 44,000 and 890 questions: the same answers, but for the Medium above. |
| 31 planted faults, one line each, in a copy | The engine's tests caught 29. One is no fault (the two hidden-level checks of `rideAdmits` each make the other redundant); the other is the third finding. The judge catches 26 of the 27 it was run against; the one it misses is the third finding. |
| Unused exports and import cycles | No cycle. The format 1 route engine has no user. |
| Time at the format's limits (20,000 features, 100,000 coordinates), CPU time | Graph 217 ms and 36 MB; a route 21 to 54 ms. A phone and a Pi are not measured here. |

**What is simpler** (the second pull request; each change its own commit, no test edited, and the engine's answers compared before and after):

| Change | Before | After |
|---|---|---|
| The format 1 route engine removed (`wayfinding-graph.ts`, `wayfinding-route.ts` and their three test files). It was the graph and route finder of stage 1A; since phase 1 everything routes on format 2, and a format 1 file is converted on import, which stays. No file on `main`, in 297 or in 301 names one of their exports but the two modules and their own tests, and every workspace type-checks without them. Six rules had an example only in those tests (no way out of a one-way dead end or back along a one-way path; bends kept in the order travelled; a start on the junction a one-way path ends at; a junction only one-way paths end at; a position past a dead end; metres, not degrees, on a diagonal at latitude 34 south), and two of the graph (the map's centre; two paths between two junctions): these are now examples of the format 2 tests | 1,453 lines, 15 exports, 87 tests | gone; 8 examples kept |
| The directions' turn finder, `turnsOf`, in four named parts (the junctions grouped, the neighbours of every vertex, the bends, the junctions judged) | one function of 179 lines | 23 lines, its longest part 74 |
| `describeWayfindingRouteV2` in named parts (the stretches of a leg, which way a start off the path turns, one function for each kind of step, the arrival's side) | 268 lines, 174 of them one callback | 85 lines |
| The AVL tree of the crossings sweep behind four operations (`sweepOrder`) | `findSegmentContacts` 228 lines | 110 lines, the tree 120 |

The directions file is longer for it, 1,891 lines to 2,009, and the crossings file 375 to 395: the parts have signatures and a comment each. What is shorter is every function a reader has to hold at once; the longest left in the directions is `checkRoute` (119 lines), a guard this change does not touch.

What held: for 39,609 requests on 4,500 random maps (12,412 routes with their steps) the answers before and after are the same in every word and number; the crossings finder gives the same list for 60,000 random drawings (455,033 contacts) in the same time; 715 wayfinding tests of the domain package and the whole unit project (12,799 tests) pass unedited.

Left alone, and why:

- The route finder (`findWayfindingRouteV2`, 199 lines): pull request 301 changes its file, so it waits for that to merge. Planned: the seven ways a node is "reached" become one record that holds the move, so the way back is one loop.
- The two functions that find a point along a line (`pointAt`, `pointAlongEdge`): joining them changes a last digit.
- The 250 lines that check a route against its graph: they could be replaced by marking the routes the finder made, as the graph and the checked map are marked. Shorter and stronger, but it drops guards and changes what a hand-made route gets: a decision for Michael.
- `buildWayfindingGraphV2` (174 lines): one pass whose steps share five lookups; split, they would pass them around.
- The line in `junctionTurn` that coverage shows is never taken: it is what tells the type checker a turn is not null.

**After 297 and 301 merged (2026-12-25; the third pull request).**

- Low, fixed: a place is not named at a turn when it is nearer to another junction, and the two distances were compared exactly. For a cafe midway between the turn and a second junction, float noise decided: unnamed at 45 of 171 offsets of the new test. Distances within a millionth of a metre count as equal there now, as they do between two landmarks since pull request 330. That fix also lacked the test that the nearer of two places is taken though the farther's reference comes first; it has it, and a planted fault that prefers the earlier reference fails it.
- The two faults reported on 301 are settled on `main`: the closure effect asks a vehicle at every height the map tells apart (test B27.9 is the gate and the dock above), and `wayfindingReachV2` throws for a profile that is not one of the three. The judge of this review, taught the new meaning and asking vehicles around every clearance, agrees with the effect on 890 random maps, in which a closure cut a place off for some way of travelling 1,016 times. One refusal beside them had no test (a vehicle with no height in the reach: with it removed, all 100 tests of the route finder and the closure effect passed); it has one.
- Simpler: `findWayfindingRouteV2` reads as its steps, the rules of the request (`rulesOf`), the two ends, the search (`search`) and the moves gathered back from the destination (`movesBack`). 199 lines to 23; the longest function of the file is now `search`, 109 lines, and the file is 1,282 lines to 1,313. One commit, no test edited. `main` and `main` with this change gave the same answer, in every word and number, to 102,090 questions on 10,500 random maps drawn: 27,372 routes with their steps, a third of them with closures, refusals, closures given as sets or malformed, and for each map the reach and the closure effect. A fault planted in the copy (the closed paths ignored) changed 443 answers of 14,550.
- Left alone: the seven ways a node is "reached" stay seven; one record holding the move would change the search's inner loop for no answer's gain. `wayfindingReachV2` builds its rules itself and does not share `rulesOf`: the reach throws where the route finder answers `invalid_profile`, and it ignores a `closed` that is not an object where the route finder throws, so joining them changes an answer. Only an untyped caller can pass either.

**Not verified.** Nothing was run on a phone, a kiosk or a Pi. Wording was judged by rules a program can check, not by a person walking a site.

### 14.48 The map format reviewed with fresh eyes and tools: first part (2026-12-24)

Michael asked on 23 December for a Fable 5.2 review of the wayfinding app as built, part by part (card CMS-156). This part is the map format: the format 2 contract and its parser, the checker, the checked map, the public part, the IMDF import and export, format 1 and its converter, and the place modules of pull request 297. Reviewed at f769b551, and 297 at db9b32cb and 349cecb8, before any earlier review was read.

- **Findings.** No Critical or High. One Medium fixed here (below). One Medium that no customer can reach yet: the IMDF import, which has no caller, gives a public building with no footprint the box of all its levels, the restricted ones too, so a hidden level's extent is in a public polygon (`packages/domain/src/wayfinding-imdf.ts`, where the building's rings are made). Lows in the same import: a one-way direction made from the order of the intermediaries when the relationship names no origin or destination; the venue's id usable as a level id; the label read depending on key order; a throw on a null draft or null options; and the schema library's own sentence ("Too big: expected string to have <=120 characters") shown to the member there and by the format 2 checker. These wait: pull requests 297 and 301 change those files. Three findings in 297's room list went to its session.
- **Tools, and what each showed.** Fuzzing with the repository's own maps: 16,000 mutated maps through the checker, 7,104 accepted, and for each of those the public part, a second check, the graph, the routes of three profiles and their directions (258,000 asked, 140,000 found), the screen, the kiosk and the IMDF export: nothing threw, the public part of every accepted map was itself accepted and held nothing that only a hidden feature has, and a stored map checked again to the same bytes. 3,000 structurally hostile documents through the parser: no throw, and the bounded parser and the schema agreed on every one. 3,000 mutated format 1 inputs: no throw. Hostile sizes (8 MiB names, references and keys, 2.6 million empty rings): one fault, the one fixed. Stricter compiler flags and ESLint's strict type-aware rules: style only. Coverage of these files by their own tests, measured under plain Node: 97.5% to 100% of lines, the checker 99.6%. Unused exports: the format 1 route finder and graph have no caller outside their tests.
- **Fixed: a name too long was normalised before it was refused** (threat T28). `wayfindingLabelSchema` (`packages/contracts/src/wayfinding.ts`) asked its visible-character rule of a name the length rule had already refused, and that rule normalises the name, which makes some characters 18 times longer. A 2.6 MiB document with one such place name cost 2 seconds and 861 MB in the format 2 checker, in the member's browser and in the API's checker thread, and 5 seconds in the format 1 checker; three times that at the document limit. The rule is no longer asked of a name over its limit: the same document is refused in 43 ms. What changes for a member: an over-long name made only of invisible characters is told once, by its length, not twice. Test first: `packages/contracts/src/wayfinding.test.ts`; with the fix taken out, and with its limit off by one, the test fails.
- **Fixed: tests that held code to a time budget read the wall clock.** On a machine shared with other runs the clock counts their work: session fable-engine saw four of the checker's limit tests fail at 2.8 to 6.4 s on code that takes 0.3 s. The format 1 checker's three budgets and the IMDF import's five now measure the time the test's own process worked (`workedMs`, `packages/domain/src/worked-ms.test-support.ts`), as the route finder's limits test does since pull request 309. The checker's six and the IMDF test's five are in files 297 changes, and follow.
- **After an independent review of this pull request** (Opus; 200,000 names around the limits gave the same verdict and the same stored value before and after). The rule that a place name is used once in a format 1 map (`WayfindingPlacesSchema`, same file) still made the key of a name already refused for its length, which normalises it: 900,000 such characters in two names cost the reviewer 721 ms and 310 MB. Only tests call that schema today. It now leaves an over-long name out of the comparison (8 ms); such a name is told by its length, no longer also as used twice. Test first, and it fails with the limit off by one. And a test that measures its own work was still ended by Vitest after 5 s of the wall clock: the eight have 30 s (`WORKED_TEST_TIMEOUT_MS`).
- **Simplifications** are proposed, not made: the checker (3,363 lines), the IMDF file (3,064) and the contract's parser are changed by 297 and 301, so they wait for both. Format 1 (2,862 lines with its route engine, and about 6,900 lines of tests) is read only by the portal's import dialog and the phone page's developer map, and nothing stored is format 1; whether it may be removed is put to Michael, because the plan (5.1, 5.5, 6.2) says it is imported.

**What held.** The public part is one filter, and the checker checks its result again; prototype keys are plain keys; depth is bounded before any recursion; every list of findings is cut; a checked map cannot be forged.

**Not verified.** Time and memory at the format's limits beyond the tests' own figures (the machine was under heavy load); the IMDF export and format 1 by a second reader (their reviewers were stopped by the usage limit; fuzzing stood in). No migration, grant, residual, allow-list entry, shortcut or dependency; the format, what the checker accepts and the public document's bytes are unchanged.

### 14.49 The server reviewed again, analysed with tools, and its gaps closed (CMS-156, 2026-12-24)

Fable 5.2, with fresh eyes, on the wayfinding server: the map, link and Wayfinding app routes, the public open, the player's file routes, the push, and pull requests 297 and 301 as they stood. Michael asked for it on 23 December 2026: "review, fix, and refactor".

**Findings.** No Critical, High or Medium. Three Low:

1. The count under the organisation's `wayfinding_count` lock reads every organisation's links (`Seq Scan on wayfinding_link`; the map count likewise): 67 to 101 ms for a new link at 62,400 links in 300 organisations, linear in all links. The cure is an index that leads with `org_id`, so a migration: **for Michael**; recommended as a board card, not now.
2. Pull request 301's list of closures ended in the last 7 days scans every organisation's closures (70 ms at 73,350). Also an index, also for Michael. Pull request 297's read of a map's publishes from the audit rows costs about 0.2 ms for each thousand wayfinding audit rows of the organisation (21 ms at 100,000); a partial index would end it, for the same card.
3. The player's file route read a map's public document, up to 8 MiB, from the database on every GET (900 a minute per address for whoever holds one screen's signed address). **Fixed:** it takes the document from the cache the public open keeps (`apps/api/src/map-documents.ts`, `publicDocumentsOf`), after its own statement has held the address to the publication, the screen and the version, which still runs at every request.

**Tools, and what each showed.**

- The type checker with six stricter settings, in a copy, and ESLint's `strictTypeChecked` and `stylisticTypeChecked` on the 17 server files: no fault; sizes only (`registerWayfindingRoutes` is one function of 666 lines).
- Query plans of 41 statements as `tinnox_app` under row-level security, in a database of the session's own (300 organisations, 6,000 maps, 36,000 versions, 62,400 links, 2.5 million link-days, 73,350 closures, 1.5 million audit rows): findings 1 and 2; everything else is index-backed, the open at 0.2 ms.
- Races with real transactions, 17, new (`apps/api/test/wayfinding-races.integration.test.ts`): the map routes had none. Publish, withdrawal, deletion, import, a new link, a rename and a revocation against each other, two edits of one Wayfinding app, and the map ceiling under the count lock. No fault.
- Planted faults, 59, one at a time in a copy. Before this step 18 passed every test. Thirteen were real gaps, and each now fails a test: the map's share lock and its update lock not taken, a publish under the share lock, one import in flight per map, the Wayfinding app's row not locked at a save, the link ceiling, the organisation's version ceiling, a version's document read through another map, the open sending closures of another map of the organisation, the open's read not holding "deleted" and "switched on" again after the lookup, the process-wide limit of two checks, and a count of opens whose COMMIT was not confirmed counted twice. Three are the same as the code without a race (the import's second read of the switch, the publish's read before its check, the version's own row lock under the map's). Two have no test still, each with a second fence: the check's 20 s budget (the checker stops at the format's limits) and the 8 MiB limit on the normalised text (the row's CHECK holds it too).
- **Not run:** the repository's SAST: the CodeQL CLI is on the machine, its JavaScript query packs are not, and fetching them is a download. By reading, every wayfinding statement takes its values as parameters. Branch coverage: no coverage provider is installed.

**What held.** Tenant isolation in every statement, read and planted; DEC-35's one answer on every route; the lock order (the map's row, then the version or the count lock; no path takes them the other way); the audit rows of every attempt; the open's one answer and its limits.

**Simplified**, behaviour unchanged and proved by the present tests, which no refactoring commit edits. In the files pull requests 297 and 301 do not touch:

- The statement that finds a place in a published version's public document was written out three times. It is one function, `publicPlaces` (`apps/api/src/wayfinding-places.ts`, 33 lines), which the Wayfinding app's save and the push call; `routes/wayfinding-apps.ts` went from 336 to 326 lines. The link's create keeps its own copy until 297 and 301 have merged.
- `loadWayfindingAppRecords` (`apps/api/src/wayfinding-app-records.ts`) read and judged in one loop: 107 lines at complexity 25. The judgement of one app is now `resolve`, 27 lines; the loader is 67 lines at complexity 14, and the file 150 lines from 157. One export more (`publicPlaces`).

Left alone, and why: the audit row written out in each route (ten times in `routes/wayfinding.ts`) is how all 65 audit rows of the API are written, and a reviewer searches for that form; the three blocks of `routes/playlists.ts` that refuse a web page, a map or a directory while its switch is off, and the two statements of the player's file route, are in files other reviews share, where this step fixes and does not refactor. **Waiting for 297 and 301:** `routes/wayfinding.ts` itself (one function of 666 lines), the test helpers that repeat each other, and the text of `docs/security`.

No migration, grant, `sec.*` function, residual, allow-list entry, shortcut or dependency. Four mutation records proved again: `map-open-read-miss-told-apart`, whose test gained two cases, and three whose code moved into `publicPlaces`.

**Review.** An Opus 5.6 reviewer for the directing session, 24 December 2026, at 1cea3d12 (pull request 310) and 99f615de (314): nothing Critical, High or Medium. One Low, fixed: nothing held the key the file route keeps a document under, and with a constant key every test passed. Two maps of other content in two organisations are now each fetched twice and each SHA-256 compared with its manifest's, and the mutation `player-map-file-kept-under-one-key` fails that test. Two headings of the race tests claimed to show the map's share lock where the insert's foreign key holds the row anyway; they now say which races show it. Left for after 297 and 301: controls B27.4 and B28.3 say that the file route serves from memory too.

### 14.50 The phone page reviewed again, fixed and made simpler (2026-12-24)

Michael asked on 23 December for the wayfinding app to be reviewed, fixed and simplified part by part (card CMS-156). This is the public phone page: `apps/wayfinding-web`, the demo site script, the map host's edge and `docs/wayfinding-deep-links.md`, read with fresh eyes by Fable 5.2 on `main` at `79322667` and as pull requests 297 and 301 will leave it.

**What held.** Nothing Critical or High. In every test the page showed no wrong or stale way, and nothing of the token, the position, a search or a destination left it but the token in the one `POST /map/v1/open`:

- 300,000 random and hostile fragments through the parser and the link's events: no throw, a token always of the shape, a reference always a reference, "the first one counts".
- 390 crafted links opened in the built page: nothing of a fragment in the page, no element that loads, runs or leads away, no request but the token's post, no policy violation.
- 9,000 random events through the reducer (4,485 routes, 1,212 under closures, 26 arrivals): the plan on screen is always the one the state calls for; no route over a closed path, none with steps on the step-free way, none for a vehicle under something lower, no "arrived" by a weak or stale fix.
- 12 ways an open can fail, 6 odd addresses and a late answer: the words and requests `page-messages.ts` and the deep-link contract say.
- A journey with the position granted, indoors, far away, rough and denied, then offline: no request after the open (but the logos, below).
- The built script holds no storage, cookie, service worker, beacon, WebSocket, `eval` or HTML sink.
- An hour of use (3,600 fixes and ticks, a step chosen each minute): the heap went from 9.2 MB to 12.0 MB in the first ten minutes and stayed there; 1,568 nodes became 1,573.
- A route on screen, from a link that names both ends, in Chromium with the processor slowed six times and each answer delayed as on 3G (400 kbit/s, 400 ms): "Loading the map…" after 1.3 s, the route after 9.8 s. Slowed four times on slow 4G (1.6 Mbit/s): 0.5 s and 2.9 s. The page's own work is about a second of that at six times; the rest is the script arriving.

**Tools.** A stricter `tsc` in a temporary config and typescript-eslint's strictest type-aware sets: no fault in the page's files. The built page measured by source (MapLibre 1,011 kB of 1,399 kB). A harness that answers every request of the built page in Chromium, with the deployed edge's headers, and records each one. axe on 8 states and 2 messages, light and dark, at 320 to 430 px and at 200 % text: 120 scans. V8 coverage of the page's own unit tests through the inspector (the repository has no coverage plugin): 92.6 % to 99.7 % of `core/*` and the loaders ran. Unused exports, cycles (none) and styles.

**Findings.** Seven Mediums and eleven Lows; the whole list, with each failing case, is in the pull requests.

- Medium, fixed: a position far from the site emptied the map. Every fit of the outdoor level took in the dot wherever it was, so a visitor who opened the link at home and tapped "Use my position (GPS)" got a map zoomed out until the site was too small to draw, and Recentre did it again.
- Medium: the places and the steps wait for the map library. The script is 1,368 kB and MapLibre is 1,011 kB of it, though section 8 says the map is a picture of what the text already says; on 3G that is some seven of the ten seconds.
- Medium: when the page's script does not arrive, or the browser cannot read it (the build holds class static blocks, which Safari reads from 16.4), the page says "Loading the map…" for ever.
- Medium: "The map could not be reached" has no button; a visitor must find the browser's reload.
- Medium: at 200 % text on a phone the page scrolls sideways, breaks the trip card's names letter by letter and lays the foot's buttons over it.
- Medium: through a link the page asks for a logo file for each place that names one, and the map host has none: 31 requests answered 404 on every open of the demo centre.
- Medium: the page never says that a step-free route is much longer, which section 8 promises.
- Low: the zoom-out button lies under the sheet or the foot's buttons; a tester's words reach a visitor ("the test link", "while testing", iPhone settings on every phone); a lost map worker leaves a blank map and no word; a fault while the map is drawn leaves the page half made; three best-practice rules of axe; the public build carried the format 1 checker it cannot reach; a connector with no name had no test.

**Fixed so far** (pull request one). The dot is left out of a fit that it would grow past ten times its size, so the map stays on the site; a dot on the site itself always stays in, however short the route (the Opus review's Low: a visitor 660 m from a 40 m route on a 2 km campus) (`recentreBounds`; pictures of a phone 100 km away, before and after: `docs/evidence/wayfinding-phone-far-position-before.png`, `docs/evidence/wayfinding-phone-far-position-after.png`). The public build no longer carries the format 1 checker and converter, 31 kB of its script, and a build check holds it (`FORMAT_1_MARKERS`). A test names a connector with no name for every kind the format has. Everything else touches files that 297 and 301 change, and waits for them.

**Simpler so far** (pull request two), each its own commit, no test edited: the link's start found in one line; the fragment's references checked in one place; how the page asks its own origin written once (`ofOwnOrigin`); the dev servers' one file reader and one folder check. The built page was compared before and after in 31 states at four sizes (three phone sizes, one of them dark, and a desktop): the markup is the same in all 124, and the pictures in 119; the other five differ by the seconds of "last fix 5 s ago", as two runs of one build do.

**Left alone, and why.** `circleTouchesPolygon` is dead, but its assertions sit in a test a refactoring may not edit. The demo site's generator: whether it stays is Michael's. `map-style.ts`, `map-symbols.ts` and `geometry.ts` are tables and small sums already. MapLibre's whole stylesheet rides in the page's (13 kB gzipped): a hand-copied part of it would have to follow every MapLibre release.

**Not verified.** No phone, no Safari, no screen reader: Chromium only, and its slowed processor is not an old phone's. That Safari before 16.4 cannot read the script is from the syntax in the build, not from a device.

### 14.51 The phone page: what a visitor notices, after 297 and 301 (CMS-156, 2026-12-25)

One pull request on `main` at `efe47812`, by Fable 5.2, each point a failing test first. The tests are in `apps/wayfinding-web/src`: `core/session.levels.test.ts`, `core/nearest.test.ts`, `core/session.test.ts`, and two files in a real browser with the page's own markup and styles, `visitor.browser.test.ts` and `map-worker.browser.test.ts`.

**Michael's decisions of 24 December, built.**

- **"Much longer".** A step-free route at least 50 m longer and half as long again as the way with steps says "Avoiding steps makes this route much longer." in the status, and under its own length "With steps it is 26 m." (`isMuchLonger`, `SESSION_LIMITS.muchLongerM` and `muchLongerTimes`). The announced sentence holds no length: a route from a position changes length with every fix, and the status would be read out each time. In the test centre: 138 m against 26 m is said; 298 m against 200 m (98 m more, 1.49 times) and 140.5 m against 91.5 m (49 m more) are not.
- **"Call 000".** Under the sentence "In an emergency, call 000.", which stays for a device that cannot call, a link to `tel:000` with the words "Call 000", 109 by 44 px, shown while the way to an emergency place or the nearest of a kind is asked for. It stands outside the announced block, so a screen reader hears the sentence with the status and finds the link next. The page never opens or presses it, and it is the page's only link. Nothing in the content policy or the edge's headers had to change: no directive of the policy governs where a link leads (`form-action` is for forms, and `default-src` is no fallback for it), and the link asks the page's origin for nothing.
  - **The link with 000 in it is never pressed in a test, a probe or a picture run**, on this computer or in CI: a Mac can hand a `tel:` address to FaceTime or to a paired iPhone. The tests hold what the page gives (the address exactly `tel:000`, the words, shown and hidden with the sentence, one tab stop, its size, no script that opens or presses it), and what a press makes the page do with the address changed to one that is no number and the press stopped before the browser acts: no request, no change of the page. `app.test-support.ts` stops a press on any link to a phone number in every test that starts the page. In the built page under the deployed headers the same stopped press: no request, no policy violation.
  - Walks that press everything they find: there is none on this page. The journey test (`tests/e2e/27-wayfinding-journey.spec.ts`) presses controls it names, on the way to two shops, where the link is hidden; the accessibility walk (`tests/e2e/11-accessibility.spec.ts`) is of the portal's routes and presses nothing here; the page's browser tests press only controls they name; the fuzzers press nothing. A walk added later must leave this link out.
  - Said plainly: before that rule was given, a first probe of mine pressed the real link twice, in Playwright's headless Chromium on this computer (25 December, about 01:45). Nothing was seen to open, FaceTime was not running when looked for afterwards, and that browser has no window to ask in; the probe now cannot do it.

**Found by the review of 297, fixed.**

- Where the nearest defibrillator or first aid by the other way on foot is another place, the page says so, as the kiosk does: "Avoid steps goes to another defibrillator." on the way with steps, "This is another defibrillator, the nearest without steps." on the way without. It is part of the answer of the one rule of the nearest (`withNearest`, `NearestAsked.answered.another`): worked out with the answer, from the same start, for the same closures. `nearest.property.test.ts` holds as it was.
- While none of a kind could be reached, every fix asked the route finder again, up to 120 routes, one fix a second. Measured on a map at the format's limits (20,000 features), in Chromium with the processor slowed six times: 68 ms a fix with one out of reach, 248 ms with four, 1.3 s with twenty. That can be felt, so the answer "none" now stands for five seconds after the fix it rests on, by the phone's clock, and is then asked again from the fix of then (`SESSION_LIMITS.noneAgainMs`): at most one asking in five seconds, and the page at most five seconds behind the route finder. It is also asked again when it is pressed again and when the ways change. A first form of this went by distance (no asking within ten metres of the fix that gave none) and was wrong, as the review of the pull request showed: with the main door and the path beside it closed, none can be reached from beside the door and one can from 8.6 m on, and after 60 good fixes there the page still said there is none. Nine metres can be the other side of what is closed. `nearest.property.test.ts` now holds that, with good fixes going on, the page does not stay at "none" where the route finder gives a place; it fails on the distance rule. The first asking itself is the route engine's: 120 out of reach take 2.2 s on this Mac (see "Left").

**Faults of 14.50 that waited for the merge, fixed.**

- "Loading the map…" for ever when the page's script does not arrive or cannot run: a line in the markup, shown by the stylesheet 20 seconds after the page is drawn, says what to do; the script hides it. Seen in the built page with the script's request cut, after 21 real seconds.
- "The map could not be reached" has a "Try again" button; the other sentences have none, as the same link would get the same answer.
- Text twice as large on a 320 px phone: no sideways scroll (it was 123 px, and 48 px at 430 px), the trip card's names have 154 px, not 58, the categories go to one column, the foot's two buttons go one under the other and are then not held over the screen. At the usual size the page is as it was: of 124 pictures (31 states at four sizes) before and after, 94 are the same to the pixel; 26, all at the desktop size, differ only in the edges of the two labels at the foot, whose buttons are a hundredth of a pixel wider or narrower; 3 differ by the seconds of "last fix 5 s ago", as two runs of one build do. The last one showed a fault of the change, a category's name broken as "supermarket" and "s" at 320 px, which was taken out before the push. CI then failed three of these tests on Linux, whose fonts are wider than this Mac's, and it was the page's fault each time: the groups under "More places" were as wide as their longest word, a category's name left its button, and the foot's two buttons went one under the other at the usual size because their row broke before it had to. All three, and a picker's "Close" that left the screen at 200 %, are fixed for any font: the tests now run in the browser's own font and in a wide one (DejaVu Sans, else Verdana). One thing a visitor can see changed with it at the usual size: a category's name has 8 px more of its button's width, so that its longest word runs into the right-hand padding before it breaks, and "Health and beauty" and "Department stores and supermarkets" take a line less at 390 px (`docs/evidence/wayfinding-phone-visitor-categories-before-after.png`). Of 124 pictures before and after these changes, 8 show that and nothing else, 4 differ by the seconds of "last fix", and 112 are the same to the pixel, all those at 320 px among them.
- Through a link the page asks for no logo: the demo centre sent 31 requests on every open, each answered 404.
- A map whose worker does not arrive, or whose making throws, no longer leaves an empty map or a page half made: the page says the map cannot be drawn and goes on without it.
- The position and screen notes are for a visitor on any phone, not a tester ("the test link", "while testing", iPhone settings as the only advice).
- For a screen reader: one main landmark, a first-level heading on the message pages, and "Map drawing" as the name of MapLibre's part inside the part called "Map".
- The zoom buttons stand clear of the sheet that lay over the lowest 8 px of "Zoom out".

**Left, and why.**

- Loading the map library apart from the places and the steps (14.50's Medium): it changes how the page loads and what the build check holds, and wants a pull request and a timing of its own.
- The first asking for the nearest when very many of a kind are out of reach, and placing the emergency symbols: both are fast for any map a customer is likely to draw (100 symbols on one level take 9 to 16 ms a call with the processor slowed six times; 300 take 29 to 131 ms). One search to many places instead of 120 searches is the route engine's to make (`packages/domain/src/wayfinding-emergency.ts`, `nearestWayfindingEmergencies`).
- On a short screen with a title (360 by 640) "Zoom out" is under the foot's buttons until the page is scrolled 40 px: the map there runs past the foot of the screen.
- Format 1 in the page waits for Michael's word about his own test map. (Later note: he gave it on 25 December 2026, "I don't need it"; format 1 is removed, section 14.55.)

**Not verified.** Chromium only: no phone, no Safari, no screen reader. The real press of "Call 000" was not tried and must not be by a test: it is on Michael's list for the phone tests, to look at the dialler and not to call. Pictures, before and after: `docs/evidence/wayfinding-phone-visitor-*.png`.

### 14.52 Wayfinding in the portal reviewed again, fixed and made simpler (CMS-156, 2026-12-25)

Michael asked on 23 December for the wayfinding app to be reviewed, fixed and simplified part by part (card CMS-156). This part is the portal: `apps/portal/src/features/wayfinding`, `apps/portal/src/lib/wayfinding*.ts`, the wayfinding parts of the playlist editor, and `tests/e2e/26` to `28`, read by Fable 5.2 before any earlier review, on `main` and as pull requests 297 and 301 left it.

**Findings.** No Critical. One High, in pull request 297 before it merged and fixed there: a publish confirmation outlived what it confirmed. About fifteen Mediums and thirty Lows; the list with each failing case is in pull requests 308, 320, 324 and this one.

**Tools.** A stricter `tsc` and typescript-eslint's strictest sets: nothing real. Unused exports, cycles (none) and styles (none dead). Answers held back and reordered in the browser tests: twelve faults proved. Times at the format's limits: under a second, but for typing in "Exact direction" (0.4 to 0.9 s a key). axe at two widths on every changed state. Planted faults, 27 in a copy: 19 failed a test, 6 more do after new tests, 1 is the same code, 1 is left (a name not trimmed at create).

**Fixed.**

- Pull request 308: the import shows the file chosen last, whichever read ends last; a Wayfinding app's places and links are read again after a refusal, with "Try again"; a confirmation opens again without the refusal of the time before; a link is made only for a place its picker shows; the maps page keeps the apps section when the maps cannot be read; "Withdraw", "Delete map" and "Revoke" say that a screen goes on showing its copy and that a push is refused.
- Pull request 320: "Discard what you entered?" before the Wayfinding app form is closed with something entered (Michael, 24 December 2026), and the mounting hint for an upright panel (830 mm, by session fable-kiosk's sums).
- Pull request 324: "Wayfinding" and "Wayfinding app" in the playlist editor where it said "Maps" and "Map" (Michael, 24 December 2026).
- This pull request, after 297 and 301 merged, each with a test that failed first:
  - "Discard what you entered?" in the closure form and the place list too.
  - The publish dialog names a public place that gets another use (a kiosk that becomes a defibrillator) or moves by a metre or more, a level that becomes public with no place or room on it, and how many paths and connectors stop being step-free. `publicChange` compared names, codes and levels only, so such a version was published under "No place becomes public that visitors do not see now", in the calm tone.
  - A closure in force that closes nothing is not said to be "Closed now": "No version published", to every member, with a note on the card; "Not on the map now", to a holder of `map.write`, from the document they already read. No route changed.
  - Ending or calling off a closure names the planned closures of the same way, so two planned ones no longer read "It will not be closed"; the publish dialog says "Do not close this as planned" of a closure that has not started, not "Send visitors this way again"; ending one while nothing is published says that it changes nothing for visitors.
  - The place list shows the file chosen last; "What changed" tells the page when it closes because the map was withdrawn; a position that is not a number ("2,5") is said; the picture goes to the level chosen.

**Simpler** (pull request 311), no test edited: the four confirmations are one hook, `useConfirmedAction`. Nine files went from 2,176 to 2,145 lines and the four dialogs' longest functions from 67 to 77 lines down to 42 to 52. The markup of 24 states was the same before and after, and 23 of 24 pictures to the byte (one differs by a pixel of scroll, as two runs of one build do).

**Left, and why.**

- In `PlaceEditor.tsx` and `lib/guidance.ts`, which the licence pull request 331 changes: the editor sorts its places at every key (about 50 ms at 13,000 places); a save whose answer was lost is said to come back unsaved; the empty maps list tells an Editor to publish.
- Two Lows of 297's own review that are not small: the publish dialog's "Reading…" lines tell a screen reader nothing when the reading ends, and the place list does not say what a change does to Wayfinding apps and links (the publish dialog says it before visitors see anything).
- A Viewer still reads "Closed now" for a closure whose ways the published map lacks: telling them needs the closures' list to answer it, a change to a route's answer (session fable-api).
- The category and the logo of a public place that change are not named in the publish dialog; the remaining Lows of the map's page; the "Exact direction" picture drawn at every key; the larger simplifications; format 1 out of the portal, which waits for Michael's word.

**Not verified.** No screen reader and Chromium only. The end-to-end and integration suites ran in CI, not on the reviewer's machine.

No migration, grant, route change, residual, allow-list entry, shortcut or dependency.

### 14.53 A room follows its place (CMS-155, 2026-12-25)

Until now a room was a feature of its own: hiding or renaming a place left the area drawn for it as it was, and the editor, the list dialog and the publish dialog named it (T24; 14.43, 14.44). Michael decided on 24 December 2026, among ten recommendations, "Hidden or renamed places: their room follows" ("Accept all"), and on 25 December, asked whether a room comes back when its hidden place is shown again, "Yes, show both". This section is the rule as built; it replaces the notices of 14.43 and 14.44 where a room follows.

**The rule** (`wayfindingRoomsFollowing` in `packages/domain/src/wayfinding-rooms.ts`): from the map before a save and the map after its place edits, the areas the save changes with their places, and for every other room the finder gives, why it is left. A place's room is the public area `wayfindingRoomsLeftPublic` finds for it, on the place's own level.

| The save | The room |
| --- | --- |
| hides a place | Hidden in the same map. Left when a public place stands in it (that place is named), and when it is a corridor, lobby, building, yard or parking area: a shared area is never hidden. |
| renames a place visitors see | Gets the new name, as typed, when it had the old one (capitals and spaces do not count). A room of another name is left and said as before; a room with no name is given none. |
| shows a place again | A hidden room the place stands in becomes public; under the new name, when it had the place's old one and the place is renamed in the same save. It stays hidden when it has the name of another place that is still hidden, on any level: showing one place never publishes a second place's name. Never a shared area, and never by the name alone. |
| by the name alone (the place does not stand in the room, or the area is shared) | Follows only where one place of the level has, or had, the name and one public area has it. Otherwise it is left, with both counts. |

Only what the save does is followed. The room of a place that an earlier version hid is left when the save changes that place in another way, and said as before: so a list, which hides no place, hides no room, and by a list only names follow. No area the rule does not name is changed.

**Where it runs.** `applyWayfindingPlaceEdits` applies the rule before its one run of the checker and answers the rooms beside the checked map, so the editor and the list save it by the call they made already. The whole map goes to the import route as before: no route, migration, grant, dependency or map-format field. A map saved by hand through the import route is taken as before; its rooms are the file's.

**Said before the save** (`roomsFollowing` in `apps/portal/src/lib/wayfinding.ts`). The editor says each room under "Before you save": a room that becomes public under "Visitors will see more than before", the others under "This changes something else". The list dialog says them under "Rooms that follow their places", apart from "Rooms that do not follow their places". The sentences:

- "The room “Room 1.01” (Level 1) is hidden with its place “Store”." With no name: "The room with no name around “Store” (Level 1) is hidden with it."
- "The room “Bean Theory” (Ground) is renamed “Night Owl Coffee” with its place."
- Found by the name alone, added to either: "It was found by its name: the place does not stand in it." After a hide, also: "Showing the place again will not bring this room back." (a room is shown again only where its place stands in it, and the portal has no editor for rooms).
- "The room “Archive” (Level 1) becomes public with its place “Reading room”: visitors will see it and its name." Renamed too: "… becomes public with its place, under the name “Records”."
- "The room “Store” (Level 1) stays on the visitors’ map: “Cash machine” is in it."
- "The corridor “Hall” (Level 1) stays on the visitors’ map: it is a shared area."
- "The room “Vacant” (Ground) is not changed: 5 places on that level have or had this name, and the place you changed does not stand in it."
- "The room “Archive” (Level 1) stays hidden: another place called “Archive” is still hidden, and the room would show its name."
- A room of another name, and the room of a place hidden before: the sentences of 14.43, the second with "The place was hidden before, so its room is not changed now."

The hint under "Who sees it" in the editor says that the room is hidden with the place unless another public place is in it.

**At the publish.** The dialog compares the public part next with the one visitors see now, as before, so it needed no change: a room that followed is no longer under "Rooms that do not follow their places"; a room renamed with its place is among the areas that get another name; a room shown again with its place is among the rooms that become public (T24). A map imported by hand with a room left behind is named as before.

**Tests.** The rule: 21 examples, at least one for each of the nine doubtful cases put to Michael, and 500 random saves (only the rooms named change, and only as said; no room is hidden around a public place; no shared area changes its audience; a room shown or renamed never has the name of a place that stays hidden, unless it is the name of the public place it follows). Faults planted one at a time, 19 in the rule and 7 in the applier, the sentences and the notice: each failed a test, three of them only after a test was added. The applier, the sentences, the editor's checks and the list's notice in unit tests; the editor, the list dialog and the publish dialog in the browser tests; the journey of `tests/e2e/27` expects the room of the renamed shop to be renamed.

**Left.** A room left public by an earlier version stays so until its place is shown and hidden again, or the map file is changed. A room hidden by its name alone does not come back with its place: it is shown again in the map file. An area's own editor is not built. Not verified: no screen reader, Chromium only; the end-to-end and integration suites run in CI.

### 14.54 The second round of the clean-up: portal, screen and server (CMS-156, 2026-12-25)

Asked "Start this clean-up round now?", Michael said "Yes, start it" (25 December 2026). Three sessions worked side by side, each on its own part; this section is the record of all four pull requests. A change a person can notice came first in each, a refactoring that changes nothing after it, in commits of its own.

**Pull request 338, the portal: what a member can notice.** Seven fixes, each after a test that failed without it.

- The place list window: "Rooms that follow their places" and "Rooms that do not follow their places" stand inside the window's polite region, so a screen reader says them once when a row is ticked or a list added. The refused rows are not read out, as before.
- The place editor sorts a version's places once, not at every key (about 50 ms a key at 13,000 places).
- The empty list of maps tells an Editor to publish nothing: "Create a map and import its file. Once an Admin or Owner has published it, make a link whose code visitors scan."
- A map's page reads again after its details are saved, so a refresh that was on its way is not lost.
- A refresh that finds the map deleted shows "This map could not be loaded" and the way to all maps, not the map as last read with every button.
- A direction typed into "Exact direction" is drawn once it has stood for 0.3 s, not at each key (0.4 to 0.9 s a key at the format's limits).
- The publish window says to a screen reader, in one line the eye does not see, that everything it shows has been read, or that not everything could be.

Looked for and not found: a lost save of the place editor that went through and is said to be unsaved. Every edit the fields and the picture can make reads back as saved; nothing is changed for it.

**Pull request 339, the screen.** On a screen without touch the emergency list starts with the nearest place, by the route finder's time from the screen's "You are here". They are at most the same six places as before, and only their order changed; a place with no known way comes after those with one. No word changed. On a small screen the step-free alternative can now stand on the list's second page. The drawing of the resting screen and of the touch kiosk was split from three files into twelve, each with one job; 749 recorded files of markup and pictures were the same before and after.

**Pull request 340, the server.** The thing a member puts in a playlist is called a Wayfinding app in every refusal of a push, a save, a copy and a layout's zones (Michael accepted the name on 24 December 2026); "map" stays for the map it shows. Codes, paths and statuses are unchanged. `routes/wayfinding.ts` went from 1,238 lines with a function of 872 to 885 lines with one of 195: the rows and answers, what a publish decides, and "commit this refusal with its row" are each written once. The two race tests were run without their locks on 25 December 2026 and both failed, as they must.

**Pull request 343, the portal: simpler.** Six refactorings, no test edited: one `countLabel` for three private copies; the check of a stored document that throws, written once; "A; B and 2 more" of a closure's lines, written once; the End closure window's copy held by `useAtOpening`; the check of a version read through `useReadAtOpening`; the place editor's three large cards in `PlaceEditorCards.tsx` (the editor from 695 to 521 lines, its function from 583 to 413). The markup and a picture of 26 states, at 375 and 1280 px, were the same to the byte before and after.

**Pull request 344, beside the round (CMS-175).** Cancel in the file picker no longer closes the window behind it: the portal's window acts only on its own `cancel` and `close` events, so a window placed inside another no longer closes the outer one either.

**Left, and why.**

- The portal, as it is on purpose: when a refresh finds the map deleted, text being typed in the details or the list window goes with the page and nothing says so. It could not have been saved.
- The portal: the copies in the closure form and in "What changed" follow a value that changes while the window is open, so they stay as they are.
- The screen: a test with more than 100 emergency signs on one level is still wanted. Names over their shops and the unused space on a screen are card CMS-174, with their causes in the text of pull request 339.
- The server: the operator's audit row is still written out at each change, and the race of the counted limits holds at the insert.
- Format 1 out of the portal waits for Michael's word. (Later note: he gave it on 25 December 2026, "I don't need it"; format 1 is removed, section 14.55.)

**Not verified.** No screen reader, Chromium only, no real panel. On the shared computer the whole unit project did not pass in one run for any of the sessions until the last run on the merged tree (13,429 of 13,429): before it, a few tests with a time limit failed under load, each passed alone, and CI ran them whole.

No migration, grant, route, contract, residual, allow-list entry, shortcut or dependency.

### 14.55 Format 1 removed, and the fixes that waited (CMS-156, 2026-12-25)

Format 1 was the map of stage 1A: three GeoJSON files of roads, places and areas, with a checker and a converter of their own. The review of the map format (14.48) found that nothing stored is format 1 and that only the portal's import window and the phone page's development mode still read it. Asked "Has any customer ever been given a map in the old three-file format? If not, I recommend removing that format completely", Michael said "No" (24 December 2026), and of his own trial map in it: "I don't need it" (25 December). This section is the one record of the pull requests that followed.

**What went, and where.**

- **Pull request 346, the portal.** The import window takes a map of three files no more: several files, or one layer alone, are refused with a sentence that says a map is one file and to ask TINNOX to convert an older one. A format 2 file and an IMDF archive are answered as before, shown by recording 14 picks before and after.
- **Pull request 348, the phone page.** The files mode asks for `map/site.json` alone; the three-file fallback, the format 1 arm of the page's check, its findings as text and the dev servers' three file names are gone. The invented yard is one format 2 file (`apps/wayfinding-web/test-site/yard.json`), and the public build is the same but for two unread constants and one branch.
- **The shared code** (the pull request that carries this record). `packages/domain/src/wayfinding-import.ts` (1,791 lines) and `wayfinding-convert.ts` (277), their tests (2,249 lines), the test that held the fixture equal to the old developer map, and `apps/wayfinding-web/dev-map/`. Two files are cut, not deleted: `packages/contracts/src/wayfinding.ts` (302 lines to 120) keeps its name, because migration 0027 names it for the label rules, and keeps what format 2 always took from it: the limits, the coordinate, the label rules, the place name key and the place name schema, none of them changed. `packages/domain/src/wayfinding.test-support.ts` (247 to 35) keeps the origin and the metre helpers that the format 2 tests use. In all 5,355 lines out and 146 in, outside the documents. The format 1 route engine had gone before, with pull request 312.
- **Tests.** 179 unit tests went with what they tested: 140 of the format 1 checker, 23 of the converter, 5 of the old developer map, 10 of the format 1 schemas (roads, rings, kinds, files, counts, a name used twice) and one that format 2 keeps every kind of format 1. Kept, with their cases: the 33 tests of the label rules, the name key and the coordinate, now asked of the rules themselves and no longer through a format 1 schema (with a rule taken out, its tests were seen to fail, for two of the rules); and the three tests of the format 2 fixture that stood in the converter's test file, in a file of their own. The floor of the unit project is the count the merged tree gives.

**What cannot have changed.** The API stores only the document `checkWayfindingMapV2` returns, the database reads nothing inside a document, and no code of the API, the database or the worker knew format 1; so no stored or published map is touched. The format 2 checker, the parser, the public part and both IMDF exports gave the same answer, digest for digest, before and after the removal over 20,000 mutated maps (five seeds of 4,000, mutated from the repository's invented maps).

**The fixes that waited for 297 and 301** (pull request 347, with one test's time in 345).

- The IMDF import boxed a public building with no footprint from all its levels, the hidden ones too (T24). It takes the levels that stay public; with none, the building is hidden. No stored map could hold such a box: the import has no caller.
- The import gave a one-way relationship a direction from the order of what lay between its ends (T29). With no origin or no destination, or both on one level, it is dropped and counted. And the door of a one-way or timed traversal that is dropped gets no two-way entrance from R10: it stays a place, is counted, and is joined by hand. The door is held by its id, wherever the traversal names it.
- Which label was read no longer depends on the order of the language tags; each geometry refusal names the geometry it needs.
- A text over its length is told as "text here can be at most 120 characters" by the parser and the import, not in the schema library's words.
- The time budgets of the format 2 checker and of the IMDF tests measure the process's own work, not the wall clock; 345 gives the closure limit's test in the portal the time its 200 redraws take.

**To settle before the IMDF import is offered to anyone** (it has no caller today, so none of these reaches a customer):

1. A feature may name the venue's id as its level when the import adds the venue as the ground outside (`assemble` in `packages/domain/src/wayfinding-imdf.ts`). Refusing it refuses an archive that is accepted today.
2. Problems of the finished draft carry `draft.` paths whose index is the draft's, not the archive file's (`finish`): a member cannot find the feature from them. (Later note, 28 December 2026: settled by CMS-180, pull request 410. Such a problem names the archive's file and the feature's index in it, found by the id the draft kept; for a feature made of several records, that of the record the id came from. One with no single source, such as a limit across files, has the archive as a whole as its path.)
3. One bad optional name (a direction mark, a line break, 121 characters) refuses a whole archive. Taking it as "no name" and counting it would be kinder; Michael's to decide.
4. A one-way ramp, stairs or escalator that names a door does not guard that door: only a traversal does. R10 still makes the door a two-way entrance. (Later note, 28 December 2026: settled by CMS-180, pull request 410. A one-way or timed ramp, stairs or escalator now guards each door it names, also when it is dropped itself, as a traversal does: the door stays a place, gets no two-way entrance from R10, and is counted once. That entrance still counts towards the format's limits, so no archive is accepted or refused that was not before. **The limit:** a one-way or timed moving walkway or lift that names a door does not guard it, and R10 may still make that door a two-way entrance. Tested on invented archives only. Points 1 and 3 are settled by pull request 415, merged the same day.)

**A sentence that was never true of format 2, corrected.** The kiosk's design said the checker refuses place names that look the same (`docs/wayfinding-kiosk-design.md`, the table of hostile maps). Only the format 1 schema compared the names of places; format 2 accepts two places of one name, before this removal as after, and a site with several toilets needs it to. The row now says what the code does and what tells two such rows apart: the level, the minutes and the arrow in the screen's directory; the level alone in the kiosk's Find list; the level, the category and the code on the phone. Not told apart: two places of one name on one level in the kiosk's list, and on the phone when they also share their category and have no code; a visitor then sees which is which only on the map, after choosing one. No behaviour changed.

**Not verified.** No real IMDF archive of a customer was read; the import is held by its tests and its fuzz. The comparison over mutated maps covers the checker, the parser, the public part and the exports, not the import. Nothing of this was looked at in a browser, because nothing a browser shows changed in the shared code.

No migration, grant, route, residual, allow-list entry, shortcut, dependency or manifest field.

### 14.56 Names stay in their shops, and symbols are kept off one another (CMS-174, 25 December 2026)

**Asked for.** Michael saw names run over walls, other shops and the outside on the bench Pi (pictures: `docs/evidence/wayfinding-screen-overflow-landscape.png` and `-portrait.png`). A plan with a new page layout was not wanted: "we can keep the current design but fix the overflow problems [...] we will have our designer to look into the design part later". So the page, its colours, its font and the directory are as they were.

**Built** (Opus 5.6), in `packages/app-render/src/` only: `wayfinding-shapes.ts` (new: the shops of a level as drawn, and which a place is of), `wayfinding-labels.ts`, `wayfinding-map.ts`.

- A shop's name is written beside its symbol, inside its own shop: on one to three lines, and from 2.6 down to 2 hundredths of the short side where that takes it. The shop is the smallest `shop` or `room` area the place stands in, or the nearest within 3 m for a place that is a door, as on the phone page. It is worked out from the areas the view already holds: no new field. The name is over no shop that stands inside its own, as in a food court.
- One that fits nowhere in its shop is written beside it only where it is over no shop; else it is left out, and its symbol stays, as every name that cannot be placed. The names of what stands in no shop (lifts, entrances, information) go before those.
- An emergency place's name takes a side, or two lines, that keep it off the shops where there is one. It is never left out for being over a shop. It can still be missing, as before, where an earlier emergency name has the room; its symbol is always there.
- A symbol with a sign on it moves off another such symbol it would cover, by the least that takes, and to under neither "You are here", a mark of the route nor an emergency symbol; the accessible toilet no longer covers WC. The place a route ends at stays, since the pin points at it. As before: an emergency symbol may cover one at its own spot, a plain dot is not moved, and only the first 100 are.
- Shops, symbols and names are found by a grid of cells, so that a name asks only those near it.
- Widths are measured in the drawing's own font and size, on a canvas. They were reckoned at 0.58 of the size a letter; DejaVu Sans, which the Pi draws, is 0.61.

**Reviewed** by another Opus 5.6 session at the first commit: not yet. A moved symbol could go under "You are here" or an emergency symbol; the kiosk's pin could point at another place's symbol; on a small level a name could cover a symbol; 4,000 shops took 1.7 s to draw where they took 0.3 s, and the test of that failed twice in CI; and two sentences here said too much. All put right, each with a test. `drawMap` in Chromium on a Mac: 4,000 shops 0.4 s, one room of 90,000 corners with 500 places 0.1 s (5.1 s). The second review agreed. It found two maps the format allows and no building has that still draw slowly on a Mac: a star-shaped room of 60,000 corners with 2,000 places (18.5 s), and 6,000 large shops on top of one another (13 s). Only an organisation's own published map can do that, to its own screens.

**What it costs.** Fewer names on a narrow map. In the invented centre, drawn with the Pi's font, landscape names 21 of 25 places (23 before) and portrait 14 (16 before): seven of its narrow shops have a symbol and no name there. The directory lists them all. Names turned on their side, or the narrower font the image already has, would bring most back; both are left to the designer.

**Not changed, for the designer:** the empty space around the map, the length of the directory (54 of its 119 rows are single parking bays), names turned on their side, the font.

**Not verified:** the bench Pi (the pictures `docs/evidence/wayfinding-names-in-shops-portrait.png` and `-landscape.png` are Chromium's on a Mac, with DejaVu Sans), a real panel, a map of thousands of shops on a Pi. It reaches a screen with the next player release.

No migration, grant, route, residual, allow-list entry, shortcut, dependency, manifest field or field of the view.

### 14.57 A map file, or a list of places, dragged onto its window (CMS-176, 26 December 2026)

**Built** (Opus 5.6; Michael: "Yes, build it"), in the portal only. "Import map file" and "Update from a list" take a file dragged from the computer, let go anywhere on the page while the window is open, by the Media library's `useFileDrop` (now in `apps/portal/src/hooks/`). The file goes the way of a chosen one: the same limits, the same check, the same findings. The file button stays, inside an area with the edge and fill of Add media's drop zone, which says what will happen while a file is over the page.

- Nothing is taken while a save is on its way, while the place list asks "Discard what you entered?", or while the window is closed. The file is ignored then; without that the browser would leave the portal to open it.
- Several lists at once are refused, with why. Several files for a map were refused already.
- The picker is now emptied when it is used, not when its file has been read: a file dropped meanwhile would have left it holding the first one, which could then not be chosen again.

- "Update from a list" no longer opens over a window the member opened while the map was being read: a dropped file went to both.

**Reviewed** by three Opus 5.6 agents, each finding tried by another: nothing above Low. That second window, three rules no test held and a long file name that ran past the import window's edge on a phone (as before this) are put right.

**Not verified:** a drag by hand in Safari, Firefox or on Windows. Chromium was given real files through its own drag input: over the window, beside it, on the file button, and with no window open.

No migration, grant, route, residual, allow-list entry, shortcut, dependency or manifest field.

### 14.58 The route engine's interface, and cases another engine could run (26 December 2026)

**Asked for.** A review of whether Rust would make the CMS faster found no reason to move the route engine, and advised keeping a later move cheap, in case TINNOX ever builds native phone apps (Michael: "okay, can you organize subsessions for achieving these items?").

**The interface is narrow already, so nothing was built for it.** The phone page, the portal and the API open a map with `checkWayfindingMapV2` and `buildWayfindingGraphV2`, then ask `findWayfindingRouteV2`, `describeWayfindingRouteV2`, `nearestWayfindingEmergency` or `wayfindingClosureEffect`. The player, and the portal's preview, give the document to `prepareWayfindingScreenV2` or `prepareWayfindingKioskV2`. The portal and the API also derive the public part of a map (`deriveWayfindingPublicMap`, the phone page too) and compare two maps (`wayfindingSameWays`). Questions and answers are plain data. The apps hold the graph and hand it back; the only thing one asks of it itself is whether the map has a path or a connector of a reference (`edgeIndex` and `connectorIndex`, in the phone page's closure note). One more function in front of these would only pass calls on. No check holds this: an app that read more of the graph would make a move dearer.

**Built** (Opus 5.6): `packages/domain/test/wayfinding-cases/`, six small invented maps with 62 questions and their answers as JSON, and a README with the rules for whoever runs them. They cover step-free routes, closures, one-way paths and height limits, connectors, ties, hidden places, and the line drawn. The answers are worked out by hand from section 5.4 and `WAYFINDING_V2_COSTS`. Each is asked twice, the second time with every layer listed in reverse. Of 51 faults planted in the route finder one at a time, the cases caught 50; the other, a tie that only rounding breaks, is held by the engine's own tests.

**Corrected in the route finder**, from a review of pull request 356, which made screens faster to prepare. No route changes.

- The box round a path is found with a loop. A path of 99,000 points overflowed a stack of 600 KB, where the code before that change answered; Node's own 984 KB was enough. A test runs such a path with 600 KB.
- The paths kept for a place's door reach 0.25 m past the 3 m, not 1 m. On a map with 1,500 places within a few metres of one path of 8,000 points, which the checker accepts, the check of a closure kept 651 MB, and 444 MB before that change; now 494 MB. Its worker may use 768 MB.

**Not covered by the cases:** directions in words, the nearest emergency place, a closure's effect, a moving start. The property tests and the judge (section 14.47) stay the wider check of this engine.

No change to a route, and no migration, grant, route of the API, residual, allow-list entry, shortcut or dependency.

### 14.59 The findings on the route finder's ends (26 December 2026)

**Asked for.** Michael's reviews of pull requests 356 and 362: three findings of medium weight. Each was made to fail in a test first. Built by Opus 5.6.

- **A kiosk kept the places visitors chose.** Since 356 a graph kept the paths beside each place asked about, and a kiosk's graph outlives a visit: a place found by its letters stayed after "Done", the idle time and an interruption (B29.2). Now a question keeps nothing. A graph keeps one box round each path, which is of the map alone. A test records everything the engine's stores are given from its first line on, and fails when a visit adds to one that was there before it.
- **The check of a closure ran out of memory on a valid map.** One object was kept for each segment beside each place. The code before 356 did so too: with 6,000 places among 2,081 points of one path both it and main failed. Now one point is kept for each path beside a place, found once for a check and dropped with it (`wayfindingDoorsV2`). That map gets its exact answer. A map that would need more than 60,000,000 points measured or 1,000,000 paths kept gets "cannot say", which the member may confirm.
- **The order of the paths layer could choose the route.** As near as the nearest is now what is no more than a micrometre further than the nearest of all, and of those the first by reference. The route finder, the reach of a closure and the checker choose alike.

**What the review of this change found.** An Opus 5.6 agent read it in a fresh context, with Michael's findings and none of the author's conclusions, and found two faults, both put right with a failing test first. A path was compared by the first of its points as near, not by its nearest, so a path with two near points could lose to one that was not as near: 303 m or no route where the way is 23 m (`near-ties-one-path.json`). And the check of a closure did not count the paths it looks through for each height of vehicle: a valid map of 2,000 places, 7,320 paths and 200 clearances ran past the worker's 20 seconds, on main too; it gets "cannot say" now.

**Routes that change.** Only where three or more near points, of one path or of several, lie from an end at distances that step by under a micrometre and together span more. On 55,000 accepted maps made that way, main's answer to 89,000 of 1,070,000 questions depended on the order of the layer, and none does now. 65,000 answers differ from main's; in all but 6 of them main contradicted itself with the layer reversed. Of 17,000 such questions held against the written rule, none is answered wrongly, and 315 were on main. On 15,000 random maps with 375,000 questions, of which 131,000 have a route, every way is main's; how far an end is from its path differs by less than a micrometre in some. The 62 cases keep their answers, and four are added. On Michael's map (`near-ties.json`), with every path open, the way from the Gate was 298 m or 12 m by the order of the layer, and is 191 m by path b; with path d closed it was no route or 12 m, and is no route.

**Speed.** Processor time for the 120 routes of a screen, before 356, on main and now: one level of 19,404 paths 1,437, 293 and 341 ms; the same with every door on a path with steps 923, 382 and 164 ms; four levels 619, 206 and 215 ms. Eight reaches of a closure on the first map: 262, 205 and 240 ms. The time on a Pi 5 is still to be measured.

No migration, grant, route of the API, residual, allow-list entry, shortcut or dependency.

### 14.60 What an iPhone and an iPad showed on the phone page (27 December 2026)

**Asked for.** The page had run in Chromium only. On 27 December it was tried in Safari on the iPhone 17 and iPad Pro 11-inch simulators (iOS 27.0): the map, search, routes, zoom and turning the iPad work. Four faults were found (Michael: "Yes, fix them"). Built by Opus 5.6, the tests first.

- **The results were under the foot's buttons.** With the keyboard open, "Show my position" and "Recentre" stood on it and covered the results. Once someone has been in an open picker, the two buttons are not held at the foot of the screen until that picker closes; they stay at the end of the page. A first form of this followed the focus and was wrong, as the simulator showed and Chromium could not: in Safari a press on a result takes the focus from the box and gives it to nothing, so the buttons came back under the finger and took the press.
- **The iPhone could change a word** typed in the search box. `autocorrect` is off there.
- **Names ran into each other** on an iPad held upright, in Chromium too. A name was held against its own box, which is never narrower than its longest word, so one too wide always counted as fitting. It is held against its label's width, the shop's. One that does not fit is set smaller or left out, its badge kept, as was meant from the start.
- **A lift's step showed stairs.** Every change of level had one picture. A lift has its own, stairs have the steps, and an escalator, a ramp or a travelator a slope.

**What it costs.** Fewer names on a map seen small: at an iPad's upright size the invented centre's three floors of shops show 20 names where they showed 34 (level 2: 7 of 12, level 1: 5 of 11, ground: 8 of 11). The others, too narrow for their longest word, show their badge alone until the map is zoomed.

**What the review found.** An Opus 5.6 agent read it in a fresh context. The buttons stayed away when one picker closed and left the other, which nobody had been in; put right with a failing test first. The tests of the names depended on time: the page of an earlier test went on running, and on a processor slowed six times "an iPad upright" failed each time. Each page's clock is stopped after its test now. A test that passed without the fix was taken out.

**Not verified:** a real iPhone, iPad or Android phone; GPS; a published link.

No migration, grant, route of the API, residual, allow-list entry, shortcut or dependency.

### 14.61 "Share this route" on the phone page (CMS-207, 27 December 2026)

**Asked for.** Michael, 27 December: close the gap to Mappedin, "start with easy ones and non security critical ones" (CMS-206). This is the first of three steps on the phone page. Built by Opus 5.6, the tests first.

- **What it does.** A walking or step-free route on a page opened through a link has a button "Share this route" beside its length and time. A tap gives the phone's own share sheet the link's address with `from`, `to` and `step-free`. Where the browser has no share sheet, or it does not open, the page copies the address and says so; where neither works, it says that. Closing the share sheet says nothing.
- **What was already there.** `wayfindingRouteAddress` (`packages/domain`) makes the address, as for a kiosk's code; it now takes a start of null and leaves it out. The page that opens the address needed no change. `routeToShare` (`src/core/deep-link.ts`) says when there is something to share, and `src/platform/share.ts` passes it on.
- **No position in an address.** A route that starts at the phone's position is shared with its destination alone; the page that opens it starts at the link's own starting place, else the map's one kiosk when it has exactly one, else it asks. The visitor is told after the tap that the address holds the destination and not where they are.
- **Not offered** for a vehicle, as an address has no key for it or for its height; nor in the files mode, which has no link.
- **Not offered for the nearest defibrillator or first aid** (independent review, 27 December): the address would name one fixed place, perhaps not the nearest to whoever opens it, and with a start at the phone's position it would tell roughly where the visitor is.
- **One press at a time** (the same review): a browser refuses a second share while its sheet is open, and the page took that for having no sheet and copied over the clipboard. A press is now ignored until the first is answered.
- **The texts.** "About this map" and its twin in `docs/wayfinding-privacy-draft.md` say what a shared address holds, and that the rest stays on the phone unless a route is shared. The rule in `docs/wayfinding-deep-links.md` that an address carries nothing about a visitor now says: nothing but the route they chose to pass on, and never a position.

**Still owed: a lawyer's read** of those sentences, with the rest of that draft, before the first external customer (section 4 of the draft).

**Not verified:** a real phone's share sheet, in Safari or Chrome. The tests stand in for it; the copy was looked at in Chromium.

No migration, grant, route of the API, residual, allow-list entry, shortcut, dependency or change of the content policy.

### 14.62 The phone page with no internet (CMS-208, 27 December 2026)

**Asked for.** The second of the three steps of CMS-206 on the phone page. Built by Opus 5.6, the tests first.

- **The page already went on without a network** once its map was drawn: the map, the search and the routes are all in the page. Nothing held it. `src/offline.browser.test.ts` now does: it cuts the network after the map is drawn, then searches, picks a place, gets a route and shows another level, and fails if the page asks for anything. It was seen to fail with one request added.
- **One line while the phone reports no network:** "Your phone has no internet connection. This page still works, but do not reload it. Paths closed since you opened it may not be shown." It is read out when it comes, goes when the network is back, and is shown only when there is a map. It says "this page", not "the map", so that it is true for a browser that cannot draw the map as well.
- **Where it stands** (independent review, 27 December). It first stood above the places and the steps, so its coming and going moved them about 119 px under a finger, and it pushed "Nearest defibrillator" under the buttons at the foot. Now nothing that can be pressed moves. On a phone the sentence is the last thing on the page, and "No internet. Do not reload." lies over the top of the map, beside the level buttons however wide they are (a short name has up to 8 characters), where the buttons held at the foot of a short screen do not cover it; those few words are left out where there is no map, or where the text is so large that the map has no room. On a wide screen the whole sentence lies over the foot of the map. The emergency symbols are drawn over both. One thing still moves: a visitor who has scrolled to the very end to read the sentence sees the page settle when it goes. And on a phone held sideways (844 by 390) a route opened from a link leaves about 25 px of the map above the buttons, so the few words are in sight only after a scroll.
- **The map under it** (second review, the same day). A drag on the line moves the map; a tap on it chooses nothing, as people tap a message to put it away and the shop it hid became the destination. An emergency symbol that lies over the line is pressed as ever. The map does not move when the line comes. The next fit of a route keeps clear of the line, on a phone as on a wide screen, and takes in the start's shop as well as the destination's.
- **Room for the start's name when a route is fitted** (CI, 27 December: a start was under the line on Linux, where wider letters leave less of a small phone's map in sight). The fit counted on the shop's area, and a name can be taller than its shop. It now takes the name as drawn, and makes room for it on the line's own side, so that the map zooms out a little. **The destination comes first**, as the trip's card names the start: nothing is taken from the other side, and the route keeps its share of the map (`MIN_SHARE`). A first version moved the whole route instead, and could push the destination and its pin off the map (last review). A step's fit makes no such room.
- **Where a name can still be under it:** on a phone whose map is low, so that the route has no more than its share already. Of 52 routes at each size, the start's name was partly under the line in 11 at 390 by 664 with text at 125 %, and in 4 at 320 by 568, 7 with wide letters; the destination's in 7, 6 and 8. None was at 390 by 844. On a wide screen (1024 by 768 and 1180 by 820, and 1180 by 820 and 1366 by 768 with text at 150 %) no start's name was; a destination's can lie partly under it there (corrected 28 December, after the last review). On 2 of the routes the destination's pin lies under the level buttons. On those low maps a name can also be partly under the foot's buttons, as with internet.
- **Larger text on a wide screen.** What lies along the map's edge is now judged by the size of the text: at 150 % the sentence, a rem from the edge, was not counted as a cover at all.
- **What it cannot know.** A phone that is on a Wi-Fi with no internet behind it reports a network, and the line is not shown.

Nothing is stored and there is no service worker: a page reloaded with no network is lost, which is what the line says.

**How the test cuts it.** It blocks every request of the page, and sets what the browser reports. The browser's own offline mode also cuts the socket the test runs through. That mode was tried by hand, on the development server, at phone and iPad size: the same steps worked, with no request.

**Not verified:** a real phone in a car park or a lift.

No migration, grant, route of the API, residual, allow-list entry, shortcut, dependency, storage or change of the content policy.

### 14.63 The phone page's accessibility scan (CMS-209, 27 December 2026)

**Asked for.** The last of the three steps of CMS-206 on the phone page. Built by Opus 5.6.

- **The scan.** `src/a11y.browser.test.ts` runs axe on seven states: loading (with the line for a slow one), choosing a place, a route (its address copied, "About this map" open), a route with no internet, the nearest defibrillator, no route with paths closed, and a link that does not open. Each is scanned with its map, where it has one (the first and the last have none), in light and dark, 390 px wide, with text as it is and twice as large: 28 scans. The rule set (WCAG 2.2 A and AA, and the landmarks) and the allow-list are the ones of every other scan. No state presses the link to 000.
- **axe found nothing to fix** in the page. It was seen to find a fault: with the muted text made paler, in light and in dark, with the swap button's name or the markers' names taken away, and with no main part, scans failed.
- **One fault that axe cannot see, fixed.** The two buttons held at the foot of the screen could cover what a keyboard had moved to: at 390 by 844 "Share this route" was wholly under them, at 820 by 1180 "About this map" was, and steps were in part (WCAG 2.2, 2.4.11, AA). The page now tells the browser to stop scrolling clear of them (`scroll-padding-bottom`), and a test goes through the route's stops at both sizes. The first value, 4.5rem, was less than the bar where the words of its buttons take two lines (independent review, 27 December): it is now 5.75rem, which clears that bar and the focus's outline, and the test also goes through 320 px, and 390 px with text at 125 %.

- **One older fault the scan led to, fixed.** A browser may drop the map's drawing (a phone put away) and give it back later. If the phone changed between light and dark meanwhile, the page's script failed, and the map came back in the colours of before. The map is now brought up to date when its drawing is back: the colours, the level and the route. `src/map-context.browser.test.ts` loses the drawing on purpose and was seen to fail first.
- **Two more, from the third review, fixed.** Names lay on one another when the map's stylesheet came after its first fit, so they are measured again when it comes (`src/ios.browser.test.ts`, which also no longer takes a map not yet fitted for one at rest). And a fit asked for while the drawing was lost (the phone turned, a step on another level) was lost with it; the last one asked for is now made when the drawing is back.
- **A long list of levels**, from the fourth: the whole names in the level buttons, which only a screen reader reads, scroll with them, so that 30 levels add no blank strip to the page's end (`src/many-levels.browser.test.ts`).

**What the scan does not judge.**

- It is made at the page's end, where the foot's buttons lie in their own place. Anywhere else axe takes a button partly under them, which scrolls clear, for one that is too small.
- axe cannot decide the contrast of the names drawn over the map's canvas; it prints them, as in every other scan. Their colours were chosen for contrast on their shops (`src/core/categories.ts`).
- What the canvas itself draws. The search, the steps and the levels say the same in text.

**Not verified:** a screen reader (VoiceOver, TalkBack), a keyboard with Safari, and a person who uses either.

No migration, grant, route of the API, residual, allow-list entry, shortcut, dependency or change of the content policy.

### 14.64 A link and a code that lead to one room (CMS-210, 27 December 2026)

**Asked for.** Michael, 27 December 2026: "can we close the gap between TINNOX and Mappedin?", with the easy items that are not critical to security first. This is one of them: an address of one room, for a calendar invitation, a booking system or an e-mail. Built by Opus 5.6.

**Built.** The window of a link's code in the portal has two optional pickers over the published places, "Goes to" and "Starts at". The address, the code, "Copy address" and the printed sheet follow them; the sheet says what was chosen: "Scan for the way to Library (Level 1) from Front desk (Ground)". Nothing is saved: one link serves every room.

- The address is made by `wayfindingRouteAddress`, the builder of the kiosk's code, which now takes no start or no destination. A place is added by its reference, never by its name.
- A kiosk is not offered under "Goes to": the phone page takes none as a destination. The page held the kind already, in the public part it derives, so the API is as it was.
- A place is named with its level, and with its reference too where another place on that level has its name. From 12 places on, a search narrows each list.
- A link with its own starting place says so ("The link's own: ..."); a place chosen under "Starts at" goes before it. With none, the picker names the map's one kiosk, where the phone page then starts, and says that visitors choose only where they do. The form that makes a link and the list of links said so of every map; they are put right too.
- The map is read again when the window is opened, so the places are those of the version published now. Meanwhile, and when that version could not be read, the places read before stay on offer; a chosen place that is then gone is said to be.
- A role that is not given the places (a Viewer) sees no picker, and neither does anyone while no version is published. An Editor sees them also in a read-only organisation or with wayfinding switched off: they only read. A failed read of the places says so, with "Try again".

**Known, and said beside the pickers.** When a later version hides or removes a chosen place, the address opens the map without it and does not say so. The publish does not warn of it: no address is kept, so nothing knows which places were given out.

**Left.** Two places of one name on one level give sheets that read the same: the window tells the member which one the sheet means, and the sheet does not, since a reference says nothing to a visitor. A sheet does not name the link's own starting place, only one chosen here. A Viewer's list of links says "visitors choose" of a map with one kiosk, since a Viewer is not given the places. When the reading of the map on opening fails, the window offers the places of the version the page knew, and only the page behind it says that the map could not be refreshed.

**Reviewed** independently on 27 December 2026: nothing above Low. The kiosk's name, the second reading of the map, the start on the sheet, the sentence about the link's key, the pickers while read-only, and the document's care with the downloaded list come from it.

**For other systems.** `docs/wayfinding-deep-links.md`, "An address for each room": the pattern a booking system's template can fill in.

**Tests.** The drawn code is read back in the component tests by a small decoder written from the QR standard (`qrDecode.test-support.ts`); in the preview macOS's own reader gave the same address. Looked at in Chromium at 1280 and 375 px on an invented map of 121 places. **Not verified:** a printed sheet, a scan by a phone, a screen reader.

No migration, grant, route of the API, residual, allow-list entry, shortcut, dependency, manifest or format field.

### 14.65 Adding a place in the editor (CMS-211, 27 December 2026)

**Asked for.** Michael, 27 December 2026: close the gap to Mappedin, "start with easy ones and non security critical ones". This is the first of the map-making gaps, and it changes what 14.43 left out. Built by Opus 5.6.

**What a member does.** In "Edit places", "Add a place", then a click or a tap on the picture where it stands. Without a pointer: a button puts it where the chosen place stands, or, when none is chosen, on the first point of a path of the level that lies inside the level's outline (one visitors use first), and the metre fields move it from there. Then its name and kind, and if wanted its code, category, opening hours and who sees it. It is one line under "Changes" with one undo, however much of it is filled in, and is saved as a new draft.

**No API change.** The edits live in the browser. A save sends the whole map to the import route as before, and the API judges it as a file from a stranger. No migration, grant, route, permission, residual, allow-list entry, dependency, manifest or format field.

| Point | Answer |
|---|---|
| The edit | `add`: a reference and the place whole. A later change of a place not saved yet goes into its `add` |
| The reference | `place-` and a random UUID, made in the browser. Not counted up from this version's: a file import may have dropped a place that a link, a screen or a closure still names, and only the older versions would show it |
| Emergency kinds | A defibrillator, first aid and an assembly point are refused by the schema and left out of the list, with the reason: in the wrong spot, one could cost a life. They need a review of their own |
| Where it may stand | On its level and within the checker's `placeFaultM` of a path. A click elsewhere adds nothing and says why at once, also before the place has a name |
| Who sees it | It starts hidden. Made public, "Before you save" says that visitors will see it, and the publish dialog names it among the places that become public (T24) |
| Rooms (14.53) | Adding a place changes no room. A hidden room that a new public place stands in stays hidden, and the editor says so: nobody said that it may be shown. A public place that is added keeps the room it stands in on the map when that room's own place is hidden. Once saved, a room follows it as it follows any place |
| Two members at once | As in 14.43: the save is refused, and the new place goes along to the newest version. When that version has no such level, the editor says so |
| An answer that is lost | The newest version is read: when it holds the reference with the same values, the place is saved and is not added again, and a change of it from then on is an ordinary edit. When it holds the reference with other values, the editor refuses the add and says so |

**Left.** Adding rooms and paths. (Removing a place was built on 29 December 2026, 14.74; adding places by a list on 30 December 2026, 14.76.) The category of a place that is saved cannot be changed here, as before. When the answer to a save is lost, nothing can be changed until the page has read whether it went through (14.77). **Open, for Michael:** the kind of a place that is already in the map can still be changed to a defibrillator, first aid or an assembly point (step 5.1), so a place can be added as a room, saved, and changed to one after that. Nothing refuses that; both looks before it reaches visitors say it. "Before you save" names every place the draft changes that is of an emergency kind, with the kind, hidden or not. The publish dialog gives the kind of every such place in its lists of places that become public, get another name, code or level, or move, and in the list of every place; one visitors see that changes its use is named with both uses, as before.

**Tests.** The edit and its refusals (contract and domain), the page's logic, and the editor as a member uses it, by click, tap and keyboard, with two accessibility scans. The journey `tests/e2e/27` adds a place, publishes it, finds it by search on the phone page and gets a route to it. The tap that adds a place, the finger that moves one and the swipe that scrolls the page are real touches of the test browser, not events the test makes up. Not verified: a screen reader, and a finger on a real phone.

**Review.** Two independent reviews, 27 December 2026: nothing above Low. Fixed: a place whose save had gone through but whose answer was lost could not be changed; the button could offer a point of a path outside the level, where no place may stand; a tap took the focus from the new place's name; an emergency kind was not said before the save, nor of a new place at the publish; two new places with no name were not told apart. Older than this change and fixed with it: a finger could not move the chosen place in Chromium, since `touch-action` has no effect on an inline element.

### 14.66 What the accessibility audit found on the phone page (CMS-243, 28 December 2026)

**Asked for.** Michael, 28 December 2026, of the 12 problems of the CMS-218 audit (first comment on pull request 390): "Yes, fix them". This is F2 to F12; F1, the directions, is CMS-244. Built by Opus 5.6, the tests first; each problem was seen on that day's main before it was fixed. The present design stays: a designer looks at it later.

| Finding | What it needed |
|---|---|
| F2: with larger text on a wide screen the directions had 5 to 36 px | Their row has a least height of 8rem, and the page grows and scrolls when all does not fit; the two buttons stay after the directions, and the sentence for no internet stays in sight. At 100 % the page is as tall as the screen from 1024 by 768 up, as before, in the letters of a Mac and in wide ones (Verdana, DejaVu Sans). It scrolls in a very low wide window (1024 by 600, a phone on its side), and at 1024 by 768 and 1280 by 800 while the field says that a height is wrong (F12) |
| F3: white arrows on the orange of a chosen step, in the dark | The arrows of a chosen step are the colour of its casing: black in the dark, white in the light, 3:1 or more on both |
| F4: the map's focus ring was cut off | It is drawn inside the map, in two colours, for the keyboard only |
| F5: Enter on a step scrolled the step away | Only a press with a finger or a mouse brings the map into view |
| F6: the places on the map were pictures no keyboard or screen reader could choose | They are named buttons: one stop of the Tab key, the arrow keys between those in sight, Enter, Space or a screen reader's press to choose, through the handler of a tap. One that goes (zoom, level) gives the focus to the map. A finger or a mouse never meets them (`pointer-events: none`): it is the map's, so a drag, a pinch or a tap that starts on one is as before |
| F7: shops with no badge were told from the floor by 1.40:1 and 1.99:1 | The edge of an area that a tap chooses a place in has 3:1 or more from its fill and from the floor, at the scale the map opens at. A dark anchor tenant on the light map is its own edge |
| F8: the dot had no words | "Your position is about 12 m from “Main Gate”, give or take 5 m. GPS does not show which level you are on." For screen readers alone, as `#level-shown` is: the dot is there for who sees it, and a line that comes and goes above the emergency buttons and the steps would move them. Only with the position's level on screen (or no map at all), a place within 30 m, and an accuracy of 30 m or better by the deciding fix, so that one weak fix does not take the words away; not when that fix or the newest is over 10 s old or indoors. Not announced, and no way to go: a straight line is no path. It is in no address, share, log or store |
| F9: two notices no screen reader spoke | One status region, there and empty from the start, for "The map cannot be drawn…" and the note on the screen turning off. The age of the position is outside it |
| F10: the level buttons lay over the notice that there is no map | With no map, the map's part of the page is hidden with its level buttons, and the notice is in the sheet |
| F11: "Search by name or code" was cut in its box | It is the label, seen over the box, and wraps; the box holds no words |
| F12: a height of 11, 0 or abc was answered as an empty field is | The field says, once it is left and not while it is typed, whether it holds nothing, no number, or a height the map has no routes for, with the limits the code uses (`MIN_VEHICLE_HEIGHT_M` and the contract's `maxHeightM`). It never says that another height would do; for any other vehicle it says to ask the staff. It is said once no finger is down, so that the press that left the field is not lost |

**The letters on a badge** ("HF", "AED") are drawn by the stylesheet since F6: axe compares the words in a button with its name, and these stand in for a logo or a symbol. Not a pixel differs. Someone who says "tap HF" to a voice control is not understood; the place's name is.

**What the scan sees now.** axe also judges every state at 1280 by 800 with text at 200 %, and two new states (no map, a wrong height): 45 scans. A walk with the Tab key through the whole page, at three sizes, checks what axe does not: each stop is in sight with nothing over it, and its ring is drawn, by the pixels, at 3:1. It was seen to fail with F4's ring put back. `src/keyboard.browser.test.ts` holds F2 the same way at six sizes, `src/markers.browser.test.ts` F6, `src/map-look.browser.test.ts` F7 and F11, `src/words.browser.test.ts` F8 to F10 and F12.

**From the last review of pull request 390** (all Low): 14.62 is corrected, and a test holds that a cover is judged by the size of the text (Loading Dock to Main Gate, 1366 by 768, 150 %).

**From the review of b2d144b1** (two Medium, four Low, all fixed with a test that failed first). Medium: on a map taller than the screen the arrow keys gave the focus to a place off it; the page now scrolls to the place itself, clear of the sentence for no internet. Medium: F8's line was seen, and pushed "Nearest defibrillator" 46 px up and down as fixes came; it now takes no room. Low: a place under the sentence for no internet was a stop of the keyboard; now only an emergency symbol, which is drawn over it, or a place that scrolling brings clear. Low: a wrong height was answered as an empty field after Enter, and after another way of travelling and back. Low: with no destination nothing announced it; its field has a live region of its own, and the status no longer changes with it, so it is said once. Low: with no map the position was not said after a route indoors. The ring of a place was asked about too: orange is 2.97:1 from the pink of a shop, but the band inside the ring is 3:1 or more from the ring in both schemes, and a test now holds that.

**From the second review of pull request 407** (one Medium, three Low; the pull request was merged while it ran, so a second one fixes them). Medium: the page took the few words for no internet, which lie over the top of a narrow screen's map and move with it, for the sentence held at a wide screen's foot. It scrolled to part a place from them, which nothing can, 67 to 79 px and more at each return, and West Exit, in clear sight, was no stop. Now only the sentence makes the page scroll, and a place wholly under the few words is no stop; one partly under them is, with the rest of it and of its ring in sight. Low: the position in words was that of the deciding fix, but only the newest was asked whether it was old or indoors; now both are. Low: no test held that a wrong height is said after another way of travelling with no Enter first; one does. Low: on a map taller than the screen (driving, text at 150 %, wide letters) Main Gate was 15 to 31 px under the sentence, for the part of the map below the screen counted as room the fit had used up. It no longer does when room is made at the map's foot. Found by walking the rules of the first review again, at eight sizes from 320 by 568 to 1280 by 800, with and without internet and from several places on the page: on a phone on its side in wide letters, a shop's label with its middle in the strip between the sentence and the map's foot was a stop with its badge under the sentence; now it is none. A symbol there (an entrance, stairs) is in sight and stays a stop. **The limit:** at 1024 by 768 with that text and those letters the sentence is 345 px tall and as wide as most of the map, and both names of that way still lie under it.

**Wide letters.** The first form, with 11rem, was red in CI: in the letters of its Linux the three ways of travelling take two rows, and the page was 852 px tall on a screen of 768 or 800. On a wide screen they now reach 0.75rem into the panel's margin, which keeps them in one row, and the least height is 8rem. The shorter page showed a fault that main has too: with text at 150 % in wide letters, the name of the destination (Main Gate) was 8 px under the sentence for no internet, for the fit made room only for the start's name. It now makes it for both, the destination first, as far as the map has the room (the limit is below). With wide letters forced on the page, every test file that CMS-243 changes passes but one older case: a level called "WWWWWWWW", at 390 by 844 with text at 125 %, puts the tag for no internet 0.8 px past the map's edge. Left.

**Left, as the audit left them.** O1: moving the map without a drag is by the zoom buttons and the arrow keys; four buttons to pan would say so. O2: on the ground floor at 390 by 844 the end of the defibrillator's name is under "Zoom in"; its symbol is not, and the list has it.

**Not verified:** a screen reader (VoiceOver, TalkBack), Safari on a real phone, and a person who uses either. By hand in Playwright's WebKit: a drag, a click, a tap and the keyboard on a place, and a tap that leaves the height.

No migration, grant, route of the API, residual, allow-list entry, shortcut, dependency, manifest or format field, storage or change of the content policy.

### 14.67 Which way to set off, in words (CMS-244, 28 December 2026)

**Asked for.** Finding F1 of the accessibility audit of the phone page (first comment on pull request 390): some steps said "Walk about 15 metres to a right turn" and nothing of which way to start, so a person who cannot see the map could not begin. Michael, 28 December 2026: "Yes, fix them". Built by Opus 5.6. 14.66 has the audit's other findings.

**What is said now.** One thing within 5 m of where the person sets off, and the side it is on: "Set off with Stairs A on your right and walk about 15 metres to a right turn." "From East Entrance on Ground of Demo Shopping Centre, set off with the exit behind you and walk about 90 metres to a left turn." The side is "on your left", "on your right", "ahead of you" or "behind you". The rest of the sentence is what it was.

**The things, in this order.**

1. The place that bears the name of the lift or stairs the person just took.
2. The nearest other place of the kinds directions already name as landmarks.
3. "The exit": a door on this level that leads outside, when it is the only door within 25 m and everyone may leave by it. A door that is hidden or leads to a hidden level is a staff door, and is not the exit for staff either. Nor is one that may only be come in by, one with a step for a route that avoids steps, one too low for the vehicle, or one whose name, or the name of a place at it, says it is not for everyone ("Emergency exit", "Staff entrance", "Goods In", "No entry", "Tenants only"). The format has no field for that last case, so a list of words decides it, by whole words.

"The exit" names a thing to set off by; it never sends anyone to it. A door that is **closed for a time** is still named: it still stands there. A closed path still counts as a way out, and so does a one-way path the person may not take, because they can see it.

**When it is said.** Only where it is true of the route's way by 15 degrees or more, and false by 15 degrees or more of every other way out this audience can see. "Left" is so 45 to 135 degrees round, "ahead" within 15 of straight on, "behind" within 15 of straight back. The route's way is followed for its first 5 m, or to the turn the sentence ends at, bends and all, and the thing may not come to be on the other hand in them. Each other way is followed for its first 5 m and through any junction in them, so a thing a person would pass on that side counts against it. A junction less than a metre on is part of where the person stands. The step keeps `needsMap`, its old sentence and the page's warning when:

- nothing qualifies, or the words would fit another way too;
- the name, or a longer name that holds it, stands twice within 25 m, or two lifts there could be meant by it (two with that name, or with none);
- the directions use the same name, or one that holds it, for something else, in any step: "set off with the exit behind you and walk about 60 metres to the exit" would name two doors. A leading "The" does not count, and "the exit" could be any "Exits" or "Way out". What has no name counts by the word it is called by. The name of a path, a level or a building refuses only when it is the very same: "set off with the exit behind you and walk about 15 metres along West Exit" is true and sends nobody wrong, and refusing it would put about 350 steps back to the map. The same thing may be named again in a later step, but not as what the sentence itself leads to;
- the thing is near only through a wall: the paths a person can walk in their first 5 m come 3 m less near to it, or more, than some other path does. That is the distance a route already allows between a place and the path it may end on;
- the thing is less than 1 m away. An imported map often draws a lift's place on the lift's own point: that lift is passed over, and the next thing is tried;
- the start is a position, not a place: GPS may be off by more than the thing's distance.

The route's start is never used, nor its destination, but for one case: the destination is the lift or stairs the person just came out of ("Set off with Lift A on your left and walk about 1 metre").

**Nothing is said from the way a person comes out of a lift, a door or an escalator.** The format gives none of them a facing direction, and the demo's escalators have one point for both levels.

**Counts**, for every route between two public places. "Steps" are those with `needsMap`.

| Map | Travelling | Routes | Routes with such a step, before | After | Steps, before | After |
|---|---|---|---|---|---|---|
| Demo centre (`dev-map-v2`) | Walking | 14,280 | 2,587 | 76 | 2,665 | 76 |
| Demo centre | Avoid steps | 14,280 | 2,550 | 0 | 2,602 | 0 |
| Older centre (`test-site`) | Walking | 21,462 | 10,020 | 166 | 10,183 | 166 |
| Older centre | Avoid steps | 21,462 | 7,781 | 2 | 7,921 | 2 |
| Building fixture | Walking | 30 | 3 | 3 | 3 | 3 |
| Two-level test map | Walking | 30 | 4 | 4 | 4 | 4 |

The demo centre's 2,665 walking steps were 2,048 after stairs, 255 after a lift, 76 after an escalator and 286 at a start on the path; its 2,602 with "Avoid steps" were 2,366 after a lift and 236 at a start. The yard, and vehicles on every map, had none and have none.

**What still needs the map.** Four steps in the older centre start at one of its entrances and go to "West Exit": "the exit behind you" could be taken for it. Every other step left in the two centres is one after an escalator with no place near it. A map maker can settle the escalators today by adding a place for the escalator beside the path. A facing direction on a connector's points would settle them in every map. It is a new field of the format, so it is not built; whether to add it is for Michael.

**Every other step reads as before.** The module before and after was run on every route of the five maps, for the public and the organisation, on foot, step-free and by car: 158,512 routes, 1,129,606 steps. Only steps that had `needsMap` changed, and in those only the words above were added.

**Speed.** Looked for only on a step that would need the map. On a level of 15,000 places the directions of a route of 1,500 paths took a median of 3.4 to 9.1 ms, against 1.6 to 3.9 ms before, on a computer busy with other work.

**Tests.** A fixed example for each rule, and a property test with a judge of its own: it reads the drawing, walks every other way out ten centimetres at a time, and holds that the sentence is true of the right way and of no other. It holds the 15 degrees both ways. It ran on 240,000 drawings beyond the ones each run draws, and found that a corner between two readings half a metre apart could be missed by a degree or two; corners are read now. The same drawings turned, mirrored, and without what is hidden give the same steps, with left and right swapped when mirrored. Each rule was taken out in turn, and each word of the door list, 103 changes in all, and a fixed example failed each time. The property test counts how many sentences it judged; those floors are more than five spreads below the mean of 300 runs (174 and 94), so that chance does not turn a run red.

**The independent review** (28 December 2026, at `1763448d6`) wrote a judge of its own first and found no wrong or ambiguous sentence on both centres and on more than 100,000 random maps. It found one Medium and three Low, all corrected here: a cue could bear the name of another thing the directions lead to; a thing could be near only through a wall; door words were missing ("Goods entrance", "Contractors", "No entry"); and eight planted faults passed the fixed examples, among them the rule that keeps a hidden lift from being noticed. The property test's own judge was also too strict, about once in 90,000 drawings, on maps the checker refuses, and is corrected.

**The second review** (28 December 2026, at `53a76f27a`) found those fixed and again no wrong direction. Corrected after it: the property test's floors were so close to the mean that about one run in 40 was red by chance; "The Terrace" and "Terrace" were two names; and some rules and door words had no fixed example.

**Known limits.**

- In this first pull request a place is judged by its point, not by its shape. 14.68, the second pull request of CMS-244, reads the shape. Both go in before the next player release and before any customer's map.
- A door that is not for everyone is known by hiding it, or by English words in its name. One called only "Door 7" is taken for an exit.
- It is as true as the map: a place drawn on the wrong side of a path gives the wrong side.
- A fork 1 to 5 m on, and a path drawn near but not joined, are treated as directions already treat them: the fork is said when the person comes to it, and the path is not a way out.
- A wall is known only by the paths beside it. A shop beside no nearer path is taken as in reach.
- What the public may not see is not weighed. A staff corridor that a visitor can see with their eyes is a way out the directions do not know of.

**On kiosks** the sentence shows after the next player release. No version number is changed here.

**Not verified:** a person who follows the directions without the map, a screen reader, and a real building's map.

No migration, grant, route of the API, residual, allow-list entry, shortcut, dependency, manifest or format field.

### 14.68 The way to set off reads a shop's shape (CMS-244, second part, 28 December 2026)

**Asked for.** The review of 14.67: a shop that wraps a corner, or stands on both sides of a path, could be said to be on one side by its point while part of it is on another. Built by Opus 5.6.

**What changed.** Where the map draws rooms that could be the place's own, all of every one of them is judged, not only the place's point:

- on the route's way, all of each room must be on the hand that is said, or no wider than "ahead" and "behind" are (30 degrees each way);
- on every other visible way out, no part of any wall of any of them may be where a person could say the same.

For one thing at one step, a room can only take the sentence away: the point must have told the way first. The next thing near is then tried, by the order of 14.67, and if none fits the step keeps `needsMap` and its old sentence. For the directions as a whole that is not so: a name that is not said at one step is free at a later one. When a room takes Hats from step 1, step 3 may say Hats Outlet, which 14.67 left out as too like it; that sentence is judged by itself and is true. The way itself, its distance and its turns never depend on a room.

**Which rooms could be a place's own.** The format does not say, so it is worked out. These are judged together, so that a match in doubt makes the directions more careful, never less:

1. of the rooms it stands in, those with its name; where none has it, all of them, whoever else stands there;
2. every room of its name that comes within 25 m of the person (`setOffAloneM`), wherever the place's point is. The 25 m are measured from where the person sets off on that level, which is the first point of the route there, to the nearest point of the room's bounds, a box drawn north to south: never further than the room itself;
3. for a place with none by rule 1, the only room of its name on the level at any distance, when no other place there has that name (a shop whose point is in the corridor, at its door).

A room of the name elsewhere never takes the place of the room the place stands in: a shop Shoes that stands in a room Hall is judged by Hall, with a room Shoes far away or without it. Before the review of this part only one sure room was judged. One shop drawn as two rooms, and a shop whose point stood in a kiosk, a niche or an atrium inside it, were then judged by the point or by the wrong room, and could be said of the wrong way. The second review found one more: a room was passed over when another place stood in it too, so that a cash machine in a shop's unnamed room, or a neighbour 3 cm behind a wall, brought back a sentence that was false of the room.

A place within 5 cm of a wall stands in the room, also of the wall of a hole. Corridors, lobbies, buildings, yards and car parks are never a place's own room. Of a room with a hole, the outer edge is judged.

**When no room could be its own, the place is judged by its point, as in 14.67.** How often that is, for what the public sees:

| Map | Places | With a room | No room, on a level that has rooms | No room, on a level with none but shared areas |
|---|---|---|---|---|
| Demo centre | 120 | 56 | 33 | 31 |
| Older centre | 147 | 83 | 33 | 31 |
| Yard | 6 | 0 | 0 | 6 |
| Building fixture | 7 | 1 | 1 | 5 |
| Two-level test map | 7 | 0 | 0 | 7 |

No place stands in a room without its name that another place stands in too. The 33 are 25 parking places, 3 entrances, 2 cash machines, an information desk, a defibrillator and a first aid point.

**Leaving the sentence out where the level has rooms and the place matched none** was considered and is not done. For places it would change nothing in the five maps: every place a sentence names has a room. In a real map it would silence cash machines and desks, which have no room to draw. For "the exit", a door and not a place, it would take away 2,678 of the 46,531 sentences.

**What the public may not see** does not exist for a public answer: a hidden room is no outline, and a hidden room or place does not change which other rooms are judged, nor what is left of the limits below. 71,544 routes gave the same steps from the whole map and from the map with everything hidden taken out.

**Routes and steps are the same.** On every route of the five maps, for the public and the organisation, on foot, step-free and by car (158,512 routes, 1,129,606 steps), every step is equal to 14.67's. No sentence was dropped: the invented centres have no shop that wraps a corner beside a path.

**The work on rooms is bounded, whatever the map.** The limits are counts, not time, so the same route reads the same on every device, and the second time as the first. Past a limit the thing is left out as a way to set off; no turn is lost.

| Limit | Value |
|---|---|
| Rooms whose bounds hold the place | 32 |
| For all directions of one route: 25,000 for each thing looked closer at, and 1 for each corner of its rooms from each point it is judged from | 500,000 |

So one route looks closer at 20 things at most. That is also how often it reads walls to find the rooms a place stands in: each corner of the level a few times for each place, of the 100,000 the format allows, and only the first time, for the answer is kept with the graph. A thing is paid for before it is compared with the paths of its level, which is what costs most where many shops are near.

Processor time for one route's directions, on maps the checker accepts, on this computer:

| Map | 14.67 | One sure room, first / later | Now, first / later |
|---|---|---|---|
| A U-shaped room of 5,000 corners, 2,000 places in its yard, 50 shops near | 9 ms | 43,700 / 7 ms | 58 / 42 ms |
| The same room and one shop | 0.4 ms | 34 / 27 ms | 36 / 24 ms |
| A room of 90,000 corners and one shop | 0.3 ms | 388 / 384 ms | 12 / 0.3 ms |
| A room of 90,000 corners, 5,000 places, 50 shops near | 10 ms | not finished in minutes | 79 / 11 ms |
| 1,000 shops within 5 m, each in a room that does not fit, 60,000 path points on the level | 350 ms | 590 / 340 ms | 450 / 420 ms |

Tests hold the limits by counting the corners read, the angles and the distances worked out, not by time.

**Time and memory on a large ordinary map.** Worked out when directions first need it, and kept with the graph; building the graph does none of it. Measured on one floor of 9,000 shops with 8 corners each (19,906 features, just under the format's 20,000), medians of three runs on a busy computer:

| | Node | Chromium |
|---|---|---|
| Building the graph | 13 to 14 ms | 9 to 10 ms |
| Directions as in 14.67 | 3.4 to 4.2 ms | 2.4 ms |
| The first directions on a graph | 13 to 15 ms | 12 ms |
| Later directions | 3.3 to 4.0 ms | 2.5 to 2.6 ms |
| Memory kept after the first | 3.2 MB | 1.2 to 1.5 MB |

**Tests.** Fixed examples for a long front, a shop round a corner, one on both sides of a path, a shop drawn as two rooms, a shop whose point stands in another area (with no name, with another name, with another place in it), a shape with a hole, a set-off point inside a shape, a wall another way goes in through, a room shared with others and a hidden room. The judge of 14.67 draws rooms too, with the thing's name, another or none, and a second room of the name now and then; it reads their walls every 25 cm. With the rules as they are now 120,000 drawings passed, and 60,000 more turned, mirrored or without what is hidden. It found two faults while this was built, both corrected: a place exactly on a wall was in the room on one side and not on the other, and a long wall could pass between two of its corners.

Each rule and limit of this part was taken out or changed in turn, 82 faults, and a fixed example failed for each. That was not so before the reviews: which rooms count, the 30 degrees, the first metres, the view from the path, the 5 cm, a hole's wall, the second of two rooms, a hidden place of the same name, and what is paid for and when were held only by the drawn maps, or by nothing. With rooms drawn fewer sentences are said, so the property test's floors are lower than 14.67's: 60 judged, 3 with a room and 25 turned, against means of 112, 21 and 60 over 300 runs.

**Known limits.**

- A place with no room is still judged by its point.
- A kiosk or a cash machine in a hall that is drawn as a room, and not as a lobby or a corridor, is judged by the whole hall, and so is rarely named: the step keeps the map. A map maker who draws the hall as a lobby gets the sentence back.
- Where a room with the shop's name stands inside a room without it, only the named one is judged.
- A lift or stairs drawn as a room that touches or surrounds the point where the person steps out loses its own sentence, because a wall underfoot is on every side. That is never false. But "with the lift behind you" is the main sentence of 14.67, and on a real or an imported map it may then be rare. To be looked at on the first real map.
- A room with more corners than the limits allow silences its shop.
- The limits are for the work on rooms. Finding what is near compares names pair by pair, as in 14.67: with 2,000 shops within 10 m that is about a second for each route. Not changed here.
- The room is as true as the map. The other limits of 14.67 stand.

**On kiosks** this shows after the next player release, with 14.67. No version number is changed here.

**Not verified:** a real building's map, and the time and memory on a phone or a kiosk's own computer.

No migration, grant, route of the API, residual, allow-list entry, shortcut, dependency, manifest or format field.

### 14.69 A floor plan picture behind "Edit places" (CMS-215, 28 December 2026)

**What a member does.** In "Edit places", one PNG or JPEG for each level, drawn under its rooms, paths and places, to see where a place belongs. It starts in the middle of the level's outline, as large as fits, at half opacity and in its own proportions. It is lined up by two points: a point of the picture and the same point of the map, twice, which scales, turns and moves it without bending it. Or by numbers, with the keyboard alone: how far its middle is from the level's and its width, in metres, and its clockwise turn, in degrees. It can be faded, hidden, fitted again, replaced or removed. Another level has its own.

**It stays in the browser.** The picture is no part of the map. Lining it up is no change: "Changes", "Save" and the warning of unsaved changes do not see it, and a save sends the map alone. It is held in memory, drawn from an address the browser makes for it, and gone once the member leaves or reloads the page; that address is given back when the picture is replaced or removed and when the editor closes. The name of its file is not read.

| Limit | Value |
|---|---|
| Kinds of file | PNG and JPEG, by their first bytes too; no SVG and no PDF |
| Size | 20 MB (20,000,000 bytes), and 8192 pixels a side |
| Two points to match | At least 8 CSS pixels apart, on the picture and on the map |
| A file that is refused | The picture that was there stays |

**Tests.** The matching as a function of its own, and the editor in Chromium with invented plans: the controls by keyboard, touch as the browser emulates it, and accessibility scans in light and dark. One test holds that choosing, moving and turning a picture sends nothing, stores nothing and changes nothing, and that a save after it holds only the place that was moved; it failed with each of four faults put in on purpose.

**Not tested:** a real phone, a screen reader, Safari, Firefox, and a picture of the full 8192 by 8192 pixels.

### 14.70 How often a map's links are opened, by day (CMS-219, 28 December 2026)

**What a member does.** "Opens by day", from Links on a map: the opens of each link for each day, most recent day first, for a range the member chooses, and the same as a CSV file. It starts with today and the 29 days before it. Only days with opens are listed. A revoked link keeps the opens it had. Pull request 418.

**Nothing new is collected.** It reads the daily counts there were (W8 b, section 6.3), a day being the site's day, or UTC for a map without a site. No link's token, no address, and nothing about who opened it. Reading writes no audit row.

**Who.** Every signed-in member who may see the list of links, Viewers too, also when editing Wayfinding is switched off. Another organisation's map gives the same 404 as a map that was never there.

| Limit | Value |
|---|---|
| Range | 92 days, both dates included |
| Rows | 5,000; past it the report is refused whole, so that a file is always complete |
| Requests, for each member and each of the two addresses | 30 a minute, and two at the same time in one API process |

**Tests.** Isolation between organisations, the roles, the limits of days and rows, a revoked link, a label that a spreadsheet would read as a formula, and the page in its states in light and dark.

**Not tested:** a real phone, a screen reader, the file in a spreadsheet program, and load, also across several API processes.

### 14.71 Places of one name told apart on the phone (CMS-181, phone half, 28 December 2026)

When 2 to 20 public places of one level would be listed alike (the same name and the same line under it), the phone page adds "near" and a landmark to that line, in the lists and on the trip card: "Ground · near Bean Theory".

- The landmark is the nearest public place within 50 m, in a straight line, whose name no other place of the level has. It is a shop, food, a café, a library, an information desk, a room, an office, an entrance, a gate, a dock or a weighbridge. "Near" does not say that there is a way through.
- Names are compared as they look: capitals, runs of spaces, invisible characters and the way an accent is stored make no difference.
- Places of a group with the same nearest landmark get no words, nor does a place with none in range. An emergency place never gets them and is never the landmark. A hidden place has no effect.
- The map, its search, its routes and shared addresses are unchanged.

**Limits.** A map made for it, with thousands of landmarks in a ring around thousands of places of shared names, took about 2 seconds to list on a desktop computer; a dense grid of the same size took 54 ms. Not measured on a phone. The touch kiosk’s list now adds “near” and the landmark after the level (CMS-250). It compares the name and level alone because it shows neither category nor room code. This needs a player release. Two defibrillators of one name on a level still read alike, as do two buildings’ “Level 1”.

### 14.72 Several stops on the phone page (CMS-213, 29 December 2026)

Visitors can choose up to five stops in all, including the current destination, in the order they plan to visit them. Directions, distance, time and sharing cover the current stop only. **Next stop** starts from the stop just left or keeps using GPS when available. The page discovers a later stop has no route only when it becomes current, and the visitor can remove it then. Reloading forgets the list.

### 14.73 Several buildings on the phone page (CMS-212, 29 December 2026)

When the public map has levels in two or more buildings, the level buttons stand under the buildings' names, in name order. Each building starts with its highest level, even a roof deck. Levels with no building come last, under no visible heading. A screen reader calls that group "Other levels".

- References keep two buildings of one name apart. An unnamed building is "Unnamed building", numbered in reference order when there are several. A building with no public level has no say.
- "Level 2, East Building" in the lists, the stops and the line under each step, even when no other building has a Level 2. The step's sentence stays the one the kiosk uses. The first building with an indoor ground floor supplies the opening level when nothing else decides it. The order GPS uses stays as it was.
- One scrolling column of short names on a phone, rows of names under each heading on a wide screen. Where two in a group read alike, the wide buttons use the whole label. The list brings a changed level into sight, with its building's name when both fit, and leaves a visitor's own scroll alone between changes.

**Limits.** Still 30 levels at most. No building chooser or search by building. Tried with invented maps in a browser, including a step-free route through two lifts and two entrances. As in 14.62, on a short screen a visitor may have to scroll the page to see the map. The space beside the buttons, as wide as the longest heading, belongs to the list: the map cannot be tapped or dragged there. In a low, wide window, or on a 320 px phone with text at 125 %, a long list can cover an end of the route until the visitor moves the map. Turning the phone can leave the chosen level out of sight in the list until the level changes. A real phone and a screen reader were not tried.

### 14.74 Removing a place in the editor (CMS-217, part 1, 29 December 2026)

In "Edit places", "Remove this place" takes a place out of the next version. Hiding stays the choice for a place that is closed for a while. A removal replaces that place's unsaved edits, and its one undo brings the place back as it was opened. Removing a place that was added and not saved yet cancels the addition. No change to the API, the map format or the permissions.

- A place that is a defibrillator, first aid or an assembly point in the opened version cannot be removed, only hidden. At least one public place must remain.
- The place's room follows as when the place is hidden (14.53). A room hidden this way comes back only with a new map file, an earlier version, or another place shown in it.
- "Before you save" names the apps, active links, directory categories and rooms it affects, also a room that stays public after an earlier hide. Shared addresses and printed codes to a place that was public open the map with no destination; what those that start at it do is in 14.77.
- An added place cannot take the reference of a place removed in the same save.
- When the newest version no longer has the place, the removal counts as done, also after a lost answer. When a colleague changed the place meanwhile, the list says so at that change, as in 14.43.

**Limits.** The publish dialog cannot name the room of a removed place: the place is no longer in the map, so only the editor says it. In a list downloaded earlier, a removed place is "not matched", and a list cannot remove places (14.44). Tried with invented maps in a browser. A real screen, a printed code and a screen reader were not tried.

**Left.** Nothing of the card: adding places by a list, its part 2, is 14.76.

### 14.75 What the review of several stops found on the phone page (CMS-261, 30 December 2026)

Michael, 30 December: fix the findings of the independent review of 14.72. The rules of 14.72 stay as they are.

- **When Next stop is offered.** With later stops, and only while the visitor may be at the current one:
  - there is a route to it, or the visitor has arrived; or
  - there is no route now, but there was one from this start: another way of travelling, or a fix, took it away; or
  - GPS is the start, at least one position has come, and it cannot be used now: inside a building, over 50 m rough, off the paths, or the permission was taken back.

  The next leg starts at the stop just left, by the way of travelling chosen, so a step-free leg has no steps. Next stop is not offered before the first position, while a vehicle's height is missing, or past a stop that has had no route from the start. A route with steps that the page works out while it opens a step-free address does not count: the visitor never saw it.
- **Emergency places while adding a stop.** The picker has the same emergency part as "Where are you going?", and its search finds these places. Its lists by category and type leave them out. Choosing one goes there and clears the later stops, as before.
- **One press.** A tap within half a second of another at the same place on the screen does not count when either is on Next stop or Remove, whatever the page moves under the finger. Only a tap that did something starts the half second: one beside a button does not, nor one that did not count. A held Enter key presses a button once.
- **"Where are you?"** comes back after a stop is added, or its picker is closed, with no start chosen. A tap on the map then answers it. The page brings it into sight, with what was said and the map above it, and its heading has the focus, which opens no keyboard.
- **The focus.** When a fix or the end of a closure hides what has the focus, the focus goes to Next stop, else the first Remove, else "Add a stop", else "To". The status alone says what happened.
- **Back from no route.** When a change of the way of travelling brings a route back, its first step is chosen and its level shown. A fix that brings the same route back leaves the map where it is.

**Limits.** The page cannot know that a visitor stands at a stop: as before, Next stop can be pressed early. With GPS as the start it is now also offered when the first position is far from every path, and when a position cannot be used now although an earlier good one gave no route to the stop, as it was indoors before. Nothing moves without a press. The map's zoom is not changed when a route comes back, only its level. A double tap was tried with a mouse and with events like an iPhone's, not on a real phone; a screen reader was not tried.

### 14.76 Adding places from a list (CMS-217, part 2, 30 December 2026)

"Update from a list" (14.44) can also add places. No change to the API, the map format or the permissions, and a download stays the same, byte for byte.

**Which rows add a place.** The list has two more columns: Latitude (or lat) and Longitude (or lon, lng, long), in decimal degrees with a dot. A row whose Reference is filled is only ever about that place. With Reference blank, the room code is looked up first, on the one level the row names; a code that is ambiguous or may have been shortened leaves the row out. A row that then fits no place adds one when it has a name, a known use, both coordinates and one certain level. The room code is optional. A list never moves a place: for a place that is there, the coordinates are ignored and the row says so.

**What it checks.**

- The position must be inside the level's outline, by the rule of adding by hand (14.65). Nothing is moved. The distance to a path is checked at Save, and a refusal names the row.
- A defibrillator, first aid or an assembly point cannot be added, in the words used for adding by hand.
- A new place is "already on the map" when a place of the same name (capitals and spaces do not count) on its level is within 1 m, by the name on the map or by the one the same list gives.
- New rows that match each other that way are all left out. So are new rows with one room code on one level, also when one of them is refused for another reason.
- Coordinates with fewer than five decimals get a note that the position may be 10 m off or more.

**What the member sees.** New places have a view of their own, "New places", with their level, use and coordinates, each one hidden. Rows can be taken out one by one, and the ticked rows are saved together in one draft or not at all. Every new place is hidden and gets a random reference. The summary names each ticked row that makes a place that is there a defibrillator, first aid or an assembly point, or stops it being one, and the window then opens on Changes. A list may still do that, as before; the editor's own rules are in 14.43.

**Limits.** A list cannot show, hide, remove or move a place, set categories or opening hours, or draw rooms or paths. The limits of 14.44 stay. A room code that a spreadsheet turned into a date is not recognised, so such a row can add a second, hidden place. Tried with invented lists in a browser, not with files saved by a real Excel, Numbers or Google Sheets, and not with a screen reader.

### 14.77 What the review of removing places found in the editor and the publish dialog (CMS-262, 30 December 2026)

Found by an independent review of 14.74. No change to the API, the map format or the permissions, and no new dependency.

- **An emergency place that visitors see now is never lost unsaid.** The publish dialog compares the version with the published map. It names each defibrillator, first aid point and assembly point that visitors would no longer see, or would see as another kind, first and under its published name and kind, however many there are and whatever saves led there, by the editor or by a list. In the list of places the version lacks they come first and are never in "and N more". When what visitors see now cannot be read, the dialog says that it cannot tell this either. "Before you save" also says it when an emergency place stops being one. Changing the kind first and removing the place in a later save stays possible: it is said, not refused. The editor and the list window share one rule (`changesEmergencyKind`).
- **A save whose answer was lost.** Until the page has read whether it went through, for 15 seconds at most, nothing in the draft can be changed, also not by Undo or Remove, and the page says that it is checking. When that read does not settle it, the draft can be changed again, and with nothing left in it the page says "Save not confirmed", never "Saved", until another version is open. The notice then says that reading the map again did not show the save, no longer that it is being read.
- **Where links and codes start.** When a change leaves exactly one public kiosk, or no longer exactly one, "Before you save" says once where the map starts from then on when neither a code nor its link names a starting place that visitors can see, and where it starts so in the opened version. For a removed place it also says where codes that start at it begin: their link's own place, else that one kiosk, else visitors are asked.
- **"Can no longer be reached"** is said only of a place that was moved and loses a route it had to or from a place that remains, by the phone's own route rules; the way out is said too where it loses more. A place in another part of the map no longer gets it because a removal changed which part is the largest. When places that become public are now the larger part of the map and are not joined to the rest, the new ones are named, not those that were there; otherwise the checker's own warning names the place that is cut off, also when it was cut off while hidden. A warning of the checker is left out only where the same thing was just said, where the draft leaves the place's routes as they were, or where all public places are joined and only hidden ones are apart. When a draft adds or moves a hidden place, the warnings stay.
- **Smaller words.** Two places of one name on a level are told apart by code and category, never by a reference (the publish dialog, for a place that goes, adds the reference as the link window does, also when another place takes its name). Hiding a place, or making it an emergency place, also says when that empties a category for an app that shows all categories. The sentence on a public room of a hidden place speaks of the opened version, not of what visitors see.

**Limits.** Two places with the same name, level, code and category still read the same. A map imported with new references for everything lists each emergency place as lost, since a place is known by its reference. A new place without a route can go unsaid in the editor when the same save also takes places away, or when no place could be reached that way before; the publish dialog lists every warning of the checker. On a map too crowded for the reach question only the checker's own warnings remain. On a map as large as the format allows (20,000 features) each check with a moved place holds the page for about 1.5 seconds, the first one after a version is opened for about twice that; with 784 places, 0.1. It takes longer the more places the draft moves: about 4 seconds with 200 of them on the largest map. The checker lists at most 100 places that are cut off: with more, a new one may not be named and an old warning may be called new. By vehicle the question is asked for one 1.5 m high, so a move behind a lower clearance that stops only taller ones is not said. The sentences on rooms and the names on the Undo buttons do not tell levels or codes apart further than before. The list of what a closure cuts off named five places and counted the rest, an emergency place too (14.42), until step 4 of CMS-168 (`docs/wayfinding-kiosk-closures-design.md` section 11). Tried with invented maps in a browser, not on a real phone and not with a screen reader.

### 14.78 What a publish changes in walks, lifts and rooms, by name (CMS-216, step 2 of the drawing tools, 30 December 2026)

Step 2 of `docs/wayfinding-map-drawing-design.md`. Portal only: no change to the API, the map format, the permissions or what is stored, and no new dependency.

- **Against what visitors see now, every way that changes is named.** The publish dialog lists each walk, lift, stairs, escalator, ramp and door that comes, goes, or stays and is not the same: its line, floor, direction, steps, users, height limit, kind or name. They have the words the closures card uses (`wayNames`, one source). It also names each room and other area that goes, gets another outline, use or category (its colour), or goes to another floor, also to one of the same name. Before, it only counted the ways that come. A one-way walk or lift that comes, goes, turns round or is drawn anew is said with where it leads: towards a place, away from it where that is the nearest one to its far end, or to a floor. The place is left out where it does not tell the two directions apart. A way that comes or goes also says when it is not step-free.
- **"Someone who knows this site has walked the ways this publish changes, up to each new or moved place."** This is a second tick. It holds the publish until it is given. It is asked when a way comes, goes or changes in more than a name, when a place comes, moves, is on another floor or takes the name of another place, at a first publish, and when what visitors see now could not be read. The answer is not sent or stored, and the hint says so. Both ticks are taken back whenever what visitors see now or the closures are read again. The server knows nothing of it, so another client can leave it out.
- **An older draft.** When a draft was imported before the version visitors see now, the dialog says that what was changed since is not in it.
- **At an import** the window says how many paths have no reference, hidden ones too. Such a path cannot be closed, and a later version cannot say that it is the same one.

**Limits.** With nothing to compare with (a first publish, a map that was withdrawn, or when what visitors see now could not be read) the ways are counted and not named, though the second tick is asked. Since step 2b (14.81) they are named there as well. A way is known by its reference: a map whose references are all new lists every way as gone and as new. A path with no reference that moves reads as one that goes and one that comes; one that is only drawn from its other end does not. Two ways with the same places near their ends have the same words. A line that moves by less than about 10 cm counts as the same, as for closures. An outline counts as changed at the smallest difference. A floor that gets another name is said for the lifts, stairs and doors that reach it, not for each walk on it. A floor reference that changes only in capitals makes its ways read as drawn differently. The list has no upper limit, like the list of places above it. The dialog holds the page while it names the ways: with every reference new, about 0.3 seconds for 2,000 walks and 784 places, 2 for 5,000 and 2,000, and 16 for 12,000 and 7,000, near the most a map can hold (measured on a busy computer, not in a browser).

### 14.79 Inspect rooms in the editor (CMS-216, step 1 of the drawing tools, 30 December 2026)

Step 1 of `docs/wayfinding-map-drawing-design.md`. Portal only, and it only shows what is there: no change to the API, the map format, the permissions, the draft or what is saved, no new request and no new dependency.

- **"Inspect rooms"** stands in the Picture card, above the picture. It opens "Saved outlines": the rooms and other areas of the level shown, public and hidden, in the order of the file, 50 to a page, with a search by name or reference. An area without a name is called "Unnamed".
- **Choosing one outlines it on the picture,** holes too, and says its name, kind, level, reference, who sees it and how many corners it has. The outline takes no clicks. Choosing an area does not select a place, and choosing a place on the same level keeps the area.
- **It shows the version that was opened,** not the changes that are not saved, and says so. It also works when saving is not possible. The page still needs `map.write`.
- **The choice is cleared** when the level, the version, the search or the page of the list changes, when "Add a place" or "Match two points" starts, and when the panel closes. The search stays when the level or the version changes, so that a member can look for one name on several levels.

**Limits.** An area cannot be changed here, nor chosen by clicking the picture, and the panel does not say which places are inside it. Tried with invented maps in a browser, one of them with 12,000 areas; not on a real phone and not with a screen reader.

### 14.80 Directions read aloud on the phone page (CMS-230, 30 December 2026)

`apps/wayfinding-web` only: no change to the API, the map format or the words of the directions, and no new dependency.

- **"Read aloud"** reads the steps one at a time, from the chosen step to the last, and becomes "Stop reading" meanwhile. It is there for walking and step-free routes, also to the nearest defibrillator or first aid, and never for a vehicle. Nothing is read before a press, and the page does not remember one.
- **Only a voice the browser calls local** (`localService === true`) is used: English, Australian first. Without one there is no button.
- **When the steps change by themselves** the first step may finish if all the steps after it are the same. Later, the new list must end with the step being read and all the unread ones, in the same words. Otherwise, and when the nearest defibrillator or first aid becomes another place, it stops and says "The directions changed. Press “Read aloud” to hear them again."
- **It stops without a message** when the visitor changes the trip, opens a picker or arrives, and when the page is hidden or left, so also when the phone is locked.

**Privacy.** `localService` is only what the browser says. On Android the page cannot tell whether the phone's own speech engine uses the internet. Michael accepted this on 30 December 2026 ("Yes, Android too"), with two sentences in "About this map" that say so (`docs/wayfinding-privacy-draft.md`). A lawyer still has to read that text.

**Limits.** English only, and no choice of voice or speed. It does not read a step as the person reaches it. Tried in Chromium, WebKit and Firefox with a silent stand-in for the voice. Not tried on a real phone: whether it is heard with the ring switch on silent, how it goes together with VoiceOver or TalkBack, and whether it works on Android with the internet off.

### 14.81 What a publish has to confirm by name (CMS-224, step 2b of the drawing tools, 30 December 2026)

Step 2b of `docs/wayfinding-map-drawing-design.md`; the rules are there, under "What the server refuses" and "When the only other way is closed". The publish request has one new optional field, `confirms`. No new route, migration, grant or dependency, no change to the map format, and nothing new is stored but three new reasons in the audit row of a refused publish.

- **Ways newly free of steps.** The publish window lists each and asks for a tick: every lift, ramp, travelator and door, and up to ten walks on a level. With more than ten there is one tick for the level. The walks are drawn thicker on a picture of the level, with the numbers of the list.
- **Emergency places.** A defibrillator, first aid point or assembly point that is new, goes, moves, gets another use or another way has a tick of its own, with what happens to it. One that no walk leads to cannot be published, and has no tick.
- **Closures.** When every way to one is closed for a time, the window says from when until when, and asks for that by a tick.
- **The server decides.** It works out the same with the same function (`wayfindingPublishReview`, `packages/domain/src/wayfinding-publish-review.ts`), against the version visitors see, or saw last while the map is withdrawn. It names what is missing. A page loaded before this step is told to load again.
- **A first publish, and one after a withdrawal,** now also list the ways that come by name. Section 14.78 says they are only counted: that no longer holds.

**Choices the design left open.** Without a public entrance or gate the largest group of places that reach one another on foot counts as the start, and all of them where two are the same size. A place that stops being an emergency one is judged once more. Ways that begin at a place which itself moved count as changed. Where a map has so many step-free lines that comparing them would take too long, they are all asked about.

**One sentence differs from the design.** For a place cut off by closures the window says "every way there is closed" where the design says "the only way left is closed": with two ways that are both closed, the design's words are not true. For people who cannot use steps it says "every way there without steps is closed": a way with steps may still be open. The sentences about who can get there say "from an entrance", or "from the main part of the map" where it shows none. The one about closures and the title of a refusal are judged the same way and do not say it.

**Limits.**

- The window works the list out on the page itself, and again each time the closures are read. On the slowest maps tried that is about seven seconds, during which the page does not answer (measured on a busy Mac outside a browser).
- Every way to an emergency place is compared up to a counted amount of work. How large a map that reaches falls with the number of emergency places. On an invented grid with up to 5 of them about 850 places were still compared, with 20 about 680, and with 50 about 580. **On a larger map any changed way, however far off, names every emergency place with "We could not check whether its way changed"**, so the member confirms each of them at every such publish.
- The slowest maps are not the largest. Of the 20 seconds a check may take, on a busy Mac in the server's worker: the largest map the format takes, and a hall in 1,500 pieces of 60 points, each with 50 closures, up to about 10; 5,000 places along one hall about 8; 9,000 one-way walks with no entrance about 4. Each kind of work has a limit of its own, and the limits add up: **a map made to reach them all takes 17 to 20 seconds, and can end in 503**. The production server was not measured, and is more like GitHub's test machines than like this Mac. There the comparison alone took 15.4 to 16.4 seconds on 7,200 one-way walks with no entrance, where this Mac takes at most 5 when nothing else runs. The tests of the other slow maps took 4 to 15.5 seconds there, the making of the maps included. The rest of a check comes on top, so on such a machine a publish of one of the slowest maps, the largest map included, can end in 503 too. A check that takes longer than 20 seconds answers 503, and nothing is published.
- A map with very many places that each have hundreds of walks at the door (tried: 900 shops inside a ring of 1,600 short walks) is refused at once: "We could not check whether people can walk to" its emergency places. No tick helps; taking out some of the walks or places does. Whether people can walk to such a place is never assumed. So a map of that kind that visitors have already cannot be published again as long as it shows an emergency place, not even unchanged; it stays as it is until then. One that goes is still asked about by name. One that gets another use is refused like the rest, because nobody can say whether its way goes with it.
- With two ways of exactly the same length the check can compare the other one than visitors are led. In a random test with floors drawn over each other that was 3 of 90,913 pairs of places.
- Where the version visitors have is itself too crowded, each of its places counts as one people could walk to. One that never had a way is then refused as if it had lost it. No rule of the refusal is weaker for it.
- On the picture, the numbers of walks a few metres apart cover each other on a phone. On a window of 480 to 639 px they do not, and are about 9 to 11 px high. Walks that would read the same say in the list how long they are and, where the floor has a public place, where their middle is. Lifts and ramps that would read the same say where they are on the first floor where that differs, and on more floors where one is not enough. Where it differs on none (no public place on any of their floors, or the same distance from places of the same name), they still read the same.
- A floor's new name is said for its lifts and stairs, and not for the emergency places on it.
- Which version visitors saw last is read from the audit rows of the publishes. When the retention of audit rows is decided, this has to be looked at: without them each version counts from its first publish, so a withdrawn map whose earlier version was published again can be compared with the wrong one.
- When the API is put back to an older version while pages of the new portal are open, it refuses their publishes, because it does not know `confirms`, until those pages are loaded again.

**Accepted by Michael on 31 December 2026**, to be looked at again by 30 March 2027: RES-169 to RES-174, in the design's table "Residual risks". What he decided on 30 December (DEC-63) stays as decided then.

**When TINNOX prepares a map for a customer** it counts the site's places before it quotes: the condition of RES-170. From about 850 places with 5 emergency places, 680 with 20 or 580 with 50, staff have to confirm every emergency place at almost every publish, and a map with very many walks and places close together may not be publishable at all.

**Not in the design's table of residual risks, and put to Michael beside it.** Not among the six he accepted.

- *A walk that turns round.* A one-way walk that is free of steps and gets the other direction, or both, is listed among the ways that change, with no tick: the design judges a walk by its line and only lifts, ramps, travelators and doors by direction too.
- *A change of the rules for what is public.* The window works out what visitors have now from the stored map and today's rules. The server takes what was stored at that publish. After a release that changes those rules, the server can ask about something the window did not list. The window shows what the server named, but has no tick for it, so such a release has to look at this first.

### 14.83 The editor asks before a hidden room comes back with its place (CMS-216, step 3 of the drawing tools, 31 December 2026)

Step 3 of `docs/wayfinding-map-drawing-design.md`. Portal only: no change to the API, the map format, the permissions or what is saved, and no new dependency. What follows a place is still decided by the rule of 14.53. That rule's result now also comes with a draft that is refused.

- **The question comes before the change.** When a change would make a hidden room public together with its place, the editor names the room and its floor and asks: "Show both with this room name", or cancel. Until the member says yes the draft does not have the change. Closing the question in any way cancels it, and the keyboard's focus starts on the button that cancels. A room without a name is asked about too.
- **Every change goes through it,** not only "Who sees it": also when a shown place is moved into the room, an Undo, and a change of another place that frees the room's name. It is asked as well while something else keeps the draft from being saved, such as a new place without a name.
- **A yes counts for that room only:** its own name in the version opened, the name it was shown by, its floor and its outline. When the room has the name of its place, typing another name for the place does not ask again. Hiding the last place that shows it, and showing it again, does.
- **On another version of the map** a room that is still the same is not asked about again. When another one would come back, the changes that show places in it are left out first, then the editor asks. After a cancel the other changes are still there.
- **While the place itself cannot be saved** (it has no name for a moment, or it stands nearest to a hidden path) a room it would show is asked about once the place is put right.

**Two choices that differ from the design's words.** The design ties a yes to the place and to the revision too. Here a second place in a room that was accepted does not ask again, because visitors see the same room, and a newer version asks only about a room that is not the same.

**Limits.** "Clear room name and show both" came with step 5 (14.85). A distance is judged as it is typed: on the way to 50 m, a 5 can put a shown place into a hidden room, and the question then comes after the 5; dragging the place, or hiding it first, avoids that. In the same way the first letter of a new name for another place can free the room's name, and the question comes at that letter. Two rooms of one name on a floor read the same, and when a newer version brings back a room with two shown places in it, the question names one of them. After a cancel on a newer version, the change that shows another place can be gone too, although the window names one room only and says that the other changes stay: that place would bring an accepted room back under a name that nobody accepted. A list of places cannot show a place, so nothing changes there. The server does not ask: a file, or another client, can still make a room public, and the publish names each room as before. While the draft shows a place again, each key that changes the draft works the rooms out: about 0.1 seconds on an invented map of 7,000 rooms and 7,000 places (measured on a busy computer, not in a browser). Tried with invented maps in a browser, not on a real phone and not with a screen reader.

### 14.84 The map is checked in a worker while the member goes on working (CMS-216, step 4 of the drawing tools, 31 December 2026)

Step 4 of `docs/wayfinding-map-drawing-design.md`. Portal only: no change to the API, the map format, the permissions or what is saved. Nothing new reaches the built portal. The portal lists `playwright` 1.66.1, which the player has already, as a development tool. One security setting changes. Michael allowed both on 31 December 2026 (DEC-63).

- **Where.** `draftChecker` (`apps/portal/src/lib/wayfindingDrawing.ts`) decides it alone. The worker gets the version opened once, then only the edits of each draft, and answers with what the check says. Only the newest draft waits, and a draft that a newer one came after is never told anything.
- **What the member sees.** "Checking…" beside "Before you save" while the changes on the page are not checked yet. The findings of the changes before stay to be read meanwhile, but not that nothing was found; when no change is left they go. A screen reader is told "Checking…" only when a check takes longer than a second, and that nothing was found only when that is new. Save waits until the very changes on the page have passed.
- **When it does not work.** The check runs in the page, as before, when the browser does not start the worker, when the worker fails, or when its file came without exactly its policy or not within five seconds. A check that takes longer than 30 seconds is ended, and the page says "Could not check these changes", with a button to check again. Save waits then too. Nothing of this ever reads as a check that found nothing.
- **Save checks once more.** A checked map loses its proof when it is copied out of the worker. So Save checks the same changes again in the page and sends that map. What does not pass there is not sent.
- **The policy.** `worker-src 'self'` in the portal's page. The worker's file has a policy of its own: only the portal's scripts, and no connection. It can still ask the portal's own server for a script, with the member's cookie. Caddy sends it from the next deploy on; until then the check runs in the page.

**Limits.** Save still stops the page for as long as one check takes: about 0.3 seconds after a rename on the largest map on a grid. After a place was moved it is 1.1 to 1.2 seconds with 3,900 places and 1.7 to 2.3 seconds with 12,000 (Chromium, on a Mac), and 2.3 to 2.6 seconds on the slowest maps tried. So does the check of where a place may stand, and the question about a room, which stay in the page. The page asks for the worker's headers once in each open editor, at the first change. It asks with HEAD, so a proxy that sends another policy with the file itself is not seen. When the headers come and the file never does, each check ends as "Could not check these changes". A browser that holds the worker's file gets a changed policy only with a new file name. On a device so slow that a check needs more than 30 seconds, the map cannot be saved there: that is ten times the slowest check measured on a Mac, and no slow device was tried.

### 14.85 A room's name and who sees it can be changed (CMS-216, step 5 of the drawing tools, 31 December 2026)

Step 5 of `docs/wayfinding-map-drawing-design.md`. Portal and the shared map packages: no change to the API, the map format, the permissions, the audit rows or what is saved, and no new dependency.

- **Where.** "Inspect rooms" gets **"Change this room"**, which opens a small window with "Room name" and "Who sees this room". Apply puts both into the draft at once, so that a room can be hidden and renamed with one press and a question comes once, not at every letter. An empty name is no name. The rest of the room stays as it is: its outline, kind, level and reference.
- **Which rooms.** Rooms, shops, corridors, lobbies and toilets with one plain outline, also those that TINNOX drew. An area of another kind, one with a hole and one whose outline crosses or touches itself can only be looked at. The shared code refuses a change of those, not only the window. "Change it in the map file" is now said only of them.
- **One draft.** The changes of rooms are two new kinds of edit beside those of places, with the same list, Undo, check in the background and Save. A place and a room may have the same reference; neither is ever taken for the other.
- **The order.** The rooms follow their places first, once, as in 14.53. The member's own changes of rooms come after that.
- **A hide is never undone unasked.** When a draft shows a room and also takes a place in it off the visitors' map, the room stays hidden and Save waits. The member undoes the change or presses "Keep my change". The question then says that the place would not be shown. A room that stays public for another place in it (14.53) waits for nothing, unless it was given the name of a place that is hidden. A room that the member set to Hidden stays hidden whatever is applied or undone after it, until the member undoes that or chooses "Visitors". That holds on another version too: a hide that waits there is asked about by nobody, and cancelling the question about other rooms leaves it, and a name typed for a room that stays hidden, in the draft.
- **The question of 14.83 asks more.** It comes before a hidden room is shown, before visitors see another name on a room, and before a room stays without its place. It says when a place that stays hidden has the same name. Taking a name away, and hiding a room, ask nothing. A yes counts for that room, name, floor and outline. A room called by the name of its shown place is not asked about again after a yes to any name; a yes to no name does not count for that.
- **"Clear room name and show both"** stands in the question when a named room would come back with its place. The room is then shown with no name, and its old name is in no part of what visitors get. Undoing the place's change undoes this too. The cleared name also has an Undo of its own, which asks about the old name, also when that is the name of the place.
- **On a newer version** a change of a room is put on again only when that room is the same there: its name, audience, kind, level and outline. Otherwise Save waits until the member undoes the change or keeps it. A room that is gone is said, and never made again. While a change waits, the room chosen under "Inspect rooms" says so and does not say what the change would make of it. When a save's answer was lost and the newest version holds everything that the draft says of a room, that is taken as saved. A hide, and a name that was taken away, stay in the draft all the same, without a line, and are said again when an older version is opened. A typed name and "Visitors" do not: on an older version that change is gone. When the newest version holds only a part of it, all of it stays in the draft, so that a room's changes are put on, or wait, together.
- **A second tap is no answer.** On a phone the question opens where Apply was. For half a second after it opens it takes no press, by a finger, a mouse, Enter or Space, nor a press of the mouse that began then and ends later, nor an Enter held down, and the focus stays on the button that cancels; Escape works at once. The buttons do not look or sound different meanwhile.

**One choice that differs from the plan's words.** The two fields stand in a window and not in the panel itself. What is typed there and not applied cannot be lost by a Save, another level or another version while it is out of sight.

**Limits.** The list under "Inspect rooms" still shows the version that was opened; the chosen room says what the draft makes of it. Changes of rooms cannot be made for several rooms at once, nor from a list. Places in a room are not hidden or shown with it, and the window says so. After "Keep my change" for a room whose place is hidden, a further place in it that is hidden asks again. When a draft hides two places of one room, the question names one of them. A room that the opened version hides already, set to "Visitors" and then to "Hidden" again, is kept hidden by the draft although no line says so; the line comes when its place is shown. A room with no name that is given one and then none again keeps that in the same way; the line comes when a version is opened where it has a name. "Undo all" takes such changes out too. In Firefox and Safari a tap made while the page was too busy to notice it may count as an answer to the question. An outline is tested for crossings in the page: a zigzag of 10,000 corners or more, which no real room has, can stop the page for a second or longer when it is chosen. Each change of a room on a map with 6,000 rooms takes some tens of milliseconds. Tried with invented maps in Chromium, at 320 px and with the keyboard alone; not on a real phone, not in Firefox or Safari, and not with a screen reader.

### 14.86 Rooms are drawn and drawn again (CMS-216, steps 6 and 7 of the drawing tools, 1 January 2027)

Steps 6 (rectangles) and 7 (free outlines) of `docs/wayfinding-map-drawing-design.md`. Portal and the shared map packages: no change to the API, the map format, the permissions, the audit rows or what is saved, and no new dependency. The two are released together. The phone page asks the same questions as before, now of the shared code; what it shows is the same.

- **A new room.** "Add a room" stands beside "Add a place". The member chooses the kind and puts two opposite corners: by a click on the picture (the second click of a double click is none), by a tap and then "Put corner here", or by typing East and North in metres from the centre of the map. The walls run north to south and east to west. An arrow key moves a corner by 0.1 m, a button by 0.5 m. "Use the corner of ..." takes a corner that lies within 1 m exactly, so that two shops share a wall. One within 2 cm is not offered: it counts as the same already.
- **A free outline.** A new room is a "Rectangle" or a "Free outline"; the choice is open until the first corner is put. A free outline is traced corner by corner: by clicks, by a tap and "Put corner here", or by typing and "Add corner". "Finish" closes it, from three corners on. So does a click on the first corner, but not the second click of a double click and not a tap: by touch only "Finish" closes. Then one corner at a time is moved, by a drag, a click or its numbers; "Add a corner after this one" puts one halfway along the next wall, "Remove this corner" stops at three, and "Back one point" undoes each of these. A double tap adds or removes one corner only. A corner that was typed whole stays when the next one is clicked. The line under the picture gives the length of the walls on both sides. "Put it on the wall of ..." puts a corner within 1 m of another room's wall onto it, since at an angle nobody can type that. Corners are kept to about 1 cm.
- **Many corners.** The picture has handles for the chosen corner and its two neighbours, and small marks for the rest. The list shows 50 at a time. A tap takes the nearest corner within reach; the list decides between two that are too near each other to tell apart.
- **From a rectangle and back.** "Change single corners" makes four free corners of a rectangle. One that is a rectangle again opens as one, and where nothing moved the draft has no change.
- **Hidden and without a name.** A new room starts so. Its name and who sees it are changed as in 14.85, with the same question before a visitor sees it. Its reference is made at random when the tool opens and stays the same through every retry. Showing a place that stands in it does not show the room in the same draft: rooms follow their places by the outlines of the version opened. After the save it does, and is asked about by name. When adding it is undone, a "Hidden" that the member set on it stays as a change of its own, with an undo of its own: a save whose answer was lost may have shown the room.
- **An outline that is there.** "Change outline" under "Inspect rooms" moves one corner; the one opposite stays. It is there for each of the five kinds with one plain outline, also when TINNOX drew it: a rectangle, up to 2 cm, by two corners, and any other by each of its own. An outline with a hole, or one that crosses itself, can only be looked at. The old outline stays on the picture until Apply. Places, walks, lifts and stairs never move with it. A room within 2 cm of a true rectangle becomes one when it is changed.
- **What is refused.** An outline that leaves the level, or has a cut-out of it inside, by more than 2 cm, with the walls named (by compass for a rectangle, else by number and corners); walls that cross or touch; a corner nearer than 0.1 m to a wall that does not end in it, which covers short walls, repeated corners, doubling back and narrow necks; two rooms, shops or toilets that cut across each other or have the same outline; more than a map can hold. One wholly inside another is allowed. For a corridor or a lobby the tool only says what it covers. The draft is judged as a whole, whatever order its changes were made in, and only the outlines that it adds or changes. So undoing one change can make another one invalid: that one then says so, and Save waits. That a corner is too near is not held against the member where the saved outline has it already; crossing walls always are.
- **Thin shapes.** Two outlines share ground only where that is deeper than 2 cm, and each wide part of a shape is judged, not one point of it. A wall of 3 cm that came in as a room stops nobody from drawing beside it, and two halls joined by a thin neck are both compared with what lies under them.
- **What it says before Apply.** Which place a tap on each part opens, where the names stand (the middle of an L is often outside it, and the tool says in which room), where a screen in the building takes a place for another room than a phone does, that directions that start near it, or come to this level near it, may use other words, which places are now in the room and which no longer, what the next hide of a place would hide with it (the rule of 14.53), and what the map can still hold. "Apply" waits for that. Of a room that is hidden it says so for once visitors see it, also of the taps in other rooms, which it holds against the draft without this outline, where a hidden room is not seen yet, and of the names. That no place is in it or at its door is said only where that is so: a place that is a symbol of its own on the phone, or is in a smaller room, opens nothing either. The rule for taps and names is the phone page's own, moved to `packages/domain/src/wayfinding-shops.ts` and used by both.
- **A room drawn round a place that the same draft hides.** Rooms follow by the outline of the version opened, so this save would leave the room public where the next one would hide it. The draft then waits, as it does where a member shows a room without its place (14.85): undo one of the two, or "Keep my change". That press is the answer, with no further question: "Before you save" then names the place. The choice is for that outline and that place. The panel's lines about hiding a place say "once this is saved" for the same reason. What "Before you save" says of a room and its place happens by the old outline; no reason speaks of the old one as if it held: it says "in its old outline" where a place is only in that.
- **In a worker of its own.** What an outline changes is worked out beside the check of the draft (14.84), so neither waits for the other. A worker gets one kind of question only, and an answer to an outline that has changed since is told to nobody. That is why there is no job number.
- **A yes covers the outline.** A room that visitors were to see, or that comes back with its place, is asked about again when its outline changes after the yes. The outline of a room that visitors see already asks nothing; "Before you save" says it, and the publish window (14.78) lists it, as it lists a new room.
- **On a newer version** where the room has another outline, the member's own waits until it is undone or kept. After a save whose answer was lost, a new room counts as saved only when it is there and nothing else that the draft says of it is left to do.
- **A drag.** The corner moves as far as the finger, not to it, and may be taken up to 32 px beside it. A second finger, Escape, and a touch that the browser takes away leave the corner where it was. Escape ends the drag first and the tool after that. Save, the choice of level and the other tools wait until the room is applied or cancelled.
- **Nothing drawn is lost unasked.** Leaving the page, signing out and opening another version ask from the first corner that was put or moved, by the page's own question with the name of the room. Cancel and Escape ask once a trace has three corners, or once a saved outline has a changed one. So does the undo of a new room whose outline is being changed. Escape also works from the picture and its zoom buttons. After Apply the focus stands on the line that says what was added, so a second press of Enter starts no other room.

**One choice that differs from the design's words.** The design asks for a magnified view while a corner is dragged. Its reason is that the finger must not cover the corner. That is met by moving the corner by the finger's movement, with the finger beside it, while the corner's numbers, the width and the depth are shown under the picture. So there is no magnified view.

**Limits.** A whole room cannot be moved, turned or copied, a saved room cannot be removed, and its kind cannot be changed. "Back one point" goes back once for each tap, also of a double tap, and nothing brings a step back again. Corners do not snap by themselves, an angle cannot be typed, there are no curves, and a click on a wall adds no corner. A corner or a wall of another outline is offered only within 1 m. Removing a corner of a finely curved outline that came from a file is accepted as long as the new wall is not too near another corner. Which words the directions will begin with is not said: step 9 tries routes. That they may change is not said for a place up to 5 cm outside the old wall, in a room without its name. A small move of a very pointed corner counts as no change, as the ground that it takes or leaves is less than 2 cm deep: up to 23 cm at 10 degrees. In a new rectangle a click after a typed first corner moves that corner and does not put the opposite one; "Back one point" brings it back. After "Discard the drawing" for another version the focus is on the page, one Tab before "Start from". A screen draws a name in its room only where it fits, which depends on its size: look at the preview after a wall has moved. An outline is judged in the page. On an invented floor of 15,000 areas that takes up to 0.2 seconds for 500 corners; for 5,000 corners, which no real room has, the page stands still for 2 to 7 seconds each time the drawing rests. What an outline changes is worked out beside the page: on that floor 0.1 to 0.2 seconds for a shop of 10 m, and 5 to 9 seconds for a room of 150 m that covers a seventh of it (about 25 seconds with 5,000 corners, on a busy computer). After 30 seconds the tool says that it could not be worked out and lets the member apply it. A browser that cannot start a worker does the same work in the page, which stands still for that time and has no such limit. Each time the tool opens, the page asks for the worker's headers once more (14.84). Tried with invented maps in Chromium, by mouse, by touch events and with the keyboard alone; not on a real phone, not in Firefox or Safari, and not with a screen reader.
