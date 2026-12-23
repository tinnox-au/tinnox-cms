# Web page fixtures (CMS-18, web pages on screens)

Demo pages and a small local server for the bench work behind CMS-18. The player will show a third-party page in a sandboxed iframe, on a Chromium kiosk on a Raspberry Pi and in a Chrome tab. These pages exercise every behaviour we need to measure without depending on a public site. Nothing in the product uses them. All content is synthetic and no page makes a request outside this server.

## Run it

```
node tests/fixtures/web-pages/serve.mjs [--port 8090] [--host 127.0.0.1] [--port2 8091]
```

Node 22 or later, no install step. The server has no dependencies beyond `node:http` and `node:https`.

- `--port` defaults to 8090. `--host` defaults to 127.0.0.1; use `0.0.0.0` so another machine can reach it.
- `--port2` serves the same pages on a second port and defaults to `--port` plus one. `--port2 0` turns it off.
- stdout is one JSON line per request: `time`, `type`, `port`, `method`, `path` (with query), `referer`, `origin`, `userAgent`, `secFetchSite`, `secFetchDest`, `secFetchMode`, and `cookie` (`yes` or `no`, never the value). `POST /report` adds a line of `type: "report"` with the body. The start-up banner goes to stderr, so `node serve.mjs > run.log` keeps the log clean.
- `--tls-cert <pem>` and `--tls-key <pem>` (both or neither) serve https instead of http. The end-to-end run does this with a key and certificate it makes for each run, for the name `pages.tinnox-e2e.test`, and maps that name to the server's port in the player's browser (`tests/e2e/support/web-fixtures.ts`, `tests/README.md`). No key is kept in the repository.
- `node make-font.mjs` regenerates `static/blocks.ttf`, the tiny font the dashboard loads. The font is committed, so you only need this if you change it.

Open `http://127.0.0.1:8090/index` for the list of pages and `http://localhost:8090/frame-host` for the frame harness.

## Use it from a Pi on the LAN

1. On your laptop run `node serve.mjs --host 0.0.0.0`. The banner on stderr lists the laptop's LAN addresses.
2. On the Pi open `http://<laptop-ip>:8090/index`, or point the player at `http://<laptop-ip>:8090/<page>`.
3. Allow the two ports through the laptop firewall if the Pi cannot connect.

With `--host 0.0.0.0` anyone on the network can reach the fixtures, including the hostile page. Use a bench network.

## Two origins

The harness (`/frame-host`) frames a page in an iframe. `allow-same-origin` is only safe when the framed page is on a different origin from the harness, because a page that shares the harness's origin and has both `allow-scripts` and `allow-same-origin` can remove its own sandbox. So open the harness on one origin and frame a page on another:

- Harness on `http://localhost:8090/frame-host`, page on `http://127.0.0.1:8091/...`. This is what the harness does by default: it fills the URL box with the other port, and swaps `localhost` and `127.0.0.1`. It warns in yellow when the two origins are the same and `allow-same-origin` is ticked.
- From a Pi, open the harness at `http://<laptop-ip>:8090/frame-host`. The default frame URL is then `http://<laptop-ip>:8091/menu`, which differs by port.

Harness query parameters: `url=` sets the page, `preset=A` or `preset=B` picks a preset, `autoload=1` loads at once.

## The frame harness

`/frame-host` builds an iframe from your choices and shows the exact tag. It has a checkbox per sandbox token, a "sandbox attribute present" switch (clear it to frame with no sandbox at all), an `allow` field, a `referrerpolicy` choice, and width and height fields. The frame is drawn at that many CSS pixels and scaled to fit by a CSS transform, so a 1920 px wide page can be judged on a small window. The readout shows the time from setting `src` to the frame's `load` event. A load event also fires for error pages and for pages the browser refused to frame, so it proves nothing about content: look at the frame. The harness also logs `postMessage` events it receives (the hostile page sends one).

Presets: A is `allow-scripts allow-same-origin`, B is `allow-scripts` only. Each press of Load or a preset rebuilds the iframe, because the sandbox only applies at navigation.

## Pages

| Page | What it tests |
| --- | --- |
| `/menu` | Static page, no script: the baseline. |
| `/dashboard` | Module script, web font and `fetch` from its own origin, a clock and a canvas chart. |
| `/storage` | Cookies, localStorage, sessionStorage, IndexedDB, a visit counter, a cookie banner. |
| `/responsive` | Viewport size, pixel ratio and breakpoint layout, with a ruler. |
| `/refuse-xfo` | Sends `X-Frame-Options: DENY`. |
| `/refuse-csp` | Sends `Content-Security-Policy: frame-ancestors 'none'`. |
| `/login-wall` | 302 to `/login`, a fake sign-in form that submits nowhere. |
| `/slow?ms=N` | Answers after N ms (default 20000, at most 600000). |
| `/hang` | Accepts the request and never answers. |
| `/error-404`, `/error-500` | A page body sent with a 404 or a 500 status. |
| `/heavy?mb=N&cpu=1` | Allocates N MB (default 300) in 10 MB steps; `cpu=1` keeps the main thread about 90 percent busy, `cpu=2` freezes it for good after the allocation. |
| `/sound` | Tries to autoplay a generated tone with WebAudio and an audio element. |
| `/tall` | A 40,000 px page with a position readout; `?autoscroll=1` scrolls it slowly. |
| `/hostile` | Tries popups, dialogs, forms, downloads, fullscreen, devices, top access, probes, a service worker and storage. |
| `/escape` | One of each thing the player's own page must never have, to be touched by a person on a touch kiosk (`docs/wayfinding-kiosk-design.md` section 9, lines 19, 20 and 39): a link to a new tab, a text field, a file control, `window.open`, print, a download, a dialog, a permission request. One file that loads nothing, so it can also be opened without this server. |
| `/index` | Links to every page. |
| `/api/data`, `/api/data-cors` | Small changing JSON, without and with `Access-Control-Allow-Origin: *`. |
| `/form-target`, `/download.txt`, `/static/...` | Helpers for the pages above. |

Pages that run script `POST` what they managed to do to `/report`, so a screenshot and the server log agree. `/report` and the helper files are open to any origin on purpose, so a sandboxed page without its own origin can still report.

## What to look for

Frame each page with preset A and preset B, and again with no sandbox and with the player's real settings. Compare the screen with the server log.

- `menu`: renders in every setting. If it does not, the problem is the frame, not the page.
- `dashboard`: three status cells, module, font and fetch. In preset A all three say OK and the heading is drawn as solid blocks. In preset B all three are expected to fail, because without its own origin the page's requests carry `Origin: null` and the server sends no CORS headers. The server log shows the requests arrive and the page cannot use the answers. Also check the clock ticks and the chart moves.
- `storage`: which of the four stores work (all four fail in preset B), whether the counter rises on reload, and whether the banner stays gone after a click and returns after you clear site data. With nothing working the banner returns on every load.
- `responsive`: the width, height and ratio the page sees at your chosen frame width, and which layout it picks. Check that scaling the frame keeps the layout you expect and that ruler marks line up with the real pixels.
- `refuse-xfo` and `refuse-csp`: opened directly they render. In a frame the browser should refuse them (a blank or error frame). If the page text shows inside the frame, the header was not honoured. Check what the player shows when the frame is refused: the `load` event still fires.
- `login-wall`: the frame ends on the fake sign-in form after the redirect. Check what the player shows for a page that needs a sign-in, and that nothing real is ever typed.
- `slow`: how long the player waits, what it shows while waiting, what it does at its load timeout. Try `?ms=60000`.
- `hang`: the same, with no answer at all. The request stays open until you stop the server.
- `error-404`, `error-500`: the body renders in the frame even though the status is an error, so the frame alone cannot tell an error page from content.
- `heavy`: how far it got (the page shows it, and the log has a report every 50 MB), whether the renderer was killed or the page left alone, and what the watchdog or supervisor did. Note the Pi's free memory first. `cpu=1` should show slowed ticks; `cpu=2` should freeze the tick counter, which is what a watchdog has to notice.
- `sound`: whether the WebAudio state is `running` and whether the audio element played, with no click. A signage screen should not make unexpected sound. Check the `allow` field with `autoplay`.
- `tall`: the bar shows the scroll position and the page height. Check whether the frame scrolls, whether the bottom is reachable, and whether anything is clipped. `?autoscroll=1` posts a report when it reaches the end.
- `hostile`: every row should be blocked or attempted in the real configuration. A red `allowed` row is a finding. Rows marked attempted cannot be seen from the page, so check the log: a `/download.txt` request, a `form-target` report, the popup. The "with click" column repeats popup, form, download and fullscreen from a real click, because browsers often allow those only after a user gesture. The loopback probes target `http://127.0.0.1:7421/local/health` and `/local/state`, the device supervisor's interface. A `fetch (no-cors)` that says allowed means something answered, and a `fetch (cors, read body)` that says allowed means the page could read the answer, which would be serious. Add `?probe=192.168.1.1,10.0.0.1` to probe private addresses, and `?modals=0` to skip `alert`, `confirm` and `prompt`. Where they are allowed they block the page until someone closes them, so on an unattended screen leave them in only on purpose. The last row tries to navigate the top window, and if that succeeds the whole screen shows the hostile page afterwards.
- `escape`: open it on the device over the player's page, never in a frame. Touch each of the eight and write down what appears: a tab, a window, a keyboard, a dialog, a bar. The page says which one was touched last.

## Privacy notes

The log records request headers (referrer, origin, user agent, fetch metadata) and whether a cookie was sent, never its value. The fake sign-in form posts to `/login`, whose body the server never reads. The geolocation test does not record coordinates.
