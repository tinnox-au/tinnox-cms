# Wayfinding phone page (`@tinnox/wayfinding-web`)

Wayfinding lets a truck driver scan a QR code at a kiosk and follow a route on their phone, in a
web page. The route is worked out **on the phone**, so the position never reaches a server.

**This is stage 1A: the phone-only walking test.** A static page loads a site map from three
GeoJSON files, checks them with the same import checker the portal and the API will use, draws
the map with MapLibre GL JS, lets the driver pick a destination, draws the route and shows the
moving GPS position. There is no login, no token, no database and no API call. **A deployed stage
1A does not exist:** the map is served only by the Vite dev and preview servers and by the
development Caddy edge below, and the production build contains no map.

The checker and the route finder are pure code in `packages/domain` (`wayfinding-import.ts`,
`wayfinding-graph.ts`, `wayfinding-route.ts`); the map format is in
`packages/contracts/src/wayfinding.ts`.

## Run

From the repository root (dependencies are already installed by `npm ci`):

| Command | What it does |
|---|---|
| `npm run dev -w @tinnox/wayfinding-web` | Vite development server on `127.0.0.1:5175`. |
| `npm run build -w @tinnox/wayfinding-web` | Production build into `apps/wayfinding-web/dist` (no map file in it). |
| `npm run preview -w @tinnox/wayfinding-web` | Serves the build on `127.0.0.1:5175`. |
| `npm run typecheck -w @tinnox/wayfinding-web` | Type check the page. |
| `npx vitest run --project unit apps/wayfinding-web` | Unit tests of this app only. |

The page is not part of the root `npm run dev` or `npm run start:built`.

### Which map

In `vite dev` and `vite preview` the page fetches `map/roads.geojson`, `map/places.geojson` and
`map/areas.geojson`, and the Vite plugin (`build/wayfinding-plugin.mjs`) serves them from:

- `WAYFINDING_DEV_MAP_DIR`, when set: an **absolute** path to a directory holding those three
  files (process environment or `apps/wayfinding-web/.env.local`); or
- `apps/wayfinding-web/dev-map/`, an invented site around longitude 135, latitude -30, with
  made-up names.

```sh
WAYFINDING_DEV_MAP_DIR="$HOME/maps/my-yard" npm run dev -w @tinnox/wayfinding-web
```

Only those three names are served, with `Cache-Control: no-store`, so an edited export shows on
the next reload; every other path under `/map/` is a 404. The Vite plugin compares the path as it
was sent, before any decoding, so `..`, `%2e%2e`, `ROADS.geojson` or `roads%2egeojson` reaches
nothing. The Caddy edge below is looser about spelling and no looser about files: Caddy's `path`
matcher decodes the path and ignores case, so there `/map/ROADS.geojson` and
`/map/roads%2egeojson` are served, as the same three files and nothing else.

A map file that is a symbolic link is a 404 in `vite dev` and `vite preview` (the plugin asks
`lstat`, so a link under one of the three names cannot hand out another file). The Caddy edge
**does** follow a link: keep none in a map directory it serves. Keep real maps outside the
repository: every map in it is synthetic.

### The map files

Three GeoJSON FeatureCollections in EPSG:4326, as QGIS or GDAL export them (RFC 7946):

- `roads`: LineStrings with `name`, `oneway` (true: only in the drawn direction) and
  `max_height_m`. One road per stretch between two junctions; roads that meet end on the
  identical coordinate (the same digits in the file, as QGIS writes a snapped vertex). Roads
  that cross without a shared point get a warning: a route cannot turn there.
- `places`: Points with a unique `name` (names that differ only in capitals, spaces or invisible
  characters count as the same) and a `kind`: gate, dock, parking, kiosk, weighbridge or
  office. A name needs at least one character that can be seen: one made only of invisible
  characters (a zero-width space, a Hangul filler, a braille blank) is refused.
- `areas`: Polygons with `name` and `kind` (building, yard, parking, other). May be empty.

The page reads at most 1 MB of each file (the format's limits, 500 features a file and 5,000
coordinates in all, keep any map well under that) and waits at most 15 seconds for it; a file that
is larger, slower, missing or not JSON is named with what was wrong, and nothing is checked.

When the checker finds a fault, the page shows the list instead of the map: the code, the file,
the feature (counted from 0, as the checker counts), the point and what to do. Fix each one in
QGIS, export again and reload. Warnings are in a collapsed list under the status.

## The screen

- The status at the top, the map under it, then the destinations: every place except the kiosk,
  as large buttons grouped by kind. The map takes at most half the screen's height, so a
  one-finger drag beside it still scrolls the page.
- Choosing one draws the route, shows its length in metres and scrolls the status and the map
  into view. The length is not announced to screen readers (it changes with every fix); the
  status line is. When a road on the route has a `max_height_m`, the line under the status says
  "Lowest clearance on this route: 4.2 m" (rounded down to the centimetre), announced with the
  route and again only when that figure changes, not with every fix. Routing does not avoid a low
  road yet: the driver is told, and judges. With no position yet, the route starts at the kiosk if the map has exactly
  one; otherwise the page asks for the position.
- **Show my position** starts `watchPosition` with high accuracy, from the tap (Safari asks for
  permission only in a user gesture), and asks for a screen wake lock. The dot has an accuracy
  circle and a short trail of the last fixes. Each fix recomputes the route from the position.
  A fix dated earlier than the newest one is dropped. The status says "GPS is weak" above 30 m
  accuracy, and the dot greys with "No recent position" after 10 s without a fix. A fix worse
  than 50 m (Precise Location off gives a kilometre or more) is not routed from: the page says
  the position is too rough and how to turn Precise Location on, and the route stays at the
  kiosk. A fix in a worse band (good up to 30 m, weak up to 50 m, rough beyond) than the one the
  page decides by replaces it only once it comes more than 5 s after it, so one borderline fix
  does not flip the alert, the route or "arrived"; the dot always shows the newest fix.
- Off every road (further than 30 m, or than the fix's own accuracy): "You are not on a mapped
  road", with the route from the kiosk when there is exactly one. No route by road: "No route to
  _place_", never a guess. "You have arrived: _place_" on a fix of 30 m accuracy or better that
  is within 20 m of the place or of its point on the road, and within 20 m of it by road too (a
  parallel road 15 m from the dock is not arrival). It then holds until a fix is more than 40 m
  from both, and is never shown on a fix older than 10 s ("Waiting for a recent position").
- **Recentre** fits the map to the route, or to the whole map, and the position dot with either. North is always up: no rotation,
  no tilt, no compass. There is no turn-by-turn text and no switch to ignore one-way roads.
- When the page becomes visible again it asks for the wake lock again and restarts the watch.
- Without WebGL the page says the map cannot be drawn; the list, the route length and the status
  still work.

## Privacy

- The position is used in the page and nowhere else. Nothing is sent anywhere: the only requests
  are for the page's own files and the three map files, all on its own origin
  (`connect-src 'self'`).
- Nothing is stored: no cookie, no localStorage, sessionStorage or IndexedDB, no service worker.
  Closing the tab forgets everything.
- No analytics, no error reporting, no fonts or tiles from anywhere else. The map style names no
  URL: no tiles, sprite or glyphs. Place names are DOM elements whose text is set with
  `textContent`.

## Content-Security-Policy

One constant, `POLICY` in `build/wayfinding-plugin.mjs`:

```
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:;
connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'
```

It is sent twice, and `src/build-checks.test.ts` holds both to the constant word for word:

- as a **response header on every response**, with `frame-ancestors 'none'` added (a `<meta>`
  policy cannot set that one): by the plugin in `vite dev` and `vite preview`, and by
  `infra/dev/Caddyfile.wayfinding`, whose header text the test reads;
- as a `<meta>` element in `index.html`, the first thing in `<head>` after the character set, so
  the page keeps the policy when a server sends no header.

**The header is what restricts MapLibre's worker, not the `<meta>`.** By the standard, a worker
started from a file of the page's origin takes its policy from the response that carries that
file, and not from the page that starts it. Served without the header, the worker would run with
no `script-src` and no `connect-src` at all, whatever the page's `<meta>` says. Any server that
serves this page has to send the header on the worker's file too; stage 1B's deployed edge must
do the same. Tried in a Chromium browser against `vite dev` and `vite preview`: the map and a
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
  its controls with `data:` SVG images, hence `img-src data:`; `blob:` is for images MapLibre
  decodes itself.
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
  session.ts      the reducer: events (map loaded or failed, destination chosen, fix, failure,
                  wake lock)
                  to state, and the view of a state at a moment (status, route, dot, trail)
  map-style.ts    the MapLibre style as a plain object, and the live layer's GeoJSON
  geometry.ts     bounds, what Recentre fits, the accuracy circle
  findings.ts     the checker's findings as plain text
src/platform    Browser APIs behind small interfaces
  map-source.ts   loadMap: the three files (1 MB and 15 s each at most), then the checker
                  (stage 1B replaces it)
  geolocation.ts  watchPosition
  wake-lock.ts    Screen Wake Lock
src/ui          DOM helpers and the MapLibre layer (map-view.ts)
src/app.ts      Wiring: events in, view out
build/          Vite plugin: the policy and the other headers, /map/* in dev and preview,
                build checks
dev-map/        The synthetic site (held to the domain fixture by
                packages/domain/src/wayfinding-dev-map.test.ts)
```

## Try it on an iPhone

**Unverified: none of this has been tried on a phone yet.** Safari gives a page the position only
over HTTPS, so a phone on the same Wi-Fi needs an HTTPS edge. `infra/dev/Caddyfile.wayfinding` is
one, for development only. It serves the built page and the three map files on port 8443 with a
certificate from Caddy's own local authority, and proxies nothing.

1. Install Caddy on the Mac: `brew install caddy`.
2. Build the page: `npm run build -w @tinnox/wayfinding-web`.
3. From the repository root, start Caddy with the Mac's local name and the map directory:

   ```sh
   WAYFINDING_DEV_HOST="$(scutil --get LocalHostName).local" \
   WAYFINDING_DEV_MAP_DIR="$PWD/apps/wayfinding-web/dev-map" \
     caddy run --config infra/dev/Caddyfile.wayfinding --adapter caddyfile
   ```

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
7. Open `https://<the host>:8443/` in Safari, choose a destination, then tap **Show my
   position**.

**While Caddy runs, any device on the same network can download the three map files** (there is
no login, and the `.local` name is announced on the network). Run it only on a trusted network
and stop it (Ctrl-C) right after the test. It listens on port 8443 only, and does not serve the
build's source maps.

**Remove the certificate after testing.** That root can vouch for any website to that phone, and
its key is a file on the Mac. On the iPhone: Settings > General > VPN & Device Management, the
Caddy profile, Remove Profile. On the Mac, deleting
`~/Library/Application Support/Caddy/pki/` discards the authority itself.

## What stage 1B changes

- A table for maps, an import page in the portal (the same checker runs there, in the browser,
  and again in the API) and a public link per map, put in the QR code.
- `loadMap` in `src/platform/map-source.ts` is replaced with one POST to the API carrying the
  link token; `connect-src` then names the API origin. The rest of the page stays as it is.
- The page gets a deployed origin and edge like the portal and the player. That edge sends the
  whole policy as a header on every response, the worker's file included (see
  "Content-Security-Policy").

## Tests

`npx vitest run --project unit apps/wayfinding-web` covers the session reducer and its view
(kiosk start or not, routes from fixes, off the map with and without a kiosk, no route, arrival,
stale, weak and rough fixes, a map that failed, the trail, every position failure, the wake lock notes, a sweep of
positions over the development map), the map style (no URL anywhere, the route wider than roads,
both palettes), the live layer, the finding text, `loadMap` against a fake server (the three
addresses, the size limit by declared length and by reading, the deadline), and the build checks
(the policy in the page, in the headers and in the Caddyfile; the forms of a missing or weakened
policy and of an inline script) and the `/map/*` middleware (a symbolic link included).

**Not covered by unit tests**, because they need a real browser or a phone: `src/app.ts`,
`src/ui/map-view.ts` (MapLibre drawing, DOM markers; what recentre fits is
`recentreBounds`, tested), `geolocation.ts` and
`wake-lock.ts`, the behaviour under the policy in a browser, and everything about phones.
