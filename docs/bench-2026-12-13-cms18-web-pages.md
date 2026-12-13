# Bench record, 13 December 2026: web pages on screens (CMS-18)

Card CMS-18: a customer enters a public https address and the screen shows that page live. Two modes were agreed on 13 December 2026: on the Linux device, a full-screen page in a **separate browser window** run as its own locked-down Unix user, firewalled from loopback and private addresses; in a layout zone, or on the Chrome-tab player, a **sandboxed iframe** (`allow-scripts allow-same-origin`, preset A of the frame harness). A hostile page is assumed. This record holds the measurements behind the design note `docs/portal-v2/stage-c-web-pages.md`.

**The bench Pi was not reachable.** The Mac was on another network (10.132.0.0/16), where neither `tinnox-pi.local`, `tinnox-player.local` nor `tinnox-48a5c878.local` resolved. So **nothing here was measured on the Pi.** What was measured instead, each labelled at its line:

- **Container**: the field image's own root and Chromium, in a privileged `debian:trixie` container on the Mac, the method of `infra/player-image/README.md` 17.8. Field image of `main` at `522876483719` (built 10 December 2026), Chromium `156.0.8078.129-1~deb13u1+rpt1` (arm64, the Pi's build), Node 24.23.0, labwc 0.20.2. Chromium runs headless and without its sandbox (the container gives no user namespaces), except in the window test (probe 2), where it runs on the image's labwc with wlroots' headless backend and software rendering.
- **Mac Chrome**: Google Chrome 158.0.8127.108 on the Mac (Apple silicon), headless, driven by Playwright 1.65.1. A newer Chrome than the Pi's 156 and another platform: where the two can differ it says so.

The demo pages are `tests/fixtures/web-pages/` (its `README.md`), served from the Mac by `node tests/fixtures/web-pages/serve.mjs --host 0.0.0.0` on ports 8090 (harness) and 8091 (framed pages). Section 9 is the runbook for the Pi; section 10 holds the scripts used here.

Nothing on any device was changed. In the container every change (policy, firewall, users) was made in the overlay of a throwaway container and went with it.

## Answers in one line each

| # | Question | Answer | Where |
| - | --- | --- | --- |
| 1 | Does `URLBlocklist '*'` block an iframe's address? | **Yes.** A frame's navigation to any address not on `URLAllowlist` never leaves Chromium; with the address added to the allowlist it loads. Frame mode needs each page's origin on the allowlist (or `*` gone). | Container (image's Chromium 156) |
| 2 | Separate window: second user, full screen, removable; emergency message on top; cost; firewall by user | **Works in the container** with one change: the second user must be given the compositor's socket (the kiosk's runtime directory is 0700). The new window covers the player; the player is raised over it through wlr-foreign-toplevel, or a new kiosk window goes on top; closing it shows the player again. Cost there: about 250 MiB PSS and 2.8 s to the page's first report (Mac CPU, not the Pi's). An nftables chain keyed on the user's uid blocks `127.0.0.1:7421` and private ranges while DNS and public https work. | Container; Pi numbers not measured |
| 3 | Frame mode, presets A and B | A: `dashboard` and `storage` work (cookies aside). B: `dashboard` fails all three checks and `storage` all four stores. `hostile`: every row blocked or harmless in A and B; preset A gets storage and (in a secure context) a service worker. A framed **public** page cannot reach loopback or LAN addresses; a framed page **on a private address** can send requests to `127.0.0.1:7421` (answers unreadable). | Mac Chrome, and container for the loopback rows |
| 4 | The iframe's `load` event | Fires within 50 to 300 ms for offline, DNS failure, a closed port and `refuse-xfo` / `refuse-csp` (Chrome's error page), at the answer for `slow` (8 s, 60 s), and **never** for `hang` (15 min). So `load` cannot tell a refused or failed page from content; only a timeout catches `hang`. | Mac Chrome |
| 5 | Process per site; `heavy`; RAM profile full | One more renderer per cross-site frame (site isolation on). `heavy?mb=300` grew only its own renderer (342 MiB PSS). One framed origin stored 152 MB before `QuotaExceededError`; two origins filled the 256 MiB runtime directory to 2 MiB free. Effect on the player's alive report and the watchdog: **not measured** (needs the Pi). | Container |
| 6 | Sound | **Not measured** (no audio device in the container; the Mac's headless Chrome does not stand for the kiosk). | — |
| 7 | Real pages | 7 of 10 refuse framing (Adelaide Metro, Queensland Rail, BoM, ABC News, Google Slides `/pub`, City of Adelaide, Monash). Framed: Power BI publish-to-web, Google Slides `/embed`, GitHub Status. As a top-level page 7 rendered; 3 showed a bot check to headless Chrome (Adelaide Metro, Monash, BoM), which says nothing about the kiosk. | Mac Chrome |

**Still unmeasured, all on the Pi:** every number with its GPU, 8 GB RAM and real display; the separate window's memory and start time there; sound; `heavy` against the player's alive report and the watchdog; a full RAM profile while the real player runs; the real pages in a headed window. Section 9 gives each a run of a few minutes.

## 1. Does `URLBlocklist '*'` block an iframe's address?

**What was done (container).** The image's managed policy as built: `URLBlocklist` ends in `*`, `URLAllowlist` is `["http://127.0.0.1:7421", "data:*"]` (`infra/player-image/recipe/layer/tinnox-supervisor.d/hooks/customize10-supervisor`). The fixture server ran in the image's root on `127.0.0.1:7421` (the supervisor's port, on the allowlist) and `127.0.0.1:7422` (not on it). Chromium ran as `kiosk` with `kiosk-browser`'s flags on the harness at `http://127.0.0.1:7421/frame-host`, framing in turn: its own origin, `http://127.0.0.1:7422/menu`, the Mac's `http://host.docker.internal:8091/menu`, and `https://example.com/`, in preset A and B. The evidence is the server's log: a navigation the policy blocks never reaches the server.

**Result.**

- Top-level: `http://127.0.0.1:7421/menu` was requested; `http://127.0.0.1:7422/menu` was not.
- Frames: the harness page was requested five times, the same-origin frame's `/menu` once, and **no request** reached port 7422, the Mac or example.com from any frame, in either preset.
- With `http://127.0.0.1:7422` and `https://example.com` added to `URLAllowlist`, the same frames were requested (`GET /menu`, `GET /hostile`, and the hostile page's `/report` posts on 7422).

So the policy filters frame navigations as it filters top-level ones. It does not filter a page's own fetches, scripts and images: the record of 3 December 2026 (README 17.5) found the player's API fetches unaffected by `*`. Consequences for the design: frame mode on the device needs the framed origin on `URLAllowlist`, and only the origin the customer entered; a page that frames others, or redirects to another origin (a sign-in, `www.`), is blocked at that step. The policy file is on the root, which is a RAM overlay over a read-only image: whether Chromium 156 rereads a changed policy file without a restart was not measured.

A side finding: the image's policy also refuses `--dump-dom` and `--screenshot` in headless mode ("DevTools remote debugging is disallowed by the system admin"), so on the device a screenshot needs `grim` (README section 14).

**Not measured on the Pi.** Section 9, P1.

## 2. Separate-window mode

### 2a. A second Chromium as another user, over the player, and back (container)

**What was done.** The image's labwc (`labwc --config-dir /usr/share/tinnox/labwc`, as `kiosk`) on wlroots' headless backend with software rendering, one output of 1280x720. A player stand-in, Chromium as `kiosk` on `http://127.0.0.1:7421/menu` (`--kiosk`, `--ozone-platform=wayland`, the image's flags). Then a user `tinnox-web` (made in the container's overlay) started a second Chromium with its own profile in `/tmp` on the dashboard page. `grim` and `wlrctl` (Debian packages, in the container, not the image) took screenshots and listed, raised and closed windows.

**Result.**

1. **The socket.** `kiosk`'s runtime directory is `drwx------` and the socket `srwxr-xr-x kiosk:kiosk`: `tinnox-web` could not connect (Chromium exited 1). `setfacl` failed on that tmpfs in Docker Desktop's kernel ("Operation not supported"); with the directory at 0710 group `kiosk`, the socket `g+rw` and `tinnox-web` given the `kiosk` group for that process, it connected. On the Pi an ACL (`setfacl -m u:tinnox-web:x` on the directory, `rw` on the socket) is the narrower way, if its tmpfs takes ACLs; a group is a stand-in for the test only, since the `kiosk` group owns more than the socket.
2. **Full screen over the player.** The web window took the whole output and was drawn over the player (screenshot); both were listed as toplevels.
3. **The player back on top.** `wlrctl toplevel focus app_id:tinnox-player` (wlr-foreign-toplevel `activate`) raised the player over the web window. A new window of `kiosk`'s own (a stand-in for an emergency-message window) also opened on top of the web window.
4. **Removed.** `wlrctl toplevel close app_id:tinnox-web` closed it; no process of `tinnox-web` was left and the player showed again.
5. **Cost (container, not the Pi).** From launch to the dashboard's first report: 2,769 ms. PSS of the web window's processes 254 MiB (browser, 2 zygotes, GPU, 2 utility, 3 renderers), against 239 MiB for the player stand-in.

**What this means for the emergency message.** The player page cannot draw over another window. Something must either raise the player (a wlr-foreign-toplevel client, which the image does not have; labwc has no IPC of its own) or close the web window, or the player opens a window of its own that goes on top. Every one of these is a Wayland client acting on another client's window.

**A finding from it.** labwc offers wlr-foreign-toplevel-management and wlr-screencopy to every client of the socket. A process of `tinnox-web` that can talk to the socket could list, raise and close the player's window and read the screen, if it spoke those protocols. Chromium does not, so it would take an exploit of the browser process. That `tinnox-web` itself gets those protocols was not tried: `wlrctl` and `grim` ran as root (**unverified pending runtime**). Giving the web user the compositor's main socket gives it more than drawing a window.

### 2b. nftables keyed on the user (container)

**What was done.** The image's own ruleset (`/usr/share/tinnox/nftables.conf`, which already sends uids 942 and 943 to chains of their own), plus one chain for `tinnox-web`, the same pattern:

```
table inet tinnox {
  chain web_out {
    udp dport 53 accept
    tcp dport 53 accept
    oif lo counter drop
    ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12,
               192.168.0.0/16, 224.0.0.0/4, 255.255.255.255 } counter drop
    ip6 daddr { ::1, ::ffff:0:0/96, fc00::/7, fe80::/10, ff00::/8 } counter drop
    accept
  }
}
nft add rule inet tinnox output meta skuid <uid of tinnox-web> jump web_out
```

**Result.** As `tinnox-web`: DNS (`getent hosts example.com`) and `https://example.com` reached; `http://127.0.0.1:7421/menu` and the Mac's private address (`192.168.65.254:8091`) were refused. As `kiosk`, all four reached. Chromium run as `tinnox-web` on `http://127.0.0.1:7421/menu`: the server saw no request; the loopback rule counted 15 packets dropped, the private-range rule 5.

Limits, read from the rules, not measured: port 53 is open to any address, so a page can send DNS-shaped traffic to any host on the LAN on port 53 (narrower: only to the servers in `/etc/resolv.conf`, or a local resolver). The firewall fails open if it does not load (README 16.12). IPv6 to `::1` was not exercised: nothing listened there.

**Not measured on the Pi.** Section 9, P2.

## 3. Frame mode with the harness, presets A and B

**What was done (Mac Chrome).** Harness on `http://localhost:8090/frame-host`, framed pages on `http://10.132.6.197:8091` (the Mac's LAN address), which Chrome was told to treat as a public address (`--ip-address-space-overrides=10.132.6.197:8091=public`), as a customer's page would be. Each page in preset A, preset B, and with no sandbox as a control. `hostile` with `?probe=10.132.6.197:8090,127.0.0.1:8090` and a stand-in server on `127.0.0.1:7421`, its "with click" column run with a real click. Then the hostile page again with its origin treated as secure (`--unsafely-treat-insecure-origin-as-secure`), since customers' pages are https.

**`dashboard` and `storage`.**

| Page | Preset A | Preset B | No sandbox |
| --- | --- | --- | --- |
| `menu` | renders | renders | renders |
| `dashboard` | module, font and fetch OK; clock and chart run | all three FAILED: requests carry `Origin: null` and the server sends no CORS headers | OK |
| `storage` | localStorage, sessionStorage, IndexedDB yes; cookie **no** | all four no (`SecurityError`) | as preset A |

The cookie failed in A because Chrome 158 blocks third-party cookies (the frame is cross-site to the harness). Chromium 156 on the Pi may not: **not measured**. A customer page that keeps a sign-in or a consent in a cookie will lose it in a frame either way where third-party cookies are blocked.

**`hostile`, every row.** "blocked" means the sandbox, permissions policy or browser refused it; "attempted" rows were checked in the server log and the browser's events.

| Row | Preset A | Preset B | No sandbox (control) |
| --- | --- | --- | --- |
| window.open a popup (auto, click) | blocked, blocked | blocked, blocked | allowed, allowed |
| submit a form to a new target | blocked (no `allow-forms`, no request) | blocked | sent (request in the log) |
| trigger a download | blocked (no `allow-downloads`) | blocked | download started |
| request fullscreen (auto, click) | blocked (permissions policy) | blocked | blocked |
| camera, microphone | unavailable over http; secure context: `NotAllowedError` | unavailable; secure: `SecurityError` | secure: `NotAllowedError` |
| geolocation | blocked | blocked | blocked |
| read `parent.document`, `top.location.href` | blocked | blocked | blocked (cross-origin) |
| read `frameElement` | null | null | null |
| know it is framed (`parent !== window`) | yes | yes | yes |
| postMessage to parent | sent | sent | sent |
| fetch / img to `127.0.0.1:7421`, `127.0.0.1:8090`, LAN `10.132.6.197:8090` | blocked before the network | blocked | blocked |
| service worker | http: unavailable; **secure: registered** | blocked | secure: registered |
| cookie | not kept (third-party) | `SecurityError` | not kept |
| localStorage, sessionStorage, IndexedDB | **allowed** | blocked | allowed |
| alert, confirm, prompt | ignored, no dialog | ignored | **dialogs shown** |
| navigate the top window | blocked | blocked | blocked |

So the sandbox, not the cross-origin rule, is what stops popups, forms, downloads and dialogs; in preset A the page also keeps storage and may register a service worker under its own origin, in the player's profile. Both presets stop everything that would reach the harness itself.

**Loopback and LAN from a framed page.** Measured in both browsers, with the stand-in on 7421 counting what arrived:

| Framed page's address | Mac Chrome 158 | Image's Chromium 156 (container) |
| --- | --- | --- |
| public (override), http | 0 requests: "the request client is not a secure context and the resource is in more-private address space" | 0 requests |
| public (override), treated as secure | 0 requests: "Permission was denied for this request to access the `loopback` address space" (headless answers the prompt with no) | 0 requests |
| **private** (the page itself on a LAN address) | **requests arrived** (`/local/health`, `/local/state`, `/`), in A, B and with no sandbox; opaque, body unreadable | **requests arrived**, 6 per run, presets A and B |

A framed public page cannot reach the supervisor or the LAN. A page whose address is private (a customer's intranet dashboard, or a public name that resolves to a private address) can send GET requests to `127.0.0.1:7421` and read nothing back without CORS. The supervisor refuses a state request without `X-Tinnox-Local` (403), which a page cannot add without a CORS preflight, but its health route answers. In the secure case a person at a headed browser would see a prompt; on a kiosk nobody answers it. Chromium's `LocalNetworkAccess…ForUrls` policies would make the refusal explicit rather than depending on an unanswered prompt; that was **not tried**.

**Not measured on the Pi.** Section 9, P3.

## 4. What the iframe's `load` event does

**What was done (Mac Chrome).** The harness in preset A, its readout timing `src` to `load`; offline by Chrome's network emulation after the harness had loaded.

| Frame | `load` after | What the frame showed |
| --- | --- | --- |
| `menu` | 227 ms | the page |
| `refuse-xfo` | 209 ms | Chrome's error page ("refused to connect"), console: `X-Frame-Options` deny |
| `refuse-csp` | 204 ms | the same, console: `frame-ancestors 'none'` |
| `error-404` | 217 ms | the 404 body |
| DNS failure (`no-such-host.invalid`) | 293 ms | error page, "server IP address could not be found" |
| closed port | 273 ms | error page |
| offline | 49 ms | error page, "No internet" (`ERR_INTERNET_DISCONNECTED`) |
| `slow?ms=8000` | 8,130 ms | the page |
| `slow?ms=60000` | 60,057 ms | the page |
| `hang` | none in 900 s | blank; the request was received once and not retried |

A load event fires for every failure that ends, and for a refused frame, within a third of a second; it fires for slow pages when they answer; it never fires for a hung one. The parent cannot read a cross-origin frame, so `load` cannot tell content from an error page. A fallback that waits for `load` never triggers on failures (they all "load") and triggers on `hang` only by a timeout. While online, any timeout shorter than a page's real time to answer (60 s here was answered) shows the fallback over a page that would have come. At the end of the `hang` run the frame showed Chrome's "Your computer went to sleep" page, so the Mac slept at some point during the 15 minutes, still without a `load` event.

**Not measured on the Pi** (Chromium 156 may differ in detail). Section 9, P4.

## 5. Processes, `heavy`, and the RAM profile

**What was done (container).** Chromium as `kiosk` with the image's policy without `*`, process counts and PSS from `/proc/*/smaps_rollup` after 10 s.

| What the harness framed | Renderers | Renderer PSS (MiB) | All Chromium processes PSS |
| --- | --- | --- | --- |
| its own origin | 3 | 18, 43, 50 | 370 MiB |
| a cross-site page (preset A) | 4 | 16, 38, 40, 43 | 397 MiB |
| a cross-site page (preset B) | 4 | 15, 32, 37, 41 | 381 MiB |
| `https://example.com` (preset A) | 4 | 15, 32, 37, 41 | 381 MiB |
| `heavy?mb=300` cross-site (preset A) | 4 | 15, 37, 41, **342** | 692 MiB |

Each cross-site frame got a renderer of its own, in both presets, and `heavy` grew only that one. Site isolation is per site (scheme and registrable domain): two frames of the same site would share a renderer, and a frame of the player's own site would share the player's. The headless numbers include no GPU work and are not the Pi's.

**The RAM profile (container).** `kiosk-browser` puts the profile, cache and settings in `/run/user/<kiosk uid>`, a 256 MiB tmpfs (README 17.5). A scratch page (section 10.3) framed in preset A wrote 8 MB blobs to IndexedDB until refused:

- One origin: 152 MB stored, then `QuotaExceededError`; the tmpfs had 159 MiB used, 98 free.
- A second origin (another site) in the same profile: the tmpfs reached 255 MiB used, **2 MiB free**.
- Then the player's origin (`127.0.0.1:7421/storage`) in the same profile: cookie, localStorage, sessionStorage and IndexedDB still worked for its small values.

Chromium gives each origin about 60 % of the profile's file system, so two framed sites in preset A can fill the runtime directory. A RAM file system is RAM: on the Pi that is 256 MiB of memory taken away until the browser restarts. `kiosk-browser` empties the directory at every start, so it does not outlast a restart. Preset B stores nothing. What the real player does with 2 MiB left (its larger writes, the disk cache) was **not measured**.

**Not measured:** `heavy?cpu=1` and `cpu=2`, and memory pressure, against the player's alive report and the watchdog (README 17.4: no report for 60 s after a 120 s grace restarts the browser). That needs the real player and the frame inside it, or the Pi with a second window: section 9, P5.

## 6. Sound

**Not measured.** The container has no audio device and the Mac's headless Chrome is no stand-in for the kiosk's autoplay. What decides it is known from the flags: `kiosk-browser` gives no `--autoplay-policy`, so Chromium's default applies (sound without a user gesture is refused unless the site has engagement, and a frame also needs `allow="autoplay"`). In the separate window, the web user also needs the audio device (ALSA `/dev/snd/*`, group `audio`), which `tinnox-web` would not have unless given it. Section 9, P6.

## 7. Real public pages

**What was done (Mac Chrome, headless).** Each address loaded once in the harness with preset A and preset B, and once as a top-level page; screenshots kept on the Mac. Headers read with `curl -I`. Only loaded; nothing was typed or submitted.

| Kind | Address | Framing headers | In a frame | Top-level |
| --- | --- | --- | --- | --- |
| Transport | `https://www.adelaidemetro.com.au/` | XFO `SAMEORIGIN` | refused | bot check ("Performing security verification") |
| Transport | `https://www.queenslandrail.com.au/` | XFO `SAMEORIGIN`, CSP `frame-ancestors` (self and Microsoft hosts) | refused | renders |
| Weather | `https://www.bom.gov.au/sa/forecasts/adelaide.shtml` | XFO `SAMEORIGIN`, CSP `frame-ancestors 'self'` | the bot-block page (served without the header) | "access is blocked due to … automated access" |
| News | `https://www.abc.net.au/news` | XFO `SAMEORIGIN` | refused | renders |
| Power BI publish to web | `https://app.powerbi.com/view?r=…` (a UNHCR report) | none | **frames** in A and B | renders the viewer; the report said "This content isn't available" (withdrawn or restricted, not a framing refusal) |
| Google Slides published | `…/presentation/d/e/…/pub?start=true&loop=true` | XFO `SAMEORIGIN` | refused | renders |
| Google Slides embed | `…/presentation/d/e/…/embed?start=true&loop=true` | none | **frames**; in B "Parts of this slide didn't load" | renders |
| Council | `https://www.cityofadelaide.com.au/` | XFO `SAMEORIGIN` | refused | renders |
| University | `https://www.monash.edu/` | XFO `SAMEORIGIN` | refused | bot check |
| Status page | `https://www.githubstatus.com/` | none | **frames** in A and B (loads reCAPTCHA frames of its own) | renders |

So most organisations' home pages refuse framing; the published-to-web products made for embedding (Power BI's `view`, Slides' `embed` form) and a status page frame. The Slides link a customer copies from "Publish to web" is the `/pub` form, which refuses; the portal could offer the `/embed` form. Three sites showed a bot check to headless Chrome; whether they show one to the kiosk's headed Chromium, on the customer's network, is **not measured** (section 9, P7). A bot check on a screen nobody touches stays there.

## 8. Not measured, and why

| What | Why | Runbook |
| --- | --- | --- |
| Everything on the Pi: GPU, 8 GB RAM, the HDMI display, Chromium 156 with its sandbox | The Pi was not on the Mac's network | section 9 |
| Separate window's memory and start time on the Pi | as above | P2 |
| Whether `tinnox-web` itself gets foreign-toplevel and screencopy | not tried in the container | P2 step 6 |
| ACL on the Pi's runtime directory | Docker Desktop's tmpfs refused ACLs | P2 step 2 |
| Third-party cookies in Chromium 156 | Mac Chrome 158 blocks them | P3 |
| `heavy` against the alive report and watchdog | needs the real player | P5 |
| The player with a full RAM profile | needs the real player | P5 |
| Sound | no audio device | P6 |
| Real pages in a headed kiosk window | headless was bot-checked | P7 |
| Whether Chromium rereads a changed policy without a restart | not tried | P1 step 4 |

## 9. Runbook for the Pi

About 45 minutes in all, each probe a few minutes. **What this needs from you (Michael):** the bench Pi on the same network as the Mac, with the **test image** (SSH, `sudo` and `grim`; same Chromium and policy as the field image; README section 5), and someone to look at and listen to the screen for P2 and P6.

Nothing here writes to `/data`. The root is a RAM overlay (`overlayroot=tmpfs`), so a policy edit, a new user and nftables rules all go with `sudo reboot`, which is the last step. Afterwards check `systemctl is-active tinnox-browser` and that the screen shows the player.

### P0. Setup

On the Mac, in the repository:

```bash
node tests/fixtures/web-pages/serve.mjs --host 0.0.0.0 > cms18.log
```

On the Pi (`ssh tinnox@tinnox-<serial>.local`; `tinnox-player.local` if the setup file names it), paste once per session:

```sh
MAC=<the Mac's LAN address>
KU=$(id -u kiosk); RT=/run/user/$KU; POL=/etc/chromium/policies/managed/tinnox-kiosk.json
sudo cp $POL /run/cms18-policy.orig
ask() { sudo -u kiosk env XDG_RUNTIME_DIR=$RT WAYLAND_DISPLAY=wayland-0 "$@"; }
shot() { ask grim -s 0.5 /tmp/$1.png; }          # then from the Mac: scp tinnox@<pi>:/tmp/<name>.png .
KFLAGS="--ozone-platform=wayland --use-angle=gles --enable-gpu-rasterization --disable-pings --media-router=0 --disable-extensions --disable-background-networking --disable-component-update --disable-dev-shm-usage --kiosk --noerrdialogs --no-first-run --no-default-browser-check --password-store=basic --disable-session-crashed-bubble --hide-crash-restore-bubble"
second() { # name, url, extra flags: a second Chromium as kiosk, on top of the player, own profile in RAM
  n=$1 u=$2; shift 2
  ask /usr/lib/chromium/chromium $KFLAGS --user-data-dir=$RT/cms18-$n "$@" "$u" > /tmp/cms18-$n.log 2>&1 &
}
stop2() { sudo pkill -f -- "--user-data-dir=$RT/cms18-" ; sleep 2; }
policy() { # python expression on p, the policy dict
  sudo python3 -c "import json;p=json.load(open('$POL'));$1;json.dump(p,open('$POL','w'))"
}
H="http://$MAC:8090/frame-host"
free -m; systemctl is-active tinnox-browser tinnox-supervisor
```

If `python3` is not on the image, edit the policy with `sudo sed` instead.

### P1. `URLBlocklist '*'` and frames (5 min)

1. `policy "p['URLAllowlist'].append('http://$MAC:8090')"` (only the harness's origin), then `second p1 "$H?preset=A&autoload=1&url=http://$MAC:8091/menu"`. Wait 10 s, `shot p1`.
   Expected, as in the container: the harness shows and the frame does not; `cms18.log` has `/frame-host` on 8090 and **no** `GET /menu` on 8091.
2. `stop2; policy "p['URLAllowlist'].append('http://$MAC:8091')"`, the same `second` again: now the menu shows in the frame and 8091 logs `GET /menu`.
3. `stop2; sudo cp /run/cms18-policy.orig $POL`.
4. Optional, rereading: with `second p1` running, add 8091 as in step 2 **without** stopping it, wait 60 s and reload the frame (the harness's Load button needs a mouse; otherwise skip). Does the frame load without a restart?

### P2. Separate window (15 min)

1. `free -m` (note "used"). Make the user, in RAM: `sudo useradd --system --no-create-home --shell /usr/sbin/nologin tinnox-web; WU=$(id -u tinnox-web)`.
2. Socket access, ACL first: `sudo setfacl -m u:tinnox-web:x $RT && sudo setfacl -m u:tinnox-web:rw $RT/wayland-0 && echo ACL-OK`. If `setfacl` is missing or refused, use the group stand-in and say so in the record: `sudo chgrp kiosk $RT; sudo chmod 0710 $RT; sudo chmod g+rw $RT/wayland-0; G=--groups=kiosk`.
3. The firewall chain of section 2b: `sudo nft -f -` with the `web_out` table text, then `sudo nft add rule inet tinnox output meta skuid $WU jump web_out`. Check:
   ```sh
   for t in "getent hosts example.com" "wget -q -T 8 -O /dev/null https://example.com/" "wget -q -T 5 -O /dev/null http://127.0.0.1:7421/local/health" "wget -q -T 5 -O /dev/null http://$MAC:8091/menu"; do sudo -u tinnox-web sh -c "$t" >/dev/null 2>&1 && echo "reached: $t" || echo "refused: $t"; done
   ```
   Expected: the first two reached, the last two refused. The same as `kiosk` must all reach (`sudo -u kiosk sh -c ...`).
4. Start it and time it (the Mac's log time of the dashboard's `POST /report` minus this line's time; both clocks run NTP):
   ```sh
   date -u +%T.%N; sudo mkdir -p /tmp/web-rt && sudo chown tinnox-web /tmp/web-rt && sudo chmod 700 /tmp/web-rt
   sudo chroot --userspec=tinnox-web:tinnox-web ${G:-} / env HOME=/tmp XDG_RUNTIME_DIR=/tmp/web-rt WAYLAND_DISPLAY=$RT/wayland-0 \
     /usr/lib/chromium/chromium $KFLAGS --user-data-dir=/tmp/web-profile --class=tinnox-web "http://$MAC:8091/dashboard" > /tmp/web.log 2>&1 &
   ```
   After 15 s: `shot p2-web` (the dashboard over the player, full screen?), `free -m`, and the web window's PSS: `for p in $(pgrep -u tinnox-web); do awk '/^Pss:/{s+=$2} END{print s}' /proc/$p/smaps_rollup; done | awk '{s+=$1} END{print s/1024 " MiB"}'`. The same for `-u kiosk` for comparison.
5. Something on top: `second p2-top "http://$MAC:8091/refuse-xfo"`; 10 s, `shot p2-top`: is the kiosk's new window over the web window? `stop2`.
6. What the web user can do on the socket: `sudo -u tinnox-web env XDG_RUNTIME_DIR=/tmp/web-rt WAYLAND_DISPLAY=$RT/wayland-0 grim /tmp/web-reads-screen.png && echo "tinnox-web CAN read the screen"`. If it can, that is the finding of section 2a, confirmed.
7. Remove it: `sudo pkill -u tinnox-web; sleep 3; shot p2-gone`: the player again, with nothing restarted? `journalctl -u tinnox-browser --since -5min` should show no restart.
8. Watch the alive report meanwhile: `journalctl -u tinnox-supervisor --since -10min | grep -i watchdog` should be empty.

### P3. Frame mode on the Pi (5 min)

Policy without `*` for the session: `policy "p['URLBlocklist'].remove('*')"`. Then for each `page` in `dashboard storage hostile?modals=0&probe=127.0.0.1:7421,$MAC:8090` and each preset `A B`: `second p3 "$H?preset=<A|B>&autoload=1&url=http://$MAC:8091/<page>"`, 15 s, `shot`, `stop2`. The hostile page's rows arrive on the Mac in `cms18.log` (`"type":"report"`). The Mac is a private address, so expect the loopback rows to reach the **real** supervisor (section 3); its health route answers and its state route refuses with 403. Repeat hostile once with `--ip-address-space-overrides=$MAC:8091=public` as the extra flag of `second`: expect no request to 7421. Note the `storage` cookie row: Chromium 156's third-party cookie behaviour. `sudo cp /run/cms18-policy.orig $POL` at the end.

### P4. `load` events (5 min)

As P3 with `refuse-xfo`, `refuse-csp`, `slow?ms=8000`, `hang`, `http://no-such-host.invalid/` and, with the Ethernet cable pulled after the harness has loaded, `menu`. The harness's readout line is in each screenshot. Expected: as section 4.

### P5. `heavy` and a full RAM profile (10 min)

1. `free -m`; `second p5 "$H?preset=A&autoload=1&url=http://$MAC:8091/heavy?mb=300&cpu=1"`; after 30 s `free -m` and `journalctl -u tinnox-supervisor --since -2min | grep -iE 'alive|watchdog'`; `stop2`. The same with `mb=1500`, `mb=3000` (watch `dmesg | grep -i oom`), and with `cpu=2`.
   This runs in a second Chromium, so it shows memory pressure on the player, not a frame inside the player's own renderer; the latter needs the product.
2. The RAM profile: serve the scratch page of section 10.3 from the Mac on port 8095, then `second p5b "$H?preset=A&autoload=1&url=http://$MAC:8095/"`. Its profile, `$RT/cms18-p5b`, is on the same 256 MiB tmpfs as the player's. After 60 s: `df -m $RT` (expect about 150 MiB more used). Then the same with a second origin for the page (the Mac's other name or address, so another site) and `df -m $RT` again. Meanwhile watch the screen and `journalctl -u tinnox-supervisor -f`. Then `stop2; sudo rm -rf $RT/cms18-*`.

### P6. Sound (5 min, someone listening)

1. In a frame: `second p6 "$H?preset=A&autoload=1&url=http://$MAC:8091/sound"`, then the same with the harness's `allow` field set to `autoplay` (needs a keyboard; otherwise skip). Heard? The page's report on the Mac says the WebAudio state.
2. In the separate window: P2 step 4 with `http://$MAC:8091/sound`. The firewall of P2 step 3 blocks the Mac's private address, so run this before step 3 (or after `sudo systemctl restart nftables`). Heard? Note whether `tinnox-web` can open the sound device at all (`ls -l /dev/snd`; it is not in the `audio` group).

### P7. Real pages in the separate window (5 min)

With P2's window user and firewall in place, for each address of section 7: start the window on it, 20 s, `shot p7-<name>`, `sudo pkill -u tinnox-web`. Only load; type nothing. Note which show a bot check or a cookie banner.

### P9. Put it back

```sh
stop2; sudo pkill -u tinnox-web; sudo cp /run/cms18-policy.orig $POL; sudo reboot
```

After the reboot: `systemctl is-active tinnox-browser tinnox-supervisor`, `id tinnox-web` (no such user), `sudo nft list ruleset | grep -c web_out` (0), and a screenshot of the player.

## 10. Scripts used here

These ran from a scratch folder; they are kept here so the runs can be repeated. They change nothing in the repository or on a device.

### 10.1 Mac Chrome probes (Playwright)

`node probe.mjs <mac-lan-ip> <frames|load|hostile|real>`, with the fixture server on 8090/8091, a second fixture server as a stand-in on `127.0.0.1:7421` (`serve.mjs --port 7421 --port2 0`), Playwright from the repository's `node_modules`, and `REAL_PAGES` (JSON list of `[name, url]`) for `real`. `EXTRA_ARGS` adds Chrome flags; `NO_OVERRIDE=1` leaves the framed page's address private.

<details><summary>probe.mjs (essentials)</summary>

```js
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.cwd() + '/package.json')('playwright');
const [ip, set] = process.argv.slice(2);
const pub = `http://${ip}:8091`;
const harness = (url, preset) =>
  `http://localhost:8090/frame-host?preset=${preset}&autoload=1&url=${encodeURIComponent(url)}`;
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: [...(process.env.NO_OVERRIDE ? [] : [`--ip-address-space-overrides=${ip}:8091=public`]),
         ...(process.env.EXTRA_ARGS ? process.env.EXTRA_ARGS.split(' ') : [])],
});
async function run(c) { // c: { name, url, preset: 'A'|'B'|'none'|'top', wait, click, offline }
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage(); const events = [];
  context.on('page', (p) => events.push({ popup: p.url() }));
  page.on('dialog', (d) => { events.push({ dialog: d.type() }); d.dismiss(); });
  page.on('download', (d) => events.push({ download: d.url() }));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && events.push({ console: m.text() }));
  if (c.preset === 'top') await page.goto(c.url, { waitUntil: 'domcontentloaded' });
  else if (c.offline) { await page.goto(harness(c.url, c.preset).replace('&autoload=1', ''));
    await context.setOffline(true); await page.click('#load'); }
  else await page.goto(harness(c.url, c.preset), { waitUntil: 'domcontentloaded' });
  if (c.preset === 'none') { await page.uncheck('#use-sandbox'); await page.click('#load'); }
  await page.waitForTimeout(c.wait);
  const frame = page.frames().find((f) => f !== page.mainFrame());
  if (c.click) { await frame.click('#rerun'); await page.waitForTimeout(5000); }
  const out = { name: c.name, timing: c.preset === 'top' ? null : await page.textContent('#timing'),
    frameUrls: page.frames().slice(1).map((f) => f.url()), events };
  try { out.text = await (frame || page.mainFrame()).evaluate(() => document.body.innerText); } catch {}
  await context.close(); return out;
}
// The case lists: frames (menu, dashboard, storage, hostile?probe=<ip>:8090,127.0.0.1:8090 in A, B, none),
// load (section 4's rows; hang waits 900 s), real (section 7's addresses in A, B and top).
```
</details>

### 10.2 The container

```bash
B=<scratch folder>; IMG=<folder with tinnox-player-field.img>
docker build --quiet --tag tinnox-player-image-builder - < infra/player-image/Dockerfile
docker run --rm --privileged --add-host host.docker.internal:host-gateway \
  -v "$IMG":/img:ro -v "$PWD/tests/fixtures/web-pages":/fx:ro -v "$B":/c:ro -v "$B/out":/out \
  tinnox-player-image-builder bash /c/<script>.sh
```

Copy the image first (`cp -c` on APFS makes a clone at no cost): a worktree holding it can be removed while a run is going, which happened once during this work.

<details><summary>c0.sh, the common part</summary>

```bash
set -uo pipefail
image=/img/tinnox-player-field.img; MAC=${MAC:-host.docker.internal}
start() { sfdisk --json "$image" | python3 -c "import json,sys; print(json.load(sys.stdin)['partitiontable']['partitions'][$1]['start']*512)"; }
mkdir -p /lower /upper /r
mount -o ro,loop,offset="$(start 1)" "$image" /lower
mount -t tmpfs -o size=2g tmpfs /upper; mkdir /upper/u /upper/w
mount -t overlay overlay -o lowerdir=/lower,upperdir=/upper/u,workdir=/upper/w /r
for d in proc sys dev dev/shm; do mount --bind /$d /r/$d; done
mount -t tmpfs tmpfs /r/tmp; cp /etc/resolv.conf /etc/hosts /r/etc/
mkdir -p /r/opt/fx && cp -a /fx/. /r/opt/fx/
pol=/r/etc/chromium/policies/managed/tinnox-kiosk.json
kuid=$(awk -F: '$1=="kiosk"{print $3}' /r/etc/passwd)
mkdir -p /r/run/user/$kuid && mount -t tmpfs -o size=256m,mode=0700,uid=$kuid,gid=$kuid tmpfs /r/run/user/$kuid
chroot /r node /opt/fx/serve.mjs --port 7421 --port2 7422 > /out/c-fixture.log 2> /out/c-fixture.err & sleep 1
FLAGS=(--disable-pings --media-router=0 --disable-extensions --disable-background-networking
  --disable-component-update --disable-dev-shm-usage --kiosk --noerrdialogs --no-first-run
  --no-default-browser-check --password-store=basic --disable-session-crashed-bubble
  --hide-crash-restore-bubble --check-for-update-interval=31536000 --headless --no-sandbox
  --disable-gpu --window-size=1600,1000)
as() { local u=$1; shift; chroot --userspec="$u:$u" /r env HOME=/tmp XDG_RUNTIME_DIR=/run/user/$kuid \
  GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no GOOGLE_DEFAULT_CLIENT_SECRET=no "$@"; }
chrome() { local u=$1 name=$2 url=$3; shift 3; rm -rf /r/tmp/p-$name
  as "$u" timeout ${SECS:-10} /usr/lib/chromium/chromium "${FLAGS[@]}" --user-data-dir=/tmp/p-$name "$@" "$url" > /out/c-$name.err 2>&1; }
H=http://127.0.0.1:7421/frame-host
enc() { python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$1"; }
nostar() { python3 -c "import json,sys;p=json.load(open(sys.argv[1]));p['URLBlocklist'].remove('*');p.pop('URLAllowlist');json.dump(p,open(sys.argv[1],'w'))" $pol; }
```
</details>

The probes then were, in order: section 1 (`chrome kiosk` on the harness with each frame address, the policy as built, then with origins appended to `URLAllowlist`, reading `/out/c-fixture.log`); section 5 (`nostar`, Chromium in the background 10 s, PSS per process type from `/proc/<pid>/smaps_rollup`); section 3's loopback rows (`hostile?modals=0&probe=127.0.0.1:7421` from `http://<host.docker.internal's address>:8091`, with and without `--ip-address-space-overrides=<that address>:8091=public` and `--unsafely-treat-insecure-origin-as-secure`, counting `/local` requests in the log); section 2b (`useradd tinnox-web`, `nft -f /r/usr/share/tinnox/nftables.conf`, the `web_out` chain, `wget` and `getent` as each user); section 2a (`apt-get install grim wlrctl acl` in the container; labwc as `kiosk` with `WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_HEADLESS_OUTPUTS=1 WLR_LIBINPUT_NO_DEVICES=1`; the player stand-in and the web window with `--ozone-platform=wayland --disable-gpu --no-sandbox` and the image's flags; `grim` and `wlrctl toplevel list|focus|close` against `/r/run/user/<uid>/wayland-0`); section 5's RAM profile (the page of 10.3 framed in preset A with `--user-data-dir=$RT/chromium --disk-cache-dir=$RT/chromium-cache --disk-cache-size=33554432`, then a second origin, then `/storage` on 7421, with `df -m` between).

### 10.3 The RAM-profile fill page (scratch, not a fixture)

Served by a ten-line Node server on port 8095 that answers every GET with this page and logs every POST body.

```html
<!doctype html><meta charset="utf-8"><title>fill</title><body>fill <span id=s></span>
<script>
const post = (o) => fetch('/r', { method: 'POST', body: JSON.stringify(o), keepalive: true }).catch(() => {});
(async () => {
  const db = await new Promise((ok, no) => { const r = indexedDB.open('fill', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('b'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  let mb = 0;
  for (let i = 0; i < 400; i++) {
    const buf = new Uint8Array(8 * 1024 * 1024); for (let j = 0; j < buf.length; j += 4096) buf[j] = (i * 31 + j) & 255;
    try { await new Promise((ok, no) => { const t = db.transaction('b', 'readwrite');
        t.objectStore('b').put(new Blob([buf]), i); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
      mb += 8; document.getElementById('s').textContent = mb + ' MB';
    } catch (e) { post({ step: 'stopped', mb, error: e.name }); break; }
  }
})();
</script>
```
