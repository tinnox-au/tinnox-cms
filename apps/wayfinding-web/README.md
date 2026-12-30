# Wayfinding phone page (`@tinnox/wayfinding-web`)

Wayfinding lets a truck driver scan a QR code at a kiosk and follow a route on their phone, in a
web page. The route is worked out **on the phone**, so the position never reaches a server.

The page checks a site map with the same checker the portal and the API use, draws one level at
a time with MapLibre GL JS, lets the visitor pick a start and a destination (by search or by
category), walking, avoiding steps, or driving a vehicle of a given height, lists the route as
steps, draws it, and shows the moving GPS position outdoors. There is no login, no cookie, no
storage and no analytics.

**The page has two modes, and which one it is in depends only on the address it was opened with:**

| Mode | The address | Where the map comes from | For whom |
|---|---|---|---|
| **Link** | has a fragment with `t=<token>` (`https://<map host>/#t=<token>`) | One `POST /map/v1/open` to the page's own origin, with the token alone. The answer (title, starting place, closures in force, the public map) is checked against the contract and the map against the format's own parser and checker before anything is drawn. | **A visitor.** This is the page of a QR code or a link (plan 6.3 and 6.4, step 2.5). |
| **Files** | has no `t`, in `vite dev` and the files build only | The same-origin file the Vite dev and preview servers serve (below): `map/site.json`, a map in one file. | **A developer or a demo.** A host with no such file answers a bare address with one sentence about links; so does a host that answers an unknown address with a web page of its own (a single-page host), which counts as having no file. |

The files mode is the stage 1A page, as it was; its title and "About this map" panel stay hidden,
and it shows the checker's faults and warnings in full, as before. The link mode never reads a
file, shows a visitor only fixed sentences (`src/core/page-messages.ts`: a link that does not
open a map, no connection or too many tries, a map that cannot be shown) and keeps the detail
for `vite dev` and the files build. The public build has no files mode and no detail at all
(below); it is what the deployed map host serves (step 2.6), and no build contains a map.

The address fragment (`#t=...&from=...&to=...&step-free=1&level=...`) is never sent anywhere;
`docs/wayfinding-deep-links.md` is its contract, and `src/core/fragment.ts` is its parser.

The checkers, the route finder and the directions are pure code in `packages/domain`
(`wayfinding-check-v2.ts`, `wayfinding-route-v2.ts`, `wayfinding-directions-v2.ts`); the format
is in `packages/contracts/src/wayfinding-v2.ts`.

## Run

From the repository root (dependencies are already installed by `npm ci`):

| Command | What it does |
|---|---|
| `npm run dev -w @tinnox/wayfinding-web` | Vite development server on `127.0.0.1:5175`. It has no map of its own: name one with `WAYFINDING_DEV_SITE_DIR`, or use `dev:shopping-centre`. |
| `npm run build -w @tinnox/wayfinding-web` | The public build into `apps/wayfinding-web/dist` (no map file, no files mode, no developer text; see below). What the deployed edge serves. |
| `npm run build:files -w @tinnox/wayfinding-web` | The files build: the same page with the files mode and the checker's lists, for trying map files with `vite preview` or the development Caddy edge. Never deployed. |
| `npm run preview -w @tinnox/wayfinding-web` | Serves the build on `127.0.0.1:5175`. |
| `npm run dev:shopping-centre -w @tinnox/wayfinding-web` | `vite dev` on the shopping centre test site (format 2, five levels). |
| `npm run preview:shopping-centre -w @tinnox/wayfinding-web` | The same with `vite preview` (run `build:files` first: the public build shows the bare address's sentence about links). |
| `WAYFINDING_DEV_API=http://127.0.0.1:4000 npm run dev -w @tinnox/wayfinding-web` | The link mode against a local API: the dev (and preview) server forwards `/map/v1/*` to that address, a local one only, and nothing else. The API needs `MAP_ORIGIN=http://127.0.0.1:5175`, the page's own origin, which its Origin check compares; and open the page at `http://127.0.0.1:5175/#t=<token>`, not at `localhost`. With `WAYFINDING_DEV_API` unset a link answers 404. |
| `npm run typecheck -w @tinnox/wayfinding-web` | Type check the page. |
| `npx vitest run --project unit apps/wayfinding-web` | Unit tests of this app only. |

The page is not part of the root `npm run dev` or `npm run start:built`.

### The public build and the files build

`DEVELOPER_TEXT` (`src/developer-text.ts`) is a literal in each build (`vite.config.ts`):

- **The public build** (`npm run build`, what `infra/deploy/Dockerfile.web` ships): false. An
  address with no link gets the one sentence about links and reads no file (there is no files
  mode), and a map that cannot be shown gets its fixed sentence
  (`src/core/page-messages.ts`) and never a list of what the checker or the open said, faults
  or warnings. The code of both is left out of the bundle, and the build fails if any of its
  text is still there (`assertBuildText` of `build/wayfinding-plugin.mjs`, with
  `DEVELOPER_TEXT_MARKERS`).
- **The files build** (`npm run build:files`, `vite build --mode files`) and `vite dev`: true.
  The files mode below with the checker's lists in it, and the detail under a link's
  sentence.

Every build also fails when it holds the portal's or the API's route and role tables
(`FOREIGN_TABLE_MARKERS`: the page imports only the wayfinding parts of `@tinnox/contracts` and
`@tinnox/domain`, which `vite.config.ts` treats as free of side effects), and ships the licences
of MapLibre (BSD-3) and zod (MIT) as `licences/maplibre-gl.txt` and `licences/zod.txt` beside
the page.

### Which map (the files mode)

In `vite dev` and the files build only. With no link in the address, the page asks for
`map/site.json`, a map in one file. When the server has none (404), the page has no map and says
the one sentence about links. Any other failure of `site.json` (not JSON, too large, server
error, timeout) is shown as it is. In `vite dev` and `vite preview` the plugin
(`build/wayfinding-plugin.mjs`) serves:

- `/map/site.json` from the file `site.json` inside the directory `WAYFINDING_DEV_SITE_DIR` names
  (an **absolute** path to a directory; the file must be a regular file, and a symbolic link
  there is refused at start-up with an error), and a 404 when that is not set. `npm run
  dev:shopping-centre` and `preview:shopping-centre` copy `dev-map-v2/shopping-centre.json`, the
  invented shopping centre (five levels, fifty-seven shops in the categories of the look step,
  with two anchor tenants on each shop level, lifts, escalators, a car park ramp; `npm run
  wayfinding:demo-site` writes it), into a temporary directory as `site.json`, and
  `dev-map-v2/logos/*.svg` into its `logos/` folder, point the variable at it, and remove it
  when the server stops.
- `/map/logos/<ref>.svg` from the folder `logos` inside that same directory
  (`build/wayfinding-logos.mjs`, listed before the plugin in `vite.config.ts`), as `image/svg+xml`.
  `<ref>` is a map reference (letters, digits, dots, hyphens, underscores, starting with a
  letter or a digit), read from the raw request path: no other path, no `%` escape and no
  subfolder names a file. A missing file, a symbolic link or one over 16 kB is a 404, any
  method but GET and HEAD a 405, and nothing is served when `WAYFINDING_DEV_SITE_DIR` is unset.
  The demo's fifty-two logos are generated with the map from the shop tables (a coloured shape
  and one or two letters, or a plain mark, each under 2 kB, with nothing active in it); a few
  shops have none, so that the page's fallback is shown.

A private map for a site walk on a real phone is served the same way: its `site.json` in a
directory outside the repository, named by `WAYFINDING_DEV_SITE_DIR` (process environment or
`apps/wayfinding-web/.env.local`).

```sh
WAYFINDING_DEV_SITE_DIR="$HOME/maps/my-site" npm run dev -w @tinnox/wayfinding-web
```

Only that one name and the logos are served, with `Cache-Control: no-store`, so an edited export
shows on the next reload; every other path under `/map/` is a 404. The Vite plugin compares the
path as it was sent, before any decoding, so `..`, `%2e%2e`, `SITE.json` or `site%2ejson` reaches
nothing, and no request names a file: the plugin has the one name. The Caddy edge below is looser
about spelling and no looser about files: Caddy's `path` matcher decodes the path and ignores
case, so there `/map/SITE.json` and `/map/site%2ejson` are served, as the same file and nothing
else: `site.json` inside `WAYFINDING_DEV_SITE_DIR`, the same variable the same way (a 404 when it
is unset or empty), with the same headers and `no-store`; see "Try it on an iPhone".

A map file that is a symbolic link is a 404 in `vite dev` and `vite
preview` (the plugin opens it without following a link and reads that open file, so a link cannot hand
out another file). The Caddy edge
**does** follow a link: keep none in a map directory it serves. Keep real maps outside the
repository: every map in it is synthetic.

### The map file

A map is the document of `packages/contracts/src/wayfinding-v2.ts`.

The page reads at most 8 MB of the file (the format's own limit) and waits at most 15 seconds
for it; a file that is larger, slower or not JSON is named with what was wrong, and nothing is
checked.

The page checks what it read (`src/core/site.ts`): the document goes through
`checkWayfindingMapV2`. The public part is then derived (`deriveWayfindingPublicMap`) and checked
again, and the page keeps, draws and routes on that alone, as the rule of
`packages/domain/src/wayfinding-checked.ts` (guarantee 10) says: a hidden feature is never in the
page's state. When the checker finds a fault, the page shows the list instead of the map: the code,
the layer, the feature (counted from 0), the point and what to do. Warnings are in a
collapsed list under the status.

## The screen

From the top; everything the map shows is also in text, so the page works with no map, a
keyboard, or a screen reader.

- **Status** (announced): what to choose, the route to a place and where it starts, why there is
  no route, "You have arrived", GPS and wake-lock notes. The route length is not announced.
- **Level buttons** over the map, when there is more than one level. A phone shows short names
  in one column, a wide screen whole names in rows. With at most one building the indoor levels
  come first, highest first, then the outdoor ones. When the public levels belong to several
  buildings, each building has a heading, in name order, with its levels below it, highest first
  including a roof deck. Levels with no building come last. The page opens on the first building
  with an indoor ground floor unless a route, position or shared address decides it. With several
  buildings the list scrolls to the level shown when it changes, with its building's heading when
  both fit, and places and directions give the building too, for example "Level 2, East Building".
- **Map** showing one level at a time, its areas, paths and places, the route on that level, and
  where the route changes level. A line under the picker says which level is shown, and where the route
  continues ("Your route continues on Level 2 by the lift, Lift A", "comes from Ground"; "not on
  this level" with where it starts). The map stays on the level the person chose while fixes
  come and go; it goes to the first step's level only when the start, the destination or the
  way of travelling changes. North is always up; names appear on the map when zoomed in,
  and a start and destination always. A tap on a place's marker, or inside a shop, chooses it:
  as the start while the start's picker is open, as a later stop while "Add a stop" is open,
  otherwise as the destination. The markers are buttons too: one stop of the Tab key,
  the arrow keys between those in sight, Enter or a screen
  reader's press to choose. A finger or a mouse on one is the map's (it pans from there too).
- **Stops** sit below the status in the sheet. After choosing a destination, use **Add a stop**
  to choose up to five stops in all, in visiting order. With two or more, a numbered list marks
  the current stop and lets you remove any stop. Choosing another destination replaces the
  current stop. Swap is unavailable while there are later stops. Asking for the nearest
  defibrillator or first aid, or choosing an emergency place, clears the later stops. "Add a
  stop" offers these above its lists, and its search finds them; the lists leave them out. With
  no start chosen yet, "Where are you?" comes back once that picker closes. A double tap, or a
  held Enter key, on **Remove** or **Next stop** counts once.
- **Next stop** starts the next route only when pressed. A place start moves to the stop just
  left. A GPS start stays on the same outdoor level and falls back to that stop, including when
  the last fix is over 10 seconds old at the press. The page works out the route, distance and
  time for the current stop only. If a later stop has no route, you find out when it becomes
  current. Remove it to keep the same start and try the next stop. The button stays when a route
  there was to the current stop goes, for another way of travelling or a fix, and when GPS is the
  start and the position cannot be used: the visitor may be at the stop. It is not there before the
  first fix, or for a stop that has had no route from the start.
- **Directions**: the route's steps as an ordered list, each rendered from the directions'
  `parts` (our words as text, each name from the map in its own bold, quoted element, so a name
  never reads as an instruction; never HTML), with the level it is on. Choosing a step shows its
  level and highlights its line in orange on the map. A step that cannot say which way to go
  (`needsMap`) says "look at the map" and is the one to choose.
- **Choose your route**: "Where are you?" (search by name or code, browse by type, and "Use my
  position (GPS)" when a level is outdoors) and "Where are you going?" (the same, without the
  kiosks); then "How are you travelling?": Walking, Avoid steps (step-free), or Vehicle, which
  asks for the height once, in metres (one that is no number, or not from 1.5 to 10 m, is said at the field once it is left). A map of roads alone opens on Vehicle. The page
  never routes a vehicle of unknown height. With exactly one kiosk it is the start until another
  is chosen. The driving safety notice is at the top of the page while Vehicle is the way of
  travelling, and hidden from someone on foot.
- Buttons are at least 3.5 rem tall; page zoom is on; with reduced motion the map does not
  animate and the page scrolls by jumps.
- **Show my position** starts `watchPosition` with high accuracy, from the tap (Safari asks for
  permission only in a user gesture), and asks for a screen wake lock. The dot (shown on an
  outdoor level) has an accuracy circle and a short trail of the last fixes. When the start is
  "Use my position", each fix recomputes the route from it. The position is taken to be on one
  outdoor level, fixed when it is chosen as the start (the outdoor level of ordinal 0, else the
  lowest), never the level being looked at; the dot is drawn on that level only. A fix inside a
  public building, or whose accuracy circle touches one, is indoors: the dot greys, the fix is
  not routed from or arrived by, and the route is shown from the last start place chosen (or the
  one kiosk) with "You are indoors: follow the steps". Nor does it say "arrived" where two
  outdoor levels lie over the destination. A fix dated earlier than the newest one is dropped. The status says
  "GPS is weak" above 30 m accuracy, and the dot greys with "No recent position" after 10 s
  without a fix. A fix worse than 50 m is not routed from: the page says the position is too
  rough and how to turn Precise Location on, and the route stays at the kiosk (if one). A fix in
  a worse band than the one the page decides by replaces it only once it comes more than 5 s
  after it, so one borderline fix does not flip the alert, the route or "arrived"; the dot always
  shows the newest fix.
- Nothing to route from near the fix (further than 30 m, or than the fix's own accuracy, from a
  road or path this way of travelling may use): "No road or path you can use is near you.", with
  the route from the start place or the one kiosk. No route: "No route to
  _place_" with a reason in plain words (not on a step-free path, no way for a vehicle of that
  height, and what to try); never a guess. "You have arrived: _place_" on a fix of 30 m accuracy
  or better within 20 m of the place or its door, on its level, and within 20 m by the route. It
  holds until a fix is more than 40 m away, and is never shown on a fix older than 10 s.
- **Recentre** fits the map to the route on the level shown, or to the level, and the dot with
  either. There is no compass, no rotation, no tilt.
- When the page becomes visible again it asks for the wake lock again and restarts the watch.
- Without WebGL, when making the map fails, or when MapLibre's worker (a file of its own) does
  not arrive, the page says the map cannot be drawn; the lists, the steps and the status work.
- Through a link the page asks for no logo: nothing serves them there, and the shops show their
  initials. Only the files mode, which has them beside the map, asks for them.
- While the page's script has not come or cannot run (a poor signal, an older browser), a line
  in the markup, shown by the stylesheet after 20 seconds, says what to do. "The map could not
  be reached" has a "Try again" button, which loads the page again.
- "Call 000", shown with the sentence about 000, is a link to `tel:000`: the page's only link.
  A press opens the phone's dialler; the page never opens or presses it, and asks for nothing.
  **Never press it in a test, a probe or a picture run**: a Mac can hand a `tel:` address to
  FaceTime or a paired iPhone. `src/app.test-support.ts` stops a press on any link to a phone
  number in the page's browser tests; a test of a press changes the address first to one that is
  no number. A walk that presses everything it finds must leave this link out.

## Privacy

- The position is used in the page and nowhere else. Nothing is sent anywhere: the only requests
  are for the page's own files and its map (a link's one open, or the map file of the files
  mode), all on its own origin
  (`connect-src 'self'`).
- Nothing is stored: no cookie, no localStorage, sessionStorage or IndexedDB, no service worker.
  The stop list stays in memory, out of the address and browser history. Reloading forgets the
  stops. Closing the tab forgets everything.
- No analytics, no error reporting, no fonts or tiles from anywhere else. The map style names no
  URL: no tiles, sprite or glyphs. Place names are DOM elements whose text is set with
  `textContent`.

## Content-Security-Policy

One constant, `POLICY` in `build/wayfinding-plugin.mjs`:

```
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self';
connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'
```

It is sent twice, and `src/build-checks.test.ts` holds both to the constant word for word:

- as a **response header on every response**, with `frame-ancestors 'none'` added (a `<meta>`
  policy cannot set that one): by the plugin in `vite dev` and `vite preview`, by
  `infra/dev/Caddyfile.wayfinding`, and by the deployed edge (`infra/deploy/Caddyfile`, the map
  host), whose header texts the test reads;
- as a `<meta>` element in `index.html`, the first thing in `<head>` after the character set, so
  the page keeps the policy when a server sends no header.

**The header is what restricts MapLibre's worker, not the `<meta>`.** By the standard, a worker
started from a file of the page's origin takes its policy from the response that carries that
file, and not from the page that starts it. Served without the header, the worker would run with
no `script-src` and no `connect-src` at all, whatever the page's `<meta>` says. Any server that
serves this page has to send the header on the worker's file too, as the deployed edge does. Tried in a Chromium browser against `vite dev` and `vite preview`: the map and a
route draw with the header on every response and nothing is reported as blocked. Not tried in
Safari.

MapLibre runs under it unchanged:

- `maplibre-gl` 6 ships one ES module build (`dist/maplibre-gl.mjs`) and a separate worker
  module (`dist/maplibre-gl-worker.mjs`); there is no longer a separate "CSP build". The worker
  is imported with `?url`, so Vite copies it into `dist/assets/` as a file of this origin, and
  `setWorkerUrl` hands MapLibre that URL. For a same-origin URL MapLibre starts
  `new Worker(url, { type: 'module' })` directly (`worker-src 'self'`); it makes a `blob:` or
  `data:` worker only for a URL on another origin or a page with an opaque origin.
- Inside the worker the header's `script-src 'self'` is enough: the worker module is one file
  with no `import` of its own, and it fetches nothing, since the page hands it GeoJSON objects.
- The worker module can load a script on request (`importScriptInWorkers`, the RTL text plugin):
  by `import()` for an `.mjs` address, and otherwise by `fetch` and `globalThis.eval`. The page
  calls neither (lint refuses both in this app, with `addProtocol` and a popup's `setHTML`), and
  under the header the worker could import only a file of this origin and evaluate nothing: the
  policy has no `'unsafe-eval'`.
- MapLibre's stylesheet is bundled into the page's CSS (`@import` in `src/styles.css`). It draws
  its own controls with `data:` SVG images, but the page uses none of them (no attribution
  control, its own zoom buttons), and its one MapLibre image, the route's arrow, is given as
  pixels (`addImage`), not as an address; nothing else is decoded from an address (no sprite, no
  tiles). So `img-src` is `'self'` alone (step 2.6; it allowed `data:` and `blob:` before), and
  the shops' logos are files of this origin. Tried in Chromium: nothing reported as blocked.
- Every `zod` import goes through `src/zodJitless.ts`, as in the player, so zod never probes
  `new Function`.

With the policy, every response of the dev and preview servers and of the Caddy edge carries
`Permissions-Policy: geolocation=(self), camera=(), microphone=()`, `Referrer-Policy: no-referrer`,
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and
`Cross-Origin-Opener-Policy: same-origin`.

The build fails, for `index.html` as written and again as built into `dist/`:

- unless it has exactly one policy `<meta>` element, with `POLICY` as its content, in `<head>`
  with only comments and other `<meta>` elements before it. A policy inside a comment, in
  `<body>`, after a script, link or style element, or with any other content is refused;
- when any `<script` in it is not an empty element with one `src` that names a file (so an
  attribute that only looks like `src` does not count);
- when the output holds a map file.

These two checks read HTML with patterns, not a parser: they accept one plain way of writing each
thing and refuse the rest, so a page written another way fails the build.

## How it works

```
src/core        Decisions, no DOM and no map library (unit-tested in Node)
  session.ts      the reducer: events (map loaded or failed, start, destination, way of
                  travelling, height, level, step, fix, failure, wake lock) to state, and the
                  view of a state at a moment (status, steps, drawing, dot, trail)
  site.ts         checks what was read: the map, its public part derived and checked again
  places.ts       levels, places, categories and search (the text equivalent of the map)
  steps.ts        the directions as parts, the level notes, the route on a level
  map-style.ts    the MapLibre style as a plain object, and the live layer's GeoJSON
  geometry.ts     bounds, what Recentre fits, the accuracy circle
  findings.ts     the checker's findings as plain text
  fragment.ts     the address fragment: the token and the deep-link values, or nothing
  deep-link.ts    what a link asks for once the map is known (start, destination, mode, level), and
                  the address of the route on the page, for "Share this route"
  closures.ts     the closures in force at a moment, and the note about them
  page-messages.ts the sentences a visitor gets when there is no map to show
src/platform    Browser APIs behind small interfaces
  map-source.ts   openMap: POST /map/v1/open with the token alone (15 s, answer checked against
                  the contract); loadMap (files mode): map/site.json (8 MB, 15 s). Neither
                  checks the map
  page-source.ts  loadPage: which of the two, and the map checked, before anything is drawn
  geolocation.ts  watchPosition
  share.ts        an address to the phone's share sheet, else to the clipboard
  wake-lock.ts    Screen Wake Lock
src/ui          DOM helpers, the place picker and the MapLibre layer (map-view.ts)
src/app.ts      Wiring: events in, view out
src/index.ts    Reads the fragment once and starts the page
build/          Vite plugin: the policy and the other headers, /map/* in dev and preview,
                build checks
dev-map-v2/     The invented shopping centre the development servers show (npm run
                dev:shopping-centre), written by npm run wayfinding:demo-site
test-site/      The tests' own maps: a copy of the centre, and a yard of roads alone
```

## Try it on an iPhone

**Unverified: none of this has been tried on a phone yet.** Safari gives a page the position only
over HTTPS, so a phone on the same Wi-Fi needs an HTTPS edge. `infra/dev/Caddyfile.wayfinding` is
one, for development only. It serves the built page and the map file on port 8443 with a
certificate from Caddy's own local authority, and proxies nothing.

1. Install Caddy on the Mac: `brew install caddy`.
2. Build the page with its files mode: `npm run build:files -w @tinnox/wayfinding-web` (the
   public build, `npm run build`, reads no map file).
3. From the repository root, start Caddy with the Mac's local name and a directory holding the
   map as `site.json`. For the shopping centre (the invented test site):

   ```sh
   SITE_DIR="$(mktemp -d)" && cp apps/wayfinding-web/dev-map-v2/shopping-centre.json "$SITE_DIR/site.json"
   WAYFINDING_DEV_HOST="$(scutil --get LocalHostName).local" \
   WAYFINDING_DEV_SITE_DIR="$SITE_DIR" \
     caddy run --config infra/dev/Caddyfile.wayfinding --adapter caddyfile
   ```

   Remove `$SITE_DIR` afterwards. A private map is served the same way, from a directory kept
   outside the repository. This edge does not serve logos (`/map/logos/...` is a 404 there, as
   every other name is), so the shops show the fallback mark; `npm run dev:shopping-centre`
   serves them.

   The request never names a file: Caddy serves the fixed name only, from the directory the
   variable names. Keep no symbolic link in it (`file_server` follows one).

   Allow incoming connections if the macOS firewall asks. If the phone cannot open the `.local`
   name, use the Mac's LAN address instead: `WAYFINDING_DEV_HOST="$(ipconfig getifaddr en0)"`
   (Caddy then issues the certificate for that address).
4. Caddy writes its local root certificate to
   `~/Library/Application Support/Caddy/pki/authorities/local/root.crt`. The file is set up with
   `skip_install_trust`, so it is not added to the Mac's trust store.
5. Trust it on the iPhone: send `root.crt` to the phone (AirDrop), then Settings > General > VPN &
   Device Management, install the downloaded profile, then Settings > General > About >
   Certificate Trust Settings and turn on full trust for the Caddy root.
6. On the iPhone: Settings > Privacy & Security > Location Services on; in the same list, Safari
   Websites set to "While Using the App" (or "Ask Next Time"), with Precise Location on.
7. Open `https://<the host>:8443/` in Safari, choose where you are and where you are going,
   then tap **Use my position (GPS)** or **Show my position**. The shopping centre has one
   outdoor level (the car park and the street); GPS is not used inside its building.

**While Caddy runs, any device on the same network can download the map files it serves** (there is
no login, and the `.local` name is announced on the network). Run it only on a trusted network
and stop it (Ctrl-C) right after the test. It listens on port 8443 only, and does not serve the
build's source maps.

**Remove the certificate after testing.** That root can vouch for any website to that phone, and
its key is a file on the Mac. On the iPhone: Settings > General > VPN & Device Management, the
Caddy profile, Remove Profile. On the Mac, deleting
`~/Library/Application Support/Caddy/pki/` discards the authority itself.

## What the link mode is, and what is still to come

- Maps, versions and links are in the CMS (plan steps 2.1 to 2.4); the page opens one through
  `openMap` in `src/platform/map-source.ts`, which sends the token alone to its own origin
  (`connect-src 'self'` is unchanged: no new source). `loadPage` in `src/platform/page-source.ts`
  chooses the mode and checks the map; `src/app.ts` shows what it returns.
- **What a link's page does** (plan 6.4): shows the public title and the page's own host at the
  top; starts at the link's starting place, or at `from` when that names a public place; applies
  the deep-link values; applies the closures in force (`src/core/closures.ts`), and opens each
  again at its end time, on the phone, without asking the server. A closure ends by the
  *server's* clock (the answer's `Date` header sets the difference from the phone's), so a phone
  with the wrong time does not open a closed path early. A link's page also holds "About this
  map" (`index.html`; the draft text is `docs/wayfinding-privacy-draft.md`).
- **"Share this route"** (CMS-207), beside the summary of a walking or step-free route: the link's
  address with `from`, `to` and `step-free`, to the phone's share sheet, else copied. A start at
  the phone's position is left out, and the page says so. With later stops, the page says that
  only the route to the current stop was shared or copied. None for a vehicle, for the nearest
  defibrillator or first aid, or in the files mode.
- **"Read aloud"** (CMS-230) reads from the chosen step on foot, until the last step or
  **Stop reading**. It uses an English voice the browser reports as local, Australian first
  (`src/core/read-aloud.ts`, `src/platform/speech.ts`). On some Android phones that voice may
  use the internet.
- **With no internet** (CMS-208) an open page goes on: it asks for nothing after its map is drawn
  (`offline.browser.test.ts`), and says that it still works and is not to be reloaded, where that
  moves nothing that can be pressed: after everything on the page, and over the map, where a tap on it
  chooses nothing that it hides.
- **Accessibility** (CMS-209, CMS-243): `a11y.browser.test.ts` scans the page's main states with
  axe and goes through the page with the Tab key: each stop in sight, with its ring drawn
  (`focus.test-support.ts`). The rules and what each scan covers are in `tests/README.md`; what an
  audit found, and what is left, in plan 14.66.
- **The deployed host** (step 2.6): `{$MAP_HOST}` of `infra/deploy/Caddyfile` serves the public
  build from the web image and forwards exactly `/map/v1/*` to the API. It sends the whole policy
  and the other headers on every answer of the page and its files, the worker's file and a 404
  included (see "Content-Security-Policy"); answers a path with no file with a plain 404, never
  the page and never a redirect; and, like the other hosts, writes no access log.

## Tests

For "Read aloud", `src/core/read-aloud.test.ts` checks the voice and changing steps,
`src/platform/speech.test.ts` stands in for the browser, and `src/read-aloud.browser.test.ts`
and `src/read-aloud-layout.browser.test.ts` use the silent voice in `src/speech.test-support.ts`.

`npx vitest run --project unit apps/wayfinding-web` covers the address fragment (`fragment.test.ts`:
unknown, repeated, over-long and markup-like values) and its agreement with
`docs/wayfinding-deep-links.md` (`deep-link-contract.test.ts`), what a link asks for once the map
is known (`deep-link.test.ts`), `openMap` against a stand-in for the route (`map-open.test.ts`:
the answer, 404, 429, no connection, an answer that fails the contract, the clock) and `loadPage`
(`page-source.test.ts`: both modes, a map that fails the check, the visitor's sentences),
closures applied and ending (`closures.test.ts`, `session.closures.test.ts`), the About panel and
its draft (`about.test.ts`), and the session reducer and its view (starts
and destinations, the kiosk start, vehicle height, routes from fixes, off the map, no route and
its reasons, arrival, stale, weak and rough fixes, a map that failed, the trail, every position
failure, the wake lock notes, a sweep of positions over the yard; levels, the step
list and its selection, level notes, step-free and vehicle routes, a name that reads like an
instruction, on the shopping centre), the map's check and the public-part rule,
levels, categories and search, the steps from parts, the map style and one level's features, the
finding text, `loadMap` against a fake server (the one file, no map when it is not there, the
address, the size limit by declared length and by reading, the deadline), and the
build checks (the policy in the page, in the headers and in the Caddyfile; the forms of a missing
or weakened policy and of an inline script) and the `/map/*` middleware (the map file and a
symbolic link included).

**Not covered by unit tests**, because they need a real browser or a phone: `src/app.ts` (the
link mode was run once in a browser against a local API: see the pull request of step 2.5),
`src/index.ts`,
`src/ui/*` (the DOM wiring, the place picker, MapLibre drawing, DOM markers), `geolocation.ts`
and `wake-lock.ts`, the behaviour under the policy in a browser, and everything about phones.
