# Portal v2, stage C: web pages on screens (CMS-18 design and P2-06 review)

Date: 2026-12-13. Status: **DECIDED for direction**, 2026-12-13 (DEC-49, `../decisions-2026-11.md`): Michael agreed the card and took option a for every lettered question of section 10, with C as two modes. The residuals of section 5.5 are **pending his acceptance by name**; nothing that widens the player's content policy, the kiosk's policy or the device firewall merges before that. Card CMS-18. Every claim about existing code or documents was read at `origin/main` `5db1f8e`; nothing was run, and every claim about how Chromium, labwc or nftables behave is marked "unverified pending runtime" and listed in section 5.6 for the bench session (`cms18-bench`), whose results fill section 5.7. Written by Fable 5.2; the trust section was reviewed by a separate Opus pass (section 5.8).

Sources: P2-06 (`README.md:16`); DEC-13, DEC-23, DEC-24 and DEC-36 (`../decisions-2026-11.md:28`, `:38`, `:39`, `:51`); the Yodeck walkthrough's web page rows (`../yodeck-gap-analysis-2026-11-28.md:192`, `:207`, `:208`, `:251`, `:281`, `:282`, `:310`); the supervisor's rules written for this card (`../linux-player-build-plan.md:86-90`, `apps/player-supervisor/README.md:16`); the device image (`infra/player-image/README.md` sections 14, 16.5, 16.6, 17.3 to 17.5 and 19.12); the manifest version rule (`../player-protocol-v1.md:475`); tender row TR-14 in TINNOX's bid requirements matrix, outside this repository ("Display images, video and web pages", partial); the kick-off review of 13 December 2026 (two Fable 5.2 drafts, a synthesis and a fact check against `origin/main`), whose corrections are applied here.

**What it delivers.** A member adds a web page to the library by its address: a name, a public `https://` address, a page width and, if they wish, a fallback image. Nothing is uploaded and TINNOX's servers never fetch the page. The web page goes into a playlist like an image, with a time on screen. When its turn comes, the screen loads the page live from wherever it is hosted and shows it for that time; if the page cannot be loaded, the screen shows the fallback image or goes on to the next item. The feature is off for every organisation until TINNOX staff switch it on for that organisation.

**Model in six sentences.** A web page is one row of the organisation, holding its address as tenant content; the address is treated as a secret and never reaches an audit row, a log line, a heartbeat or a play record. Publishing writes a web item into manifest version 6, only for an organisation whose switch is on. The player shows the item in one of two modes and chooses the mode itself. **Window mode**, on the Linux device for a full-screen item: the page opens in a second browser, a separate process tree under its own Unix user that the firewall keeps away from the supervisor and from private addresses. **Frame mode**, in a layout zone, on a screen with a content rectangle or a rotation, and on the Chrome-tab player: the page sits in a sandboxed frame inside the player page. In both modes the player page stays in charge: the page shows only while the player says so, and an emergency message removes it (in window mode, within the lease of section 3.2).

**Not in this build** (named, with the seam each one keeps):
- Excluded as policy (decision J): scripts TINNOX runs in a page, stored log-ins and kept sessions, ignoring certificate errors, a custom user agent. Each puts a third party's credentials on a device the model treats as untrusted (B6, B14) or weakens the isolation of section 3.
- Not in this card, and open to a later one under P2-06: pasted embed code, uploaded custom HTML, touch and keyboard interaction, sound, a proxy per page, intranet pages (decision D), a live preview inside the portal (decision I), window mode inside a layout zone, and web pages on any route but the TINNOX player's (DEC-23).
- Browser updates on the device without a visit: its own card (decision E), which gates switching web pages on at sites nobody visits.

---

## 1. What exists today

- **No outside content reaches a screen.** The player builds an image, a video or a built-in app from DOM elements (`apps/player-web/src/ui/presenter.ts:108-170`); nothing in it or in `packages/app-render` makes a frame. The player's Content-Security-Policy is a meta tag with `default-src 'self'` and no `frame-src` (`apps/player-web/index.html:10-13`), so a frame to another site is refused today. Lint bans `srcdoc`, HTML strings and web storage in browser code (`eslint.config.js:70-107`); a frame with a `src` is not banned (`scripts/lib/banned-patterns-lint.test.ts:155-167`).
- **The manifest** has versions 1 to 5 (`packages/contracts/src/manifest.ts:26-30`). Players parse with strict objects, so a new item kind needs a new version (`docs/player-protocol-v1.md:475`). A player that receives a version it does not know reports `manifest_unsupported_version` and keeps its last content (`:470-474`). The server writes the lowest version that fits (`packages/domain/src/manifest.ts:51-53`).
- **Routes and capabilities.** Only the route `browser` exists (`db/migrations/0001_schema.sql:90`); the Linux device pairs on it and is told apart only by its version string (`docs/player-protocol-v1.md:477`). A player declares nothing else about itself (`:468`). The capability profile has no field for web pages (`packages/contracts/src/capability.ts:10-30`).
- **The Linux device.** Chromium runs as the user `kiosk` in a labwc session (`infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/lib/systemd/system/tinnox-browser.service:29`, `tinnox-compositor.service:45`), started by `kiosk-browser` with `--kiosk` on `http://127.0.0.1:7421/` (`.../usr/libexec/tinnox/kiosk-browser:229-249`). The managed policy blocks every address but that one and `data:` (`.../tinnox-supervisor.d/hooks/customize10-supervisor:106-118`); the build fails on any other list. The profile is in RAM, emptied at each start and capped at 256 MiB (`kiosk-browser:141-172`).
- **The supervisor** serves the player and holds the device token. It listens on `127.0.0.1:7421` and refuses a wrong `Host`, a foreign `Origin` or `Sec-Fetch-Site`, any `/local/` request without the header `X-Tinnox-Local: 1`, and every `OPTIONS` request; it sends no CORS header (`apps/player-supervisor/README.md:8-14`). Those refusals were written against "a hostile web page in the kiosk browser" for this card. It authenticates no caller: any local process that sends the right headers reads the state with the token (`:16-18`; residual RES-105).
- **The device firewall** limits what two users may send: the supervisor's (uid 942) to loopback, and the fetcher's (uid 943) to DNS and HTTPS (`infra/player-image/recipe/layer/tinnox-hardening.d/customize.overlay/usr/share/tinnox/nftables.conf:46-74`). The kiosk user is not limited: Chromium can reach any address, on the internet and on the site's network. The firewall fails open (`infra/player-image/README.md` 16.12).
- **The watchdog.** The page reports alive every 10 s; after 60 s of silence the supervisor has the browser restarted, through a file that a root path unit watches (`apps/player-supervisor/README.md:116-132`; `infra/player-image/README.md` 17.4). The supervisor runs no privileged command.
- **Image features.** The image lists what it has in `/opt/tinnox/image-features`; a release that names a feature the image lacks is refused whole (`apps/player-supervisor/README.md:202`, DEC-47). The page is told only why a release was skipped, never the list.
- **The emergency message** is a layer of the player page above every zone (`apps/player-web/src/ui/emergency-layer.ts:5-15`); playback carries on underneath (`docs/player-protocol-v1.md:455`).
- **Switches.** One per environment exists, `MEDIA_DOCUMENTS_ENABLED` (`apps/api/src/config.ts:166`). No per-organisation setting exists: `organization` holds an id, a name and a time (`db/migrations/0001_schema.sql:48-52`).
- **The server fetches nothing.** The API's only outbound clients are the identity provider's and SMTP; control B7 says "no URL import" (`docs/security/control-matrix.md:31`). The API host can reach any HTTPS address (`infra/aws/environment.yml:244-251`).
- **Portal.** Web pages is a sidebar entry and an Add-media tab marked Planned (`docs/portal-v2/stage-a.md:14`, `:93`). The portal's policy allows no frame (`apps/portal/index.html:13`).

## 2. A web page

### 2.1 The row

A web page is an app row of a seventh type, `web` (`APP_TYPES`, `packages/contracts/src/app.ts:7`), so that folders, tags, the playlist item of kind `app`, "where is this used", the `app.*` audit actions and the play record's `app_id` (`db/migrations/0021_play_records.sql:203`) all work as they do for a built-in app. It is listed under Media, Web pages, and left out of the Apps page. Its settings:

| Field | Rule |
|---|---|
| Name | As any app's |
| Address | Section 2.2 |
| Page width | 320 to 3840 CSS pixels, default 1920: the page is laid out as if the browser were that wide, then scaled to fit its box |
| Fallback image | Optional: an image of the organisation's library, a real column with the composite foreign key to `media (id, org_id)`, so "where is this used" and the delete rule see it |

A playlist item that names a web page has a time on screen within the image item's limits, up to 24 hours. **Choice for review in step 1:** a seventh app type or a table of its own. The app row is the least code; its cost is that every path that lists apps must leave `web` out or handle it, as CMS-17's page rows did for media.

### 2.2 Which addresses (decision D)

One validator in `packages/contracts`, used by the API, the portal, the supervisor and (as a pattern) the device's launcher:

- `https:` only, with a host name; at most 2,048 characters.
- Refused: an IP address in any form (dotted, decimal, hexadecimal, IPv6), `localhost` and names under `.localhost`, `.local`, `.internal`, `.home.arpa`; a user name or password in the address; a port other than 443; TINNOX's own registrable domains (the portal, the API and the player share one: `infra/player-image/README.md:771`, `:842`); control and text-direction characters.
- No allow-list per organisation. Once a page is loaded it can go to any `https` site by itself, so a list would check only the first address.
- A name can still resolve to a private address. The server never resolves or fetches (held by a check, section 4.3), so only the device can refuse that, by address: the firewall rules of section 3.4.

### 2.3 The address is a secret

A dashboard's public link is often its only protection. The address is tenant content under row-level security. It is returned to members who can read content (`org.read`, every role). It never appears in an audit detail (`AGENTS.md` section 3; the closed detail types carry `{type}` and field names only, `packages/contracts/src/audit.ts:456-470`), a log line, a heartbeat error (`packages/contracts/src/player.ts:101`), a play record or the supervisor's request log, which names routes and never addresses (`apps/player-supervisor/README.md:110`). `scripts/lib/audit-row-scan.ts` scans the integration tests' rows for `://`; it does not run in production, where only the closed types hold the rule.

## 3. The two modes

The manifest item is the same for both. The player page chooses:

| Where the item plays | Mode |
|---|---|
| The Linux device, an image with the feature `web-window-1`, the item full screen (no layout), the screen without a content rectangle and with rotation 0 | Window |
| A layout zone; a screen with a content rectangle (LED walls, CMS-87) or a rotation; the Chrome-tab player | Frame |
| The Linux device on an image without `web-frame-1` and without `web-window-1` | Neither: the fallback image, or the next item (3.6) |

The portal says, where a web page is put into a layout or assigned to such a screen, that sites which refuse to be shown inside another page do not work there.

### 3.1 Frame mode

- **The frame.** `<iframe src>` made by the presenter, never `srcdoc`, with `sandbox="allow-scripts allow-same-origin"` and nothing else: no top navigation, pop-ups, modals, forms, downloads, pointer lock or presentation. `allow` names every feature whose default reaches a frame of another site and sets it to none, and otherwise delegates nothing (camera, microphone, geolocation, full screen, autoplay, local network). `referrerpolicy="no-referrer"`. The frame is meant to take no input: `pointer-events: none`, `tabindex="-1"` and `inert` (whether `inert` reaches the frame's own document is unverified pending runtime).
- **Why the page keeps its own origin.** Without `allow-same-origin` the page's origin is blank: its module scripts, web fonts, storage and calls to its own server are refused, which breaks most modern pages (shown with the demo pages on 13 December 2026 in Chrome on a Mac: the `dashboard` page lost all three; `tests/fixtures/web-pages/README.md`). With it, a page from another site still cannot read the player: the browser's same-origin rule keeps them apart.
- **The one sharp edge:** `allow-scripts` with `allow-same-origin` is worthless if a frame ever holds a document of the player's own origin. A page can navigate itself and can hold frames of its own, so a rule about the first address is not enough. What holds:
  - **Every response of the player's origin refuses to be framed**, whoever asks and at any depth: `frame-ancestors 'none'` and `X-Frame-Options: DENY`. On the device these are the supervisor's headers, held equal to the player build's by `apps/player-web/src/security-headers.test.ts:8-11`. For the Chrome-tab player they are the production proxy's (`infra/deploy/Caddyfile:21-28`); the build's own set (`apps/player-web/build/shell-plugin.mjs:155-163`) is for the development and preview servers. This is the control that still holds after a page has navigated.
  - **The address rules** (2.2) judge the address a member enters: no IP address, no `localhost`, `https` only, none of TINNOX's domains. They do not bind where the page goes next.
  - **On the device only, the compiled policy `frame-src https:`** cannot name `http://127.0.0.1:7421`. It judges the frames the player page itself makes, not frames inside the shown page. On the Chrome-tab player it does not help, because that player is served over `https`.
  - So: three controls on the device and two on the Chrome-tab player for the first address, and one, the refusal to be framed, for everything after. The supervisor's check of `Sec-Fetch-Dest` covers its media path only (`apps/player-supervisor/src/guard.ts:128-135`) and is not counted here. A test in step 4 frames the player's origin from the hostile fixture, directly and nested, and fails if a document loads.
- **The player's policy** gains `frame-src https:` in both builds. `connect-src` stays `'self'` and the API origin. A meta policy cannot vary per organisation, so the gate is at publish (4.3).
- **Scaling.** The frame is laid out at the page width and its natural height for the box's shape, then scaled to the box with a CSS transform; it follows the zone box, the content rectangle and the rotation like any layer (`apps/player-web/src/core/layout-boxes.ts:95-107`).
- **Loading and preloading.** The frame is mounted hidden while the item before it is still showing: at most 10 s before its turn, or from the start of that item when it is shorter. It is revealed at its turn if its `load` event has fired. If not, the old layer stays, as for any item, until the event or the presenter's 15 s limit (`presenter.ts:18`); then the fallback image shows for the item's time, or the item is skipped with `playback_error`. The frame is removed when its turn ends, so every turn is a fresh load, and the duration is also the refresh interval. A one-item playlist loads the next instance hidden beside the showing one and swaps.
- **What the player cannot know.** It cannot see inside a frame of another site. Whether `load` fires for a site that refuses framing, a DNS failure or an error page is unverified pending runtime (5.6); where it does, the screen shows the browser's blank or error frame for the item's time. The report therefore says "shown", never "loaded".
- **State a page leaves.** In frame mode a page's cookies, storage and service workers stay in the kiosk browser's profile until the browser next starts (nightly at 03:30 at the latest). The supervisor orders a browser restart when the registration changes, so nothing of one organisation's pages meets the next organisation's. DEC-36's "the profile holds nothing that must last" stays true; "nothing that matters" now has this exception between restarts.
- **Resources.** The frame shares the kiosk browser. Whether it gets a process of its own, and whether a heavy page delays the player's alive report, is unverified pending runtime. If it starves the player, the watchdog restarts the browser, and the page comes back at its next turn: a layout with a hostile page could loop that way (RES-129). GPU memory has no bound in either mode (W6).
- **The Chrome-tab player** must run in a Chrome profile of its own with nothing signed in: a shown page can frame other sites, and in an operator's everyday profile those would open with the operator's own sessions, on the screen. The pairing page says so; nothing can enforce it (RES-131).

### 3.2 Window mode

A second Chromium, for one web item at a time, as a system unit beside the kiosk's. Everything about how Chromium, labwc and systemd behave here is unverified pending runtime (5.6, items 2, 3, 9 and 11 to 14).

- **User.** `tinnox-web`, uid and gid 944, fixed like 942 and 943: a system account, no password, shell `nologin`, home `/nonexistent`, in no group but its own. It owns nothing on `/data` and can read none of the supervisor's or the kiosk's files.
- **Unit.** `tinnox-web.service`, never enabled, started and stopped only by root's units (below).
  - Bound to the units it depends on: `BindsTo=` and `After=` the supervisor and the compositor, so it cannot outlive either.
  - Ended quickly and for certain: `TimeoutStopSec=2`, then `SIGKILL` to the whole control group.
  - Its profile, cache and settings on a file system of its own that exists only while the unit runs (`TemporaryFileSystem=` with a size), with `PrivateTmp=yes`, `PrivateIPC=yes` and `RemoveIPC=yes`, so nothing a page wrote survives its turn, in `/dev/shm` either.
  - Kept off loopback and off the supervisor's port by the unit itself, not only by the firewall, which fails open: `IPAddressDeny=localhost link-local multicast`, `SocketBindDeny=any` and `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6`. The build guard requires each line.
  - Bounded: `MemoryMax=`, `CPUQuota=` and `TasksMax=` (figures from the bench), `OOMScoreAdjust=` above the kiosk browser's so the kernel ends it first.
  - Sandboxed as the kiosk's units are (`NoNewPrivileges`, `RestrictSUIDSGID`, the kernel protections), with `ProtectSystem=strict`, `InaccessiblePaths=/data` and `ProtectProc=invisible`. Not `ProtectHome=`: it hides `/run/user`, as section 16.6 of the image README says.
- **No GPU device in the first version.** The web browser's user has no seat, so it is given no access to `/dev/dri`, and Chromium draws in software. That keeps the kernel's GPU driver away from a hostile page. The bench measures whether a page is drawn well enough at 1080p and at 4K. If it is not, giving that user the render node is a decision that comes back to Michael, because it widens RES-128 to the GPU driver.
- **Its own policy.** The unit binds a second policy file over `/etc/chromium/policies/managed/` in its own mount namespace (`BindReadOnlyPaths=`): everything the kiosk's policy refuses, `URLBlocklist` `*` with `URLAllowlist` `https://*`, and camera, microphone, screen capture, USB, HID, serial and Bluetooth refused by name so that no prompt can be drawn. The same refusals are added to the kiosk's own policy. **The kiosk browser's address list does not change for window mode.**
- **The display.** The web browser must not be an ordinary client of the kiosk's compositor: an ordinary client of labwc may be able to lock the session, turn the output off or close another window, and those outlast the client (RES-133).
  - First choice: a helper of the kiosk session makes a restricted socket for it through the compositor's security-context protocol, on which the compositor refuses the privileged protocols; only that socket is bound into the unit.
  - If labwc 0.20.2 cannot do that, the plain socket would be bound alone into the unit, with an access-control entry on the socket file and none on the kiosk's runtime directory. That is not built without Michael accepting RES-133 as it then reads, after the bench has tried each privileged protocol as that user and shown whether the screen and the emergency message recover when the unit stops.
  - labwc gets a window rule for the identifier `tinnox-web`: no decoration, and minimised when it appears, so the page loads unseen. A fixed helper, run as the kiosk user by root's unit, un-minimises and raises it ("show"), and raises the player's window ("hide"), so hiding does not need the web browser's cooperation.
- **The launcher**, `/usr/libexec/tinnox/web-window`, a script in the manner of `kiosk-browser`, with these differences. It reads one request file, line by line and never run. It checks the address again, as text in its canonical form (the supervisor writes the parsed address's `href`, so the pattern never judges an unusual spelling), and the width as digits only before any arithmetic. It logs no address. It asks the address once with a `GET` (`wget`, quiet, output discarded, a total limit of 10 s, a few redirects, as that user under the same firewall) and exits with a failure code on a DNS, TLS or HTTP error. Then it starts Chromium with `--kiosk`, `--mute-audio`, `--class=tinnox-web`, a scale factor of the output's width over the page width and the kiosk's privacy flags, and the address after `--`.
  - What the one request is worth: it catches an unreachable or failing site before the window opens. It is not the browser: it uses another certificate store, a site can answer it differently, and a page that fails later still shows Chromium's own error page until its turn ends.
  - The address is on a command line while the window runs. `ProtectProc=invisible` on the kiosk's, the compositor's and this unit keeps one unit's user from reading another's; root and the unit itself can read it.
- **Who asks.** The player page, through new supervisor routes behind every existing refusal: `GET /local/web/status`, `POST /local/web/prepare` (the address and width of the next item), `POST /local/web/show`, `POST /local/web/hide`. A page in a frame cannot call them: the guard refuses a foreign `Origin` and a request without the local header (`apps/player-supervisor/README.md:8-14`).
- **From the supervisor to root, and back.** The supervisor checks the address with the shared validator and writes the request into a runtime directory of its own (0700). One root service, started by one path unit, handles requests one at a time in order: it copies the request to a root-owned file that uid 944 may read, and starts, shows or stops the unit with fixed commands. The state the page is told (`none`, `preparing`, `ready`, `showing`, `failed`) comes from the unit's state as root's service writes it, one word in a root-owned file; nothing the web browser's user can write is ever read by the supervisor. Every one of these units has `StartLimitIntervalSec=0`, so repeated short items cannot make systemd give up on them. The supervisor still runs no privileged command.
- **A lease, held twice.** `prepare` grants 25 s; `show` holds for 5 s and the page renews it every 2 s while the item's turn lasts (a route that writes no journal line per call).
  - The supervisor hides and stops the window when the lease lapses, on `hide`, when the alive reports stop, when it orders a browser restart, and when it starts.
  - Root does the same without the supervisor: a 1 s timer stops the unit when the lease file is older than 5 s or missing, and the unit is bound to the supervisor's and the compositor's.
  - So a player page or a supervisor that crashed, hung or is restarting cannot leave a web page on the screen for longer than the lease and one tick, provided the root timer and systemd work.
- **The player's page while it is covered.** Chromium may slow a covered page's timers, which would delay the lease renewal, the alive report and the heartbeat. `web-window-1` therefore includes the kiosk flags or policy that keep them running, the same need as CMS-81's (`infra/player-image/README.md:1216`).
- **The player's own window** stays underneath throughout, showing the fallback image or black. When the window is hidden or dies, that is what the screen shows.
- **Turn by turn.** Prepare at most 10 s before the turn; show at the turn when `ready`; if `failed`, or not `ready` 15 s into the turn, the fallback image or the next item; hide and stop when the turn ends. Every turn is a new process with an empty profile.

### 3.3 The emergency message and the watchdog

- **Emergency.** When a message arrives, the player page stops every web item first: in frame mode the frame is under the message layer already, and it is removed so that nothing of it runs on; in window mode the page sends `hide` and stops renewing. While a message is active, no web item is prepared or shown.
  - DEC-40 says a message "covers" what a screen shows. In frame mode that holds as it does today. **In window mode it holds once the hide has happened:** the message is in the player's window, under the web window until then. The usual path is one loopback request and root's service (time unverified pending runtime); if the supervisor is down, root's timer ends the window within the lease and a tick. If the web browser has been taken over on an unrestricted compositor socket, the message may not be visible at all until the compositor restarts (RES-133).
- **Watchdog.** The alive report is the player page's alone, as today. The web window needs none: the lease ends it, its unit's limits bound it, and each turn replaces it. A frame has no such bound (3.1).

### 3.4 The device firewall

Two new chains in the image's `nftables.conf`, by the user that sends (the kiosk's by name, since its number is not fixed; the build guard checks both):

| User | May send | Dropped and counted |
|---|---|---|
| `tinnox-web` (944), window mode | DNS (port 53) to the resolvers the network gave; TCP and UDP 443 to addresses that are neither special nor on the device's own networks | Everything on loopback; the device's connected IPv4 and IPv6 prefixes; every special-purpose range (private, link-local, carrier-grade NAT, multicast, unique-local, benchmarking, reserved, `0.0.0.0/8`, broadcast, IPv4-mapped IPv6) and the NAT64 prefixes; every other port |
| `kiosk`, the player and frame mode | Loopback to port 7421; DNS to the same resolvers; anything to addresses that are neither special nor on the device's own networks | The same ranges; other loopback ports |

- **"Private" is not enough to describe a site's network.** On a network with IPv6, printers, routers and LED controllers usually have global addresses, and some large sites number their internal networks from public IPv4 space. So the device's own connected prefixes are dropped too, kept in a set that follows the network configuration (how: step 5, with the bench). An internal network that is routed, not connected, and numbered from public space is still reachable (RES-132).
- The resolvers are those DHCP or the installer gave, kept in a set the same way, so port 53 is not a way to every host on the network.
- The kiosk rule is new for every device, with or without web pages: today the kiosk user may send anything. Its cost: a site whose only way out is a proxy on a private address cannot be served until the proxy work (CMS-76) adds that address to the allowed set.
- The API origin and the file host are public addresses. Port 443 only for the web window means a page's `http:` resources and other ports do not load.
- The firewall fails open (`infra/player-image/README.md` 16.12). The web window's own unit filters (3.2) do not; the kiosk's units have none for the network (RES-132).

### 3.5 What an image needs, and what a release may say

| Feature name | The image has | Needed for |
|---|---|---|
| `web-window-1` | The user, the unit and its filters, its policy, the launcher, root's request service, lease timer and path unit, the window rule, the helpers, the restricted compositor socket, the 944 chain, and the kiosk flags that keep a covered page's timers | Window mode |
| `web-frame-1` | The kiosk chain of 3.4; `--mute-audio` on the kiosk browser; the device and capture refusals in the kiosk's policy; the kiosk user's own service manager masked and its home mounted `noexec`, so that code running as that user cannot make itself permanent (today it can: `infra/player-image/README.md:657`; whether the kiosk still starts is for the bench); and, only if the bench shows that `URLBlocklist` `*` judges frames, `https://*` on the kiosk's allowlist | Frame mode on the device |

- A player release that can show web items **must not list either name in `imageFeatures`**: a device on an older image would refuse the whole release (DEC-47). The supervisor instead answers the page per item: it reads the image's list as it does today and says in `GET /local/web/status` which of the two the image has. This is a new supervisor interface; the page has none today that names a feature.
- If the bench shows that the kiosk's `URLBlocklist` does not judge frames, `web-frame-1` needs no change to the allowlist, and the image README must say that the list never protected frames.
- If it does judge frames, allowing `https://*` ends the image README's guarantee (17.5) that the kiosk browser opens nothing but the player's address, for the top page too. That is part of RES-129 as written; if Michael does not accept it, frame mode stays off on the device and only window mode and the Chrome-tab player show web pages.

### 3.6 An older image, and an older player

- **A new player release on an older image:** no `web-window-1`, so no window mode. Without `web-frame-1` the page does not try a frame either: it shows the fallback image for the item's time, or goes on to the next item. Never a blank screen, never Chromium's blocked-address page.
- **An older player release** that receives manifest version 6 reports `manifest_unsupported_version` and keeps its last content (`docs/player-protocol-v1.md:470-474`). The portal already says so on the screen's Overview tab. Every screen that is to show a web page must be on the new player first.
- **Publish cannot tell them apart.** The device and the Chrome tab share the route `browser`, and a player declares only its version. So the server cannot refuse a push to a device whose image lacks the feature; the fallback is the answer. The capability profile gains `webPages`, true for the `browser` route, so that a later route without a web item (Huidu, DEC-23) is refused at publish by construction.

## 4. Contracts, manifest, API and portal

### 4.1 Manifest version 6

Web items take **version 6**. The protocol document and the LED design note said that 6 "stays free for dated events and layouts in schedules" (`docs/player-protocol-v1.md:475`, `docs/led-wall-design-note.md:126`); neither has a card, and the rule is that a version is cut when a released player would reject the document, so the first addition to ship takes the next number. Both sentences are amended with this note; dated events and layouts in schedules take the version after.

Version 6 is version 3's, 4's or 5's shape (flat items, a schedule, or zones) with one more item kind:

```
{ "kind": "web", "appId": "<uuid>", "url": "https://…", "pageWidthPx": 1920,
  "durationMs": 60000, "fallbackAssetId": "<asset id>" | absent, …the availability window }
```

- The fallback image is an ordinary image asset of the manifest, downloaded and verified with the others.
- The server writes version 6 exactly when an item of the publication is a web item; every other screen keeps getting versions 1 to 5.
- `isMediaItem` is `item.kind !== 'app'` today (`packages/contracts/src/manifest.ts:379-381`), with 21 call sites; it becomes a positive test in step 1.
- No new heartbeat code: a web item that cannot show fails as `playback_error`, with a message that names the item's index and never the address. A play record is written when the page was shown; a turn that showed the fallback writes none (the record's closed `obscured` values have no word for it, `packages/contracts/src/playback.ts:44`).

### 4.2 Switches

- **Per environment:** `WEB_PAGES_ENABLED` in the API's settings, `true` or `false` (the default), any other value stops the API at start, as `MEDIA_DOCUMENTS_ENABLED` does. On in development, in the end-to-end stack and in test; off in production until the first switch-on.
- **Per organisation:** `organization.web_pages_enabled`, false by default. TINNOX staff set it with a new offline tool, `scripts/org-feature.ts`, which connects through `connectMigrator` from a controlled host and writes the flag and its audit row in one transaction (`changeOrgAsMigrator`): a new action `org.feature_set` with `{ feature: 'web_pages', enabled }`. No portal route sets it and no permission key is added (decision G). No deploy is needed.
- **What the switch gates:** creating a web page, putting one into a playlist, and publishing a web item (`web_pages_not_enabled`, a new publish code). With the switch off, web pages already stored stay listed, and screens that already hold a publication with a web item keep showing it until their next push, because a publication is immutable. The switch-off checklist therefore ends with a push to those screens.
- **The session** tells the portal whether the feature is on, so that the Web pages page says "Web pages are not switched on for this organisation. Ask TINNOX to turn them on." and shows no broken control.

### 4.3 API

- Create, edit and delete under `content.write` and `content.delete`, as for an app; cross-organisation and roles-matrix cases as for every route.
- Publish checks: the two switches; the route's `webPages`; at most one zone of a layout may hold web items (`web_in_more_than_one_zone`), so that one web page is visible at a time, until bench memory figures say more is safe.
- **The server never fetches or resolves the address.** A check in CI refuses an outbound request API in `apps/api/src` and `apps/media-worker/src` outside the files that hold the two existing clients, so control B7's "no URL import" stays true and is held by a check instead of by review.
- Audit: `app.create`, `app.update`, `app.delete` with `{ type: 'web' }` and field names; never the address or its host.

### 4.4 Portal

Media, Web pages replaces the Planned page (`apps/portal/src/features/planned/PlannedPage.tsx:25-30`): a list, an add and edit form (name, address, page width, fallback image, folder, tags), "Open in a new tab" (`noopener`, `noreferrer`) and no preview frame. The form states the limits in plain words: public pages only; pages behind a log-in show their log-in screen; a page in a layout zone, on a rotated screen or on a screen with a content area must allow being shown inside another page; cookie banners stay on the sign; try it on a test screen. The report names the item "Web page" and says "shown".

## 5. Trust: the P2-06 data-flow and threat review

P2-06 asks for a written data-flow and threat review before outside content reaches a display. This section is that review for web pages. It covers nothing else P2-06 names: apps that use outside data (CMS-3), embed code and custom HTML each need their own.

### 5.1 What changes

Today every byte a screen shows was uploaded by a member and checked by TINNOX's servers, and the device's browser opens one address. With web pages, **a screen runs code that neither TINNOX nor the customer wrote**, from a site that can change it at any time, be taken over, or serve a different page to a sign than to the member who added it. The threat model has no such actor (`docs/security/threat-model.md:30-43`), and three of its statements stop being true as written: T5's "no uploaded HTML, SVG or scripts; playlists are data, not markup" (`:85`), B7's "no URL import" and B9's "no arbitrary HTML" (`docs/security/control-matrix.md:31`, `:33`). Section 7 of the model asks for its revision when "a new route, role or external service is added" (`:112-114`), and a third-party site is one.

The new actor: **a third-party web site**, and whoever controls it or its sub-resources. It is assumed hostile. It is given, by design: script execution in a browser on the device, the device's public address, and a rectangle of the screen for a time. It must not get: the device token, the supervisor's interface, the player's state or media, another organisation's anything, the site's local network, the screen outside its turn, or any input.

### 5.2 Data flows

1. **Member to API:** the address and settings, over the portal's session. Stored as tenant content. Not fetched, resolved or logged.
2. **API to player:** the address inside manifest version 6, over the device credential, to that organisation's own screens.
3. **Player page to supervisor** (window mode): the address and width over the loopback interface, same-origin, behind the guard. Supervisor to launcher: one file in a runtime directory.
4. **Screen to the third-party site**, directly: DNS lookups for its names; HTTPS requests to it and to whatever it loads. The site learns the screen's public address, its browser version and screen size, and when and how often the page is shown. No referrer is sent. In frame mode the site may keep cookies, storage and service workers in the kiosk profile until the next browser start (nightly at 03:30 at the latest, and whenever the registration changes); in window mode until the turn ends. On the Chrome-tab player they last as long as that Chrome profile.
5. **Nothing flows back to TINNOX** from the page. The player reports that the item was shown.

No data or media that TINNOX holds goes to the third party, and TINNOX's servers never contact it. The third party may be anywhere in the world; decision H states how this reads against DEC-13.

### 5.3 Threats and controls

| # | Threat | Control, frame mode | Control, window mode | Residual |
|---|---|---|---|---|
| W1 | The page reads the device token or the player's state or media | The browser's same-origin rule; the supervisor's guard (Host, `Origin`, `Sec-Fetch-Site`, the local header, no CORS); no document of the player's origin can load in any frame (3.1) | A different user and browser with no shared profile; the unit's own filters and the firewall drop everything it sends on loopback; it may not bind the supervisor's port | Frame mode after a browser exploit: RES-129 |
| W2 | The page exploits the browser and runs code outside its sandbox | Chromium's own sandbox; the kiosk units' limits; with `web-frame-1` the kiosk user can no longer make code permanent. Code then runs as `kiosk`, which can read the token over loopback (RES-105) | Chromium's sandbox; then uid 944, which owns nothing, reads nothing of the supervisor's or the kiosk's, cannot send to loopback or the site's network, has no GPU device, and is gone with its turn | The browser and the kernel are as old as the image: RES-128. Frame mode: RES-129. Window mode: the compositor, RES-133 |
| W3 | The page takes over the screen: navigates the top page, opens windows or dialogs, goes full screen | The sandbox tokens withheld (no top navigation, pop-ups, modals); no delegated full screen; the watchdog if the player page is lost | It is a window of its own under the lease; its policy allows no download, print, file dialog, extension or device prompt; its pop-ups die with the unit (whether they carry the same identifier is unverified) | A page draws anything inside its rectangle for its turn: that is the feature |
| W4 | The page stays on screen past its turn, or over an emergency message | The player removes the frame; the message layer is above it | The lease, held by the supervisor and again by root's timer; the unit bound to the supervisor and the compositor; a 2 s stop, then a kill; hide raises the player's window first | Window mode, until the hide happens; a taken-over browser on an unrestricted compositor socket: RES-133 |
| W5 | The page reaches the site's local network (routers, printers, the LED controller) or the device's own ports | The kiosk chain of 3.4; nothing delegated; Chromium's own local-network rule (unverified) | The 944 chain of 3.4 and the unit's own filters | Routed internal networks numbered from public space; the firewall fails open; no firewall on the Chrome-tab player; until the new image, nothing: RES-132 |
| W6 | The page exhausts memory or CPU, so that the player stops | The browser's process limits (unverified); the watchdog restarts the browser | The unit's `MemoryMax`, `CPUQuota`, `TasksMax` and OOM order; no GPU device; each turn a new process | Frame mode can loop a watchdog restart, and GPU memory has no bound there: RES-129 |
| W7 | The page shows something the customer did not intend: taken over, changed, an error, a log-in wall, a cookie banner | None possible in the frame: the player cannot see inside | The launcher's one request catches a site that is unreachable or failing before the window opens, and nothing after | The report says "shown", not "loaded": RES-130 |
| W8 | The page plays sound | Nothing delegated; `--mute-audio` on the kiosk browser (with `web-frame-1`); the browser's autoplay rule on the Chrome-tab player (unverified) | `--mute-audio` | Chrome-tab player only |
| W9 | The page takes input | `pointer-events: none`, `inert`, no focus (unverified for the frame's own document); the device has no keys by default (`kiosk_keys: n`) | The same device rule | A plugged-in mouse or touch screen on a build that allows it |
| W10 | The address leaks: it is a secret link | Never in audit, logs, heartbeats, play records or the supervisor's request log (2.3); no referrer | The same, and the launcher logs no address; the request file is root's, readable by uid 944 only, in RAM; `ProtectProc=invisible` keeps the command line from other units' users | Every member of the organisation can read it; the audit log cannot say what it pointed to: RES-134. On the device, root and the web unit see it on a command line |
| W11 | A member points a screen at a harmful site, or a phished Editor does | The per-organisation switch is the customer's consent to outside content; `content.write` as for any content; the audit row names who | The same | RES-135 |
| W12 | The server is made to fetch an address (request forgery) | The server never fetches or resolves; held by a check (4.3) | The same. The launcher's one request is made on the device, as uid 944, under that user's firewall chain | None for the server |
| W13 | The site learns about the screen, or tracks it | No referrer; nothing delegated; the profile emptied at each browser start | The profile gone with each turn | The flows of 5.2 item 4: RES-131 |
| W14 | A document of the player's own origin loads in a frame and reads everything | Every response of the player's origin refuses to be framed, at any depth and after any navigation; the address rules and, on the device, `frame-src https:` for the first address (3.1); a test for each | Not a frame | None while the refusal holds; the test fails when it is removed |
| W15 | One organisation's page affects another organisation | A device belongs to one organisation; the address is tenant content under row-level security; the switch is per organisation; the supervisor restarts the browser when the registration changes, so no page's stored state meets the next organisation's | The same; nothing is kept between turns | The Chrome-tab player's profile keeps page state for as long as it exists: RES-131 |

### 5.4 RES-105, judged again

RES-105 (the supervisor authenticates no caller on loopback) was recorded on 3 December 2026 for a device that "runs no other user's programs", and is still pending acceptance. CMS-18 changes what it means:

- **Window mode does not reach it while the unit's own filters or the firewall hold.** The web browser's unit may not send to loopback or bind the supervisor's port (cgroup filters, which do not depend on the firewall), and the firewall drops the same a second time.
- **Frame mode leans on it.** A page that breaks out of Chromium's sandbox in the kiosk browser runs as `kiosk` and can read the token. Today that code could also make itself permanent in the kiosk's home (`infra/player-image/README.md:657`), so that re-pairing would hand it the next token; `web-frame-1` closes that, and until an image has it the only sure recovery is to flash the card again and then pair again. That is RES-129.
- **Recommendation:** accept RES-105 for supervised pilot devices together with RES-129, and plan its fix (a secret that only the supervisor and the player page share, or the token kept out of the page) before web pages are switched on for a site nobody visits. It joins the gate of decision E (card CMS-95).

### 5.5 Residuals for Michael's acceptance

Each is in `docs/security/controls.json`, owner Michael, "Pending the owner's acceptance", review by 12 March 2027. Numbers are assigned at merge.

| Id | Residual | Bound |
|---|---|---|
| RES-128 | The device's Chromium and kernel are as old as its image, and the browser shows third-party pages: a known fault in either can be used against the device until a new image is flashed | Supervised pilot devices only; staff check the image's age before a switch-on; no switch-on for unvisited sites until the browser updates without a visit (decision E, CMS-95) |
| RES-129 | Frame mode on the Linux device shares the kiosk browser. A page that escapes Chromium's sandbox runs as the kiosk user and can read the device token (RES-105); on an image without `web-frame-1` it can also make itself permanent, so that only flashing the card again recovers the device. A heavy page can make the watchdog restart the browser at every turn, and GPU memory has no bound. If the kiosk's address list turns out to judge frames, it must allow `https`, which ends the guarantee that the kiosk browser opens nothing but the player | One display's credential; full-screen items use window mode; frame mode on the device only with `web-frame-1`; the recovery is flash, then pair |
| RES-130 | The player cannot see inside a page: a log-in wall, the page's own error, a refusal to be framed or a cookie banner is shown as the page, and the report says "shown" | The launcher's one request in window mode, before the window opens only; the form's wording; a test screen before a push |
| RES-131 | A screen showing a web page sends its public address, browser version and timing to that page's host and to whatever the page loads, possibly overseas, and the page's own trackers run on the sign. On the Chrome-tab player a page's stored state lasts as long as the Chrome profile, and in a profile where someone is signed in to other sites a page could show those sites with that person's sessions | Nothing TINNOX stores is sent; no referrer; the device's profiles are emptied; the Chrome-tab player is to run in a profile of its own; the reading of DEC-13 goes to TINNOX in writing (decision H) before the first customer switch-on |
| RES-132 | Reach into the site's network. With the new image the device drops what both browsers send to special-purpose ranges and to its own connected networks, but an internal network that is routed and numbered from public space is still reachable, the firewall fails open (the kiosk browser has no other filter), and the Chrome-tab player has no firewall. Until that image is on a device, its kiosk user can send anything | No switch-on for a real site before that image; the Chrome-tab player is for demonstrations and supervised pilots (DEC-36) |
| RES-133 | Window mode. A web page is above the emergency message until the hide happens (the lease and a tick at most, if root's timer works). A web browser that has been taken over is still a client of the kiosk's compositor: on a socket the compositor does not restrict, it could capture the screen, send synthetic input, close the player's window, lock the session or turn the output off, and the last three outlast it, leaving the screen dark, and an emergency message unseen, until the compositor restarts | A restricted compositor socket is the first choice; an unrestricted one is not built without Michael's acceptance of this text after the bench; the browser reaches neither the supervisor nor the site's network |
| RES-134 | A web page's address may be a secret link: every member of the organisation can read it, and the audit log, which may hold no address, cannot say what a page pointed to at a given time | The address is in no log, heartbeat or record; the audit row names who changed it and when |
| RES-135 | A member with `content.write` can point a screen at any public site, and switching the feature off does not recall a page from a screen until its next push | The organisation asked for the feature in writing; the switch-off checklist ends with a push |

### 5.6 Unverified pending runtime

Every item is a bench probe (`cms18-bench`), on the field image's Chromium with the demo pages of `tests/fixtures/web-pages/`:

1. Whether the kiosk policy's `URLBlocklist` `*` blocks a frame's address or only the top page (decides `web-frame-1`'s allowlist change, 3.5).
2. Window mode: that Chromium runs as another user against the kiosk's compositor; that the unit's sandbox lines, its network filters, a bound policy directory and a private profile file system work; that a window rule minimises it at start, that it loads while minimised, and that a helper can show it and raise the player's window; whether `--class` sets the window's identifier and whether a pop-up carries it; its start time and memory; the hide time under an emergency message, with the supervisor running and with it stopped.
3. That nftables rules by sending user block loopback, the special ranges and the connected prefixes while DNS and public HTTPS work, for both users, on a network with IPv6 where another host has a global address; that the sets follow a change of network; and that the kiosk rule does not disturb the player.
4. What a frame's `load` event does offline, on a DNS failure, on a site that refuses framing (both headers), on a slow answer and on one that never comes.
5. Whether each site gets its own process on this Chromium, whether a heavy page delays the alive report, what a WebGL page does to the player's video, and what happens when the 256 MiB RAM profile fills.
6. Whether sound plays in a frame and in the window, with and without `--mute-audio`.
7. Whether Chromium by itself keeps a public page from loopback and private addresses, and what the frame's `allow` list withholds.
8. Which of eight to ten real public pages refuse framing, and that they show in the window.
9. The compositor: whether labwc 0.20.2 offers a restricted socket (the security-context protocol); and, as the web browser's user on the plain socket, each privileged protocol in turn (screen capture, synthetic keyboard and pointer, closing or minimising the player's window, session lock, output power and configuration), then whether the screen and the emergency message recover when the unit is stopped.
10. Storage partitioning for a sandboxed frame with its own origin on the Chrome-tab player; whether `inert` and `pointer-events: none` keep input from the frame's document; whether a sandboxed frame can move the top page through history or a refresh.
11. Software rendering in the web window at 1080p and 4K: whether a page is drawn well enough without `/dev/dri`.
12. Whether the player's page, covered by the web window for ten minutes, keeps its 2 s renewal, its alive report and its heartbeat on time, and how long an emergency message then takes to show.
13. That the address appears nowhere in the journal after a web item has played and failed, and that `ProtectProc=invisible` hides the command line from the kiosk user without breaking Chromium.
14. The launcher's one request: a link that answers `GET` and refuses `HEAD`, a redirect, a slow body, a certificate the browser accepts and `wget` does not.
15. That the kiosk still starts with its user's service manager masked and its home `noexec`.

Also unverified, not for the bench: the tender ratings cited at the kick-off (the tender packs are outside this repository); the share of customers' real pages that need a log-in.

### 5.7 Bench results

To be filled from the bench record of `cms18-bench` (`docs/bench-2026-12-*-cms18-web-pages.md`), one line per item of 5.6, with what each changes in this design. Until then every item of 5.6 stands as written.

### 5.8 Review of this section

An Opus pass on 13 December 2026 read sections 3 and 5 against `origin/main` and against the question "what does a hostile page still reach". No Critical finding; four High, eight Medium, nine Low. All were taken into the text above; none is left open by choice. The Highs:

- **H1, the compositor.** As first written, the web browser was an ordinary client of the kiosk's compositor, and the residual spoke only of the 5 s lease. A taken-over client could lock the session or turn the output off, which outlasts it. Now: a restricted socket first, an unrestricted one only with Michael's acceptance after the bench, and RES-133 says what outlasts the unit (3.2, 5.6 item 9).
- **H2, the lease.** It was held by the supervisor alone, through units that systemd would stop retrying after five quick starts. Now root holds it too, the unit is bound to the supervisor and the compositor, the action units never give up, the stop is 2 s and then a kill, and 3.3 says that the emergency message covers a web window only once the hide has happened.
- **H3, "private" addresses.** A site's own hosts often have global IPv6 addresses or public IPv4 ones. Now the device's connected prefixes are dropped too, the resolvers are a set, and RES-132 names what is left (3.4).
- **H4, a frame-mode escape is permanent today.** Code running as the kiosk user can install itself in its home. Now `web-frame-1` masks that user's service manager and mounts its home `noexec`, and RES-129 and 5.4 say the recovery is flash, then pair.

The Mediums and Lows, each fixed where named: the unit's own loopback and bind filters, so that "window mode does not reach RES-105" does not rest on a firewall that fails open (3.2, 5.4); the state the supervisor reads comes from root, never from a file the web browser's user can write (3.2); `ProtectHome=` removed and no access-control entry on the kiosk's runtime directory (3.2); a private file system for the profile, since `RuntimeDirectory=` has no size (3.2); no address in the launcher's log or the journal, and command lines hidden between units (3.2, W10); the covered player page's timers (3.2, 5.6 item 12); the GPU decision (3.2, W6, RES-128); the list of dropped ranges and port 53 (3.4); the controls that keep the player's origin out of a frame, restated around the one that holds after navigation (3.1, W1, W14); the cost of `https://*` on the kiosk's list (3.5, RES-129); what the launcher's one request is worth (3.2, W7); the validator judging the parsed address (3.2); a bound on a prepared window (3.2); page state across a change of organisation (3.1, W15); device and capture permissions refused by name (3.2, 3.5); the kiosk rule's cost for a proxy on a private address (3.4, decision F); a Chrome profile of its own for the Chrome-tab player (3.1, RES-131).

## 6. Publishing, layouts, schedules and the report

- A web item is allowed wherever an app item is: a flat playlist, a schedule, a layout zone. In a layout, in one zone only (4.3). Shuffle and availability windows apply as to any item.
- An emergency message stays text only (DEC-40) and removes any web item (3.3).
- The item limit of the route counts a web item once.
- The playback report learns the kind: `StoredItemSchema` resolves a web item to its app row (`apps/api/src/player-plays.ts:92-144`); the item type "Web page" joins the report's types. The report names the web page by its name, never its address.

## 7. Ready when switched on

The switch gates access; nothing behind it is unfinished.

- **Always on in test.** `WEB_PAGES_ENABLED=true` in development, the end-to-end stack and the test environment, and the test organisation's flag on. The nightly end-to-end run plays a web item, so the feature cannot break unseen while production has it off.
- **Switch-on is a flag.** One run of the staff tool; no release.
- **Staff checklist, switch-on:** the organisation's written request is on file; it has been given the limits and the privacy text (RES-131); TINNOX's answer on DEC-13 is on file (decision H); every device that is to show a web page is a supervised pilot device, on an image with the two features (a device that showed web pages on an older image is flashed again and paired again first); a Chrome-tab player runs in a Chrome profile of its own and no older than the age limit set at acceptance (RES-128); every screen is on a player that reads version 6; the tool is run and its audit row checked.
- **Staff checklist, switch-off:** run the tool; push to every screen that shows a web page.
- **Clear state when off:** the portal's sentence of 4.2; publish refuses with a plain reason.
- **Old devices fail safe:** 3.6.

## 8. Limits

| Limit | Value | Why |
|---|---|---|
| Address length | 2,048 | Long dashboard links fit |
| Page width | 320 to 3840, default 1920 | One look on every screen size |
| Time on screen | The image item's limits, up to 24 hours | The duration is the refresh interval |
| Ready limit | 15 s | The presenter's, `presenter.ts:18` |
| Preload | Up to 10 s before the turn | Section 3.1, 3.2 |
| Window lease | 25 s to prepare; 5 s while showing, renewed every 2 s | Section 3.2 |
| Web items visible at once | 1 | Until bench memory figures exist |

## 9. Build plan

Models: Sonnet for mechanical pieces, Opus 5.5 for ordinary steps, Fable 5.2 for security-critical and design-heavy steps; the reviewer is never the builder's model. No step that widens the player's policy, the kiosk's policy or the firewall (4, 5) merges before Michael accepts section 5.5's residuals; steps 1 to 3 may merge before, behind the switches.

| # | Step (one pull request each) | Files | Needs | Security-critical | Build / review |
|---|---|---|---|---|---|
| 1 | Contracts: the `web` app type and its settings; the shared address validator with a table of refused forms; manifest version 6 over the three shapes; `isMediaItem` made positive; `webPages` on the capability profile and the browser route's profile version; the publish codes; the audit action `org.feature_set` and the closed details; the report's item type; the supervisor's web routes and their schemas in `@tinnox/player-state`; the two sentences on version 6 | `packages/contracts`, `packages/domain`, `packages/delivery`, `packages/player-state`, `docs/player-protocol-v1.md` | - | Yes (the validator, the manifest) | Opus / Fable; Sonnet for the validator's test table |
| 2 | Migration: `organization.web_pages_enabled`; the `web` type in the app check; the fallback image column and its composite foreign key; grants snapshot; `db/upgrade-tests.json`; a `-- Locks:` line | `db/migrations`, `packages/db` | 1 | Yes (grants, tenant) | Opus / Fable |
| 3 | API: `WEB_PAGES_ENABLED`; create, edit, delete and list; the flag read on create, on a playlist save and at publish; the staff tool `scripts/org-feature.ts` with its audit row in the same transaction; the session's feature field; the no-outbound-request check; cross-organisation and roles-matrix cases; `release.sh` passing the switch | `apps/api`, `scripts`, `infra/deploy` | 1, 2 | **Yes** (the switch, the staff tool, tenant, no fetch) | Fable / Opus |
| 4 | Player and supervisor: `frame-src https:` in both builds; the frame of 3.1; scaling; preload and the ready rule; fallback and skip; mode choice; the supervisor's `/local/web/*` routes, the lease, the request file and the feature answer; the emergency rule; no address in any error, heartbeat or record; hostile-page tests against the fixtures; the security-header test. A new player release, which lists neither feature in `imageFeatures` | `apps/player-web`, `apps/player-supervisor`, `packages/player-state` | 1 | **Yes** (isolation) | Fable / Opus |
| 5 | Device image: the user 944; `tinnox-web.service` with its filters, its policy and launcher; root's request service, lease timer and path unit; the restricted compositor socket, window rule and helpers; the two firewall chains and their sets; `--mute-audio`; the policy refusals; the kiosk user's service manager masked and its home `noexec`; the two feature names; the build guard and its planted faults rewritten; the image README | `infra/player-image` | Bench results; 4 for the routes' shape | **Yes** (the launcher, firewall, policy) | Fable / Opus |
| 6 | Publishing and report: web items in flat, schedule and zone manifests; the publish checks of 4.3; the report resolves and names the new kind | `apps/api`, `packages/domain` | 1 to 3 | No | Opus / Opus |
| 7 | Portal: the Web pages page, the form and its wording, the unavailable state, the playlist editor's item, the layout notice, the report's type, route manifest and accessibility scans | `apps/portal` | 1; 3 to integrate | No | Opus / Opus (frontend round); Sonnet for wording sweeps and fixtures |
| 8 | End to end: the journey on the simulator with the fixtures (shown, fallback, skipped, emergency over a frame, a zone, the hostile page's table all refused); the nightly run with the switch on; on the bench Pi both modes, the hostile page against the supervisor and private addresses, a memory soak beside a video zone; the first switch-on in test; the staff checklists in the operations document | `tests/e2e`, `docs` | 2 to 7, the new image | Yes (the proof) | Opus / Fable |

**Order and what runs in parallel.** Step 1 first. Then 2, 4 and 7 in parallel (they share no files); 3 after 2; 6 after 3; 5 once the bench record is in and step 4's routes are fixed, in the next image batch (with CMS-89); 8 last. The end-to-end tests cannot use a public site or, under the address rules, a local one: the end-to-end stack serves the fixtures under a name of the reserved `.test` domain over HTTPS, and the validator takes one extra allowed suffix from a setting that production refuses, as it refuses other development settings (T16).

Each step's pull request adds its as-built section to this note and a card note through the `status` CLI.

### 9.1 As built, step 1 (contracts)

Built on 2026-12-13 (Opus 5.5; review by Fable 5.2). Contracts only: no route, migration, player or portal behaviour, except the edits a type change forced, listed last.

**What exists.**

- `packages/contracts/src/web-page.ts`: `WEB_APP_TYPE`, `WEB_ADDRESS_MAX_LENGTH` (2,048), `WEB_PAGE_WIDTH_PX` (320, 3840, default 1920) and `WebPageWidthSchema`; the validator `checkWebAddress(input, rules)` with `WebAddressRules` (`ownDomains`, `extraAllowedSuffix`), `assertWebAddressRules`, `WEB_ADDRESS_PROBLEMS` and `WEB_ADDRESS_PROBLEM_MESSAGES`, `WEB_RESERVED_NAMES`; `webAddressInputSchema(rules)` for requests, `WEB_ADDRESS_READ_RULES` and `StoredWebAddressSchema` for stored and published addresses; `WebPageSettingsSchema`, `WEB_PAGE_FIELDS`, `WebPageDtoSchema`, `WebPageListResponseSchema`, `webPageCreateSchema(rules)`, `webPagePatchSchema(rules)`; `SessionFeaturesSchema`.
- `app.ts`: `LIBRARY_APP_TYPES` and `LibraryAppTypeSchema` (the six built-in types and `web`).
- `manifest.ts`: `MANIFEST_SCHEMA_VERSION_V6`, `ManifestWebFallbackSchema`, `ManifestWebItemSchema`, `ManifestItemV6Schema`, `ManifestV6Schema` in `ManifestSchema` and `parseManifest`; `isMediaItem` made positive (image or video), with `isAppItem`, `isWebItem`, `ManifestFile` and `manifestItemFiles`; `manifestPlaylists` and `manifestZones` know the three shapes of version 6 (a zone's view of a version 6 manifest is a flat version 6 manifest); `MANIFEST_VERSIONS`, `ManifestVersion`, `parseManifest(input, highest)`, `ManifestBeforeV6Schema` and `StoredManifestSchema`. Versions 1 to 5 are unchanged and refuse a web item.
- `capability.ts`: `webPages: boolean`; the browser route (`packages/delivery`) is profile version 3 with `webPages: true`. `playlist.ts`: `web_pages_not_enabled` and `web_in_more_than_one_zone`. `playback.ts`: the item type `web`. `session.ts`: `features: { webPages }` in the signed-in session.
- `audit.ts`: `ORG_FEATURES`, `WEB_PAGE_AUDIT_ACTIONS` (`org.feature_set`) and `WebPageAuditEventShapes`, kept out of `AUDIT_ACTIONS` until step 3 writes the action, as CMS-14 step 1 kept its actions (an action there needs a writer and a case in `tests/integration/audit-failure.test.ts`, D3); `WebAppAuditDetails`, the `app.*` details of a web page: `{ type: 'web' }` and `{ fields: WebPageField[] }`, names only.
- `packages/player-state`: the records and the state interface keep versions 1 to 5 (`StoredManifestSchema`, choice 11). `src/web-routes.ts`, entry `@tinnox/player-state/web-routes`: `WEB_ROUTES` (status, prepare, show, hide), `WEB_PATH_PREFIX`, `WEB_REQUEST_MAX_BYTES`, `WEB_IMAGE_FEATURES`, `WEB_WINDOW_STATES`, `WEB_ROUTE_ERRORS`, the bodies (`WebStatusResponseSchema`, `WebPrepareRequestSchema`, `WebPrepareResponseSchema`, `WebShowRequestSchema`, `WebShowResponseSchema`) and the constants `WEB_PREPARE_LEASE_MS` (25 s), `WEB_SHOW_LEASE_MS` (5 s), `WEB_SHOW_RENEW_MS` (2 s), `WEB_PRELOAD_MS` (10 s), `WEB_READY_LIMIT_MS` (15 s).
- `packages/domain`: `ResolvedWebItem`; `manifestVersionFor` gives 6 exactly when an item is a web item, and `buildManifest` writes it over the three shapes; the push comparison compares web items and version 6's schedule or zones; `manifestAssetIds` and `manifestStorageBytes` count fallback images; `checkCapabilities` refuses a web item on a route without `webPages`. The feature lattice test has nine features, and the push property test draws plans with a web item.
- Tests: the address table (`web-address-table.test-support.ts`, 172 rows, every refused form and the tricky accepted ones), drafted by a Sonnet run against Node's parser and checked row by row; the version 6 shapes; the web routes' bodies.

**Choices the note left open, made here.**

1. **A seventh app type, not a table of its own** (2.1's choice for review), but kept out of `APP_TYPES` and `AppContentSchema`, which the Apps page and the manifest's `app` item read: a web page is a library app row (`LIBRARY_APP_TYPES`, the twin of `app_type_known` after step 2) with its own request and response shapes (`WebPageDtoSchema` and the rest), and its own manifest item kind. So the frozen manifest versions cannot carry a web page as an app's content, and no code that lists or draws built-in apps changes until steps 3 and 7 decide where web pages are listed.
2. **The address field is `url` everywhere** (settings, DTO, requests, manifest, `prepare`), and the settings hold `url` and `pageWidthPx` only: the fallback is a column (`fallbackMediaId` in the DTO), as 2.1 says.
3. **The manifest's fallback is an object, `fallback`, not a bare `fallbackAssetId`**: an id alone cannot be downloaded or checked. It carries the media item's `assetId`, `mediaType` (JPEG or PNG), `bytes`, `sha256`, `fit`, `width` and `height`, or is null. Every field of the web item is required, as in versions 2 to 5; `schedule` and `zones` are absent when unused, as in versions 3 to 5.
4. **The validator, beyond 2.2:** it refuses every format character (`\p{Cf}`: zero-width characters, the soft hyphen and the byte-order mark besides the text-direction ones), every space, and the line and paragraph separators, as typed, because the parser drops or maps several of them; a host with an empty label, or of one label (`printer`); a trailing dot on any host, not only on refused names; and, besides 2.2's names, all of `arpa`, `test`, `example`, `invalid`, `onion`, `localdomain`, `lan`, `home`, `corp`, `intranet` and `private`. It refuses a port other than 443 after parsing, so `:443` and `:0443` are accepted and dropped. An empty user name (`https://@example.com/`) is accepted, since the parsed address has none. Length is checked both as typed and on the `href`.
5. **The extra allowed suffix can only be a name under `.test`**, and lifts only the reserved-name rule for hosts under it; `assertWebAddressRules` throws otherwise. Production refusing to set it at all is step 3's (T16).
6. **Read-back rules.** A stored or published address is read back (`StoredWebAddressSchema`, used by the DTO, the manifest and `prepare`) under every rule but the own-domain one, with `.test` lifted, and must already be canonical. The player and the portal do not know TINNOX's domains; the API applies them on every write. Recorded as a shortcut (`docs/shortcuts.json`).
7. **The window routes carry a ticket.** `prepare` answers `{ ticket }`; `show` names it and is refused (`stale_ticket`) for any preparation but the current one, and renews the lease when sent again; `hide` takes no body and stops whatever window there is; `status` says the state, its ticket and `features: { 'web-window-1', 'web-frame-1' }`. The refusal codes are `address_refused`, `window_unavailable`, `stale_ticket`, `not_ready` and `emergency`. No answer carries the address.
8. **`org.feature_set`** has actor `system` and object `organization`, and its detail adds the optional references of a provisioning run (`requestRef`, `executedBy`, `approvedBy`, `confirmedWith`), as the other offline tools record, to `{ feature, enabled }`; the switch-on checklist (section 7) needs the written request on file.
9. **The session's `features` is required.** Until step 3 the API says `webPages: false` (a shortcut marker in `apps/api/src/routes/auth.ts`).
10. **`checkCapabilities` refuses a web item on a route without `webPages`** with `web_pages_not_enabled`, so the domain type change does not let a web item through silently; the switches and the one-zone rule stay step 6's.
11. **The player refuses version 6 until step 4, and stores versions 1 to 5 only.** The device keeps the manifest in its records, whose format is pinned to the stored-state level (`apps/player-supervisor/src/update/state-level.test.ts`; `docs/linux-player-update-design.md` 7.3): a record that may hold version 6 is a new format, which takes two releases. So the records and the state interface use `StoredManifestSchema` (versions 1 to 5, typed as any manifest), `parseManifest` takes the newest version its caller reads, and the player passes `PLAYER_MANIFEST_VERSION` (5): a version 6 document is `manifest_unsupported_version`, as on a released player. Step 4 raises the level over two releases and moves both to 6. Recorded as a shortcut.

**Edits a type change forced outside the packages** (each the least that compiles and stays safe):

- `apps/player-web/src/core/staging.ts` and `sync.ts`: `PLAYER_MANIFEST_VERSION` (5) passed to `parseManifest` (choice 11); `apps/player-web/src/ui/presenter.ts`: a web item, which this build never stages, would fail as `playback_error` ("this player build cannot show a web page"), with a shortcut marker, until step 4; `apps/player-web/src/core/session.test.ts`: a fixture's type.
- `apps/portal/src/lib/playbackReport.ts` and `features/reports/PlaybackReportPage.tsx`: the label "Web page" and a globe icon for the report's new type, never a media thumbnail; `apps/portal/src/session/session.test-support.tsx`, `src/api/client.test.ts` and `src/api/endpoints.test.ts`: the session fixtures' `features`.
- `apps/api/src/routes/auth.ts`: `features: { webPages: false }` in the session answer; `apps/api/src/routes/reports.ts`: `mediaKind` excludes `web` as it excludes `app`, so the report's new type does not widen that guard.
- `scripts/backup-restore-check.sh`: reads a manifest's files by the positive rule (`image` or `video`) and checks a web item's fallback image as a file of its own (`manifestItemFiles` in SQL), with a version 6 case in its test (CU-01).
- `tests/integration/backup-restore-check.test.ts`: the version 6 case (a web item whose fallback is the case's image) and the file count of each case read through `manifestItemFiles`. The database's `publication_manifest_shape` check (migration 0011) still refuses `schemaVersion` 6, so until step 2 widens it the case proves that refusal (`refusedByDatabase`) and the script's fallback branch is not run by any test; the case fails as soon as step 2 lifts the check, and step 2 then removes the field to run the full case.

**Left to later steps, seen here:** the player's cache sets (`apps/player-web/src/core/types.ts`, `zones.ts`) still keep only media items' files, so a fallback image is not kept until step 4 uses `manifestItemFiles`; `itemLabel` in the portal names a deleted web page "Unknown item"; the API's `player-plays.ts` resolves no web item, and publishing must give a fallback image its `publication_asset` row as any published file, so that retention and "where is this used" see it (step 6); the design's portal form lists folders and tags, which app rows do not have.

**The review (Fable, 2026-12-13).** Read: `web-page.ts` and `web-routes.ts` whole, the version 6 schemas and `checkManifestV6Body`, the audit additions; not read: the address table's rows, `packages/domain`, the forced edits. No Critical, High or Medium finding. Recorded here, with no change of shape:

- Low: `WEB_ADDRESS_READ_RULES` lifts the whole reserved `.test` domain for every reader in every environment (the portal, the player, the supervisor), not only where the end-to-end stack runs. A production API never writes such an address (its rules lift `.test` only under a setting production refuses), so this is a gap in the second line only; shortcut SH-71 says so. Step 4's supervisor judges `prepare` under its own rules, without the lift unless its build is a test build.
- Observation: section 8 gives a web item's time as "the image item's limits, up to 24 hours", but the configured default `maxImageItemDurationMs` is one hour (`packages/contracts/src/limits.ts:63`) and 24 hours is the absolute ceiling (`ABSOLUTE.maxItemDurationMs`), which is all the manifest schema holds. Open for step 3: whether a web item's time is held to the organisation's image limit or to the absolute ceiling. No limit is changed here.
- Observation: `show` is also the 2 s renewal of the lease, so step 4's handler must write no journal line for a renewal (section 3.2).

### 9.2 As built, step 4 (player and supervisor)

Built on 2026-12-13 (Fable 5.2; review by Opus, recorded at the end of this section). The player (`apps/player-web`), the supervisor (`apps/player-supervisor`) and their shared package (`packages/player-state`); no image, API, migration or portal work. Stacked on step 1 (pull request 180). **Not to merge before Michael accepts RES-128 to RES-135** (section 5.5): this step widens the player's content policy.

**Read this first: web pages reach a device one release later.** A record that may hold manifest version 6 is a new stored format, and a new stored format takes two releases (`docs/linux-player-update-design.md` 7.3; choice 11 of 9.1). Release 0.8.0, built here, is the first of the two: its supervisor reads stored-state level 2 (`STATE_READS = [1, 2]`) and still writes level 1, so its state routes refuse to store a version 6 manifest and the device player still reports one as `manifest_unsupported_version`. The **Chrome-tab player of 0.8.0 reads, stores and shows version 6** (it has no supervisor and no stored-state level). Everything below is built and tested for the device too, and is unreachable there until the next release sets two numbers: `STATE_WRITES = 2` (`apps/player-supervisor/src/update/state-level.ts`, with a new folder of pins `writes-2-reads-1-2`) and `DEVICE_STORED_MANIFEST_VERSION = 6` (`packages/player-state/src/records.ts`); `state-level.test.ts` fails unless they move together. No device may be offered that release before it has run 0.8.0 (the launcher refuses it otherwise, `state_incompatible`).

**What exists.**

- **The policy.** `frame-src https:` in the one `index.html` both builds are made from; `connect-src` is unchanged. The build now refuses a page whose policy frames anything else, holds `child-src`, or connects to more than `'self'` and the API origin (`assertFramePolicy`, `apps/player-web/build/shell-plugin.mjs`), and so do `infra/player-image/build-device-app.sh`, the release tool (`scripts/player-release/build.ts`) and the image guard (`postbuild20-check-supervisor`, one line, **not run here**: it needs an image build).
- **The frame**, `apps/player-web/src/ui/web-frame.ts`, one file with every attribute of section 3.1: `src`, never `srcdoc`; `sandbox="allow-scripts allow-same-origin"`; `allow` with 49 features each set to `'none'` (`WEB_FRAME_WITHHELD`); `referrerpolicy="no-referrer"`; `inert`, `tabindex="-1"` and `pointer-events: none`; and `frameGeometry`: the page is laid out at its width and the height its box's shape gives that width, then scaled by a CSS transform. A `ResizeObserver` on its layer keeps it to the zone box, the content rectangle and the rotation, which the stage applies as to any layer.
- **The presenter** (`ui/presenter.ts`): `prepare` loads a web item ahead, hidden (`visibility: hidden`), and `show` takes it over at its turn or drops it when another item's turn comes; the ready rule (the frame's first `load` event, or 15 s from the turn's start); the fallback image for the item's time, or `playback_error`; the frame leaves the document when the next item is revealed or the zone is cleared. Window mode: `prepare`, the status asked every 300 ms until `ready`, the layer under the window (the fallback image, or black) put on the page, then `show`, renewed every 2 s, and `hide` when the next item is revealed.
- **The loop** (`core/playback.ts`): `peekNext` says which item follows when nothing changes; a still's or an app's hold is split once, 10 s before its end, to call `prepare` for a web item that follows (at once when the item is shorter; after a video by its manifest duration). A hold with any other next item sleeps exactly as before. A web item's failure is reported by a fixed text and the item's place (`webFault`).
- **Mode choice** (`core/web.ts`, `chooseWebMode`): the window when the image has it and the item fills an unturned screen with no content rectangle and no layout; else a frame where frames may be shown; else neither. The device asks `GET /local/web/status` (`platform/device-web.ts`, believed for 60 s); the Chrome tab is always a frame. `inLayout` (`core/zones.ts`) is true for every zone of a layout, the main one included.
- **The emergency rule** (`WebGate`, `core/web.ts`; wired in `app.ts`): a message first has the window hidden, then removes every frame, shown or loaded ahead; while it is active `prepare` does nothing and a web item's turn shows its fallback image or an empty layer.
- **The supervisor** (`apps/player-supervisor/src/web/`): `web-routes.ts` (the four routes of `WEB_ROUTES`, behind every refusal of `guard.ts` as every route is), `web-window.ts` (the ticket, the lease, every stop), `root-files.ts` (the request, the lease and the state file: **the one place that says what step 5 supplies**), `assemble.ts` (which features the device has). `main.ts` stops the window before every browser restart it orders, at a change of the registration, at start and at stop.
- **Level 2.** `StoredManifestSchema` is every version; `state-routes.ts` refuses to write a manifest above `DEVICE_STORED_MANIFEST_VERSION`; the pins of `writes-1-reads-1-2` differ from level 1's only by additions (version 6's item and its probes).
- **Release 0.8.0** (`apps/player-web/src/release.ts`). Its `imageFeatures` is whatever the release is built with, as always; neither web feature can be given, because the release tool refuses a name it does not know, and a test holds that both names stay refused in a release's needs.
- **The register.** Threat T22 and control row B23 (B23.1 to B23.7) are added with the tests that prove them, as the threat model's section 21 said they would be; twenty mutations, each run (`docs/security/mutations.json`).

**What step 5 (the device image) must supply.** The formats are in `apps/player-supervisor/src/web/root-files.ts`; this list is what the image adds around them.

| What | Detail |
|---|---|
| The image's feature list | `web-window-1` and `web-frame-1` in `/opt/tinnox/image-features`, each only with everything section 3.5 lists for it. Both names must be added to `KNOWN_IMAGE_FEATURES` for the image's own check **and stay refused in a release's `imageFeatures`** (`scripts/player-release/features.test.ts`) |
| `TINNOX_SUPERVISOR_WEB_REQUEST_DIR` | A runtime directory of the supervisor's own, in RAM, mode 0700 (it makes and chmods it); never in the bundle or the data directory (the supervisor refuses to start) |
| `TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND` | A JSON argv run after every request with no shell and an empty environment, 5 s at most: `touch` of the file root's path unit watches. No privileged command |
| `TINNOX_SUPERVISOR_WEB_STATE_FILE` | Root's file, one line `<state> <ticket>`, replaced by a rename; the file and its directory owned by root and writable by nobody else. A file of any other owner, a link, or a directory the web browser's user may write is not believed |
| Root's service | Reads the newest `request` (six fixed lines), judges the address again as text, never runs a line; `prepare` replaces any window, `show` raises it, `stop` ends it; writes `preparing`, `ready`, `showing`, `failed` with the request's ticket, `none 0` when there is no window |
| Root's lease timer | Stops the unit when `lease` is missing, names another ticket, or has not changed for 25 s (`prepared`) or 5 s (`shown`). Judge "changed" by the `beat` counter on the timer's own ticks, not by the file's time: the device has no clock battery and the network moves its clock |
| `TINNOX_SUPERVISOR_WEB_OWN_DOMAINS` | TINNOX's registrable domain as a JSON array, so the supervisor refuses it; **`TINNOX_SUPERVISOR_WEB_TEST_SUFFIX` never on a field image** (the build guard should refuse it there) |
| The kiosk's policy | The bench (PR 179, section 1) found that `URLBlocklist` `*` blocks a frame's address: `web-frame-1` needs `https://*` on the allowlist, which is the decision of 3.5 that comes back to Michael (RES-129). Until an image has it, a frame on a device shows Chromium's blocked page; the image must not list `web-frame-1` before |
| The guard | A planted fault for the new `frame-src` line in `test-guards.sh`, and a run of it |

**Choices and deviations from section 3.** Each is a decision made here; none widens what a page can reach.

1. **Two releases** (above). Section 9's row 4 reads as one release; the stored-state rule makes it two.
2. **The state file is a state and a ticket**, not one word: `status` answers for one preparation (9.1, choice 7), and a word alone could be an earlier window's. A state that names another ticket reads as `preparing`.
3. **The supervisor never answers `emergency`** (a refusal code of step 1). It does not know of messages; the page holds the rule. A `hide` voids the ticket, so a `show` that was already on its way is `stale_ticket`.
4. **"When the alive reports stop" is 30 s** (three reports missed, `WEB_ALIVE_STOP_MS`), not the watchdog's 60 s of silence; the lease has ended the window long before in every case but a page that renews and does not report.
5. **A change of the registration restarts the browser only when there was a registration before and the image has `web-frame-1`.** A first pairing has no page's state to clear, and on an image without frame mode the player never makes a frame, so the kiosk profile holds none. The window is stopped at every change.
6. **`web-window-1` is answered true only when the image lists it, the supervisor has its three settings, and it runs under the launcher** (whose trust directory names who root is for the state file). Otherwise the page would wait 15 s at every turn for a window nobody can open.
7. **The request file holds the newest request only**, not a queue: `prepare` replaces, `stop` ends, and `show` is written only after root said `ready` for its ticket, so nothing is missed. The trigger is run again when a request was written while it ran.
8. **Tickets start at a random multiple of 2^20 in each run**, so root's state for a window of the last run is never taken for a new preparation's.
9. **One window.** A web item that follows another one shown in the window (a one-item playlist too) is not prepared ahead: its window starts at its turn, and the fallback image or black shows until it is ready (shortcut SH-76). Frame mode does swap, as 3.1 says.
10. **`hide` has no ticket**, so the page remembers the newest ticket and a turn that ends hides the window only when it is still that turn's (`WebWindowTurns`).
11. **During a message** a web item's turn runs its time with the fallback image or an empty layer under the message: no error, no play record. When the message ends the loops are woken, so a page that was held back starts a fresh turn at once; **every zone's still or app ends its hold with it** (a video plays on). Section 3.3 does not say what a turn does meanwhile.
12. **Loading ahead is a guess.** `peekNext` cannot tell the next item of a shuffled playlist at the end of a round, or across a schedule's edge; the page is then loaded at its turn, inside the 15 s.
13. **The ready limit runs from the turn's start**, whatever was loaded ahead, and the window's `prepare` lease (25 s) covers the 10 s ahead and the 15 s.
14. **A page shown in the window has its play record from the moment `show` answered `showing`**; if the window ends by itself later in the turn (its lease, a crash), the layer under it shows and the record still says shown. The report says "shown", never "loaded" (RES-130).
15. **The error names the item's place in the list its loop plays** (in a layout, the place in the zone's list), not its index in the publication: `the web page was not ready in time (item 2)`.
16. **A fallback image that cannot be shown fails the item with its own code and asset** (`storage_error`, `decode_failed`).
17. **The frame's `allow` is a list of names**, the features known today; a feature a later Chromium adds with a default of `*` reaches the frame until it is named (shortcut SH-77).
18. **`frame-src https:` holds in development too**: the development server cannot frame the http fixtures. The end-to-end stack serves them over https under `.test` (step 8).
19. **The supervisor's own rules** are every reader's rules without the `.test` lift, plus TINNOX's domains when the image names them. Until step 5 sets them, the supervisor refuses no TINNOX domain (the frame-ancestors refusal still does; SH-71).

**What a test showed, and where.** Playwright's Chromium on a Mac, headless; none of it on the Pi's Chromium 156.

- The eleven hostile-page tests (`apps/player-web/src/ui/web-hostile.process.test.ts`): the top page is served by a real supervisor process and builds its frame from `web-frame.ts` itself; the framed pages are the fixtures on another origin. The frame cannot navigate the top page, open a window, put up a dialog, start a download, post a form, get a withheld feature, or take a click or a key; it is asked for with no referrer; the fixtures' `/hostile` report card has no allowed row that reaches the player; no document of the player's origin loads in a frame, directly or nested; the page's real policy refuses an http frame and the device's own origin; and 24 requests of a framed page to the supervisor (the state, the reset, the four web routes) are all refused, with the registration unchanged.
- Each control is taken out by a mutation and its test fails (B23.1 to B23.7).
- **Limits of these tests.** The fixtures are http pages on loopback. So Chromium's own rule that keeps a public page from loopback is not in play: the supervisor's refusals stand alone there, which is the stricter test of them, and nothing here shows that rule. The `sandbox` and `allow` behaviour is that of Playwright's Chromium, not 156.

**Unverified pending runtime** (Chromium on the device, and everything of window mode beyond the supervisor):

- That `inert`, `tabindex="-1"` and `pointer-events: none` keep input from the frame's document on Chromium 156; which names of the `allow` list 156 knows (an unknown name is ignored with a console warning).
- That a frame mounted with `visibility: hidden` loads and lays out fully before it is revealed, and at the right size, on the Pi.
- Whether the player's page, under the web window, reports `visibilityState: hidden` (its play records would then say `obscured: hidden` for the page's turn) and whether its 2 s renewal keeps time there (5.6 item 12).
- Window mode end to end: there is no root service yet. The supervisor's side is tested against a stand-in that reads and writes the files as `root-files.ts` says.
- The image guard's new line, and `build-device-app.sh`'s, were not run in an image build.
- Frame mode on a device at all: the kiosk's `URLBlocklist` blocks frames today (bench section 1).

**Where the design reads wrong, for a decision.**

- **3.1 "State a page leaves"** says the supervisor restarts the browser when the registration changes. Built as choice 5; if every change should restart it, it is one condition in `main.ts`.
- **3.5** lets an image list `web-frame-1` once it has the kiosk chain and the rest. With the bench's finding, an image that lists it without `https://*` on the allowlist makes every framed page a blocked page for its whole turn, and the player cannot tell (a blocked frame fires `load`). The feature's definition should say the allowlist is part of it, not "only if the bench shows".
- **4.1** says a turn that showed the fallback writes no play record; a turn whose frame loaded Chromium's error page does write one, and the player cannot tell the two apart. That is RES-130 as written, and worth saying in the report's help text (step 7).

## 10. Decisions for Michael

Answered by Michael on 2026-12-13 ("yes two modes and we follow your recommendations, please proceed with implementing this card"): **option a for every letter**, with C as the two modes of section 3 and J in the two parts below; recorded as DEC-49. The recommended option is first in every row; the options not chosen are kept as the record of what was considered. Decisions C, D, F and I were taken as directions, to be confirmed against the bench record (5.7).

| | Question | Options | Taken | What it costs |
|---|---|---|---|---|
| A | Start now, given DEC-24 (web pages in release 2) | a) Agree the card, confirm P2-06, write the review now and build behind a switch that is on in test and off in production; DEC-24 stays as written. b) Review now, build when release 2 is planned. c) Move web pages into release 1. | **a** | The largest stage C card, about nine pull requests over every layer; code that sits off in production and must be kept working; TR-14 stays "partial" in a bid until the switch is on |
| B | The P2-06 review | a) Written inside this note by Fable, checked by a model that did not write it; web pages only; each residual registered with Michael as owner and a review date; RES-105 judged again. b) One review for all outside content, with CMS-3. c) As a, plus an outside security tester before the first customer. | **a** | Michael reads and accepts eight residuals; no human specialist sees it before the build (c can be added before the first production switch-on) |
| C | How a page is kept apart from the player | a) Two modes: a separate browser window under its own user for a full-screen page on the Linux device; a sandboxed frame that keeps the page's own origin everywhere else. b) The frame alone. c) The frame with no origin of its own. d) The window alone. | **a** | More device work and a larger image change; sites that refuse framing still do not work in a zone or on the Chrome-tab player; keeping the device's browser patched becomes a duty (E) |
| D | Which addresses | a) Public `https` addresses with a host name; the server never fetches; the device's firewall drops private addresses. b) As a, with an allow-list per organisation. c) Also intranet pages. | **a** | No intranet dashboards in the first version; the operator cannot learn in advance that a site refuses framing |
| E | The device's browser is as old as its image | a) Accept for supervised pilot devices; no switch-on for sites nobody visits until the browser updates without a visit, which gets its own card. b) A rebuilt image every quarter. c) Do not build until the browser can update. | **a** | A switch-on across a fleet waits for that card (CMS-95, added to the Backlog from this one) |
| F | The device image | a) One image change in the next batch, carrying both features; the proxy work (CMS-76) stays separate. b) With CMS-76. c) A second image variant. d) Chrome-tab player first. | **a** | A new launcher, user, root units and firewall chains to review; every device's kiosk user loses private addresses and its own networks, web pages or not, so a site whose only way out is a proxy on a private address waits for CMS-76 |
| G | Who turns it on, who adds pages | a) TINNOX staff, per organisation, on written request, with an audited offline tool; Editors and up add pages. b) The Owner, in Settings. c) As a, but Admins and up add pages. | **a** | Customers must ask TINNOX; the audit log shows who changed a page, not what it pointed to |
| H | Privacy and DEC-13 | a) Put to TINNOX in writing, with CMS-27: a web page is a third party the customer chose; the screen's traffic goes to it and nothing TINNOX stores does. b) Ask a legal adviser first. c) Australian-hosted sites only. | **a** | It narrows how "all customer data stays in Australia" may be quoted, so it needs TINNOX's written answer before any customer is switched on; it gates that switch-on, not the build |
| I | What the first version does | a) Name, address, time, page width, fallback image; reloaded each turn and preloaded unseen; fallback or skip after 15 s; zones; "Open in a new tab", no preview frame. b) With a separate refresh interval, pages kept open and a portal preview. c) Address and time only. | **a** | A page restarts every turn; a log-in wall or the page's own error can stay on screen; operators check on a test screen |
| J | What it leaves out | a) Excluded as policy: injected scripts, stored log-ins, ignoring certificate errors, a custom user agent. Not in this card: embed code, custom HTML, touch, sound, a proxy per page. b) Allow touch on kiosks. c) Keep log-in sessions. | **a** | Dashboards behind a log-in cannot be shown and cookie banners stay on the sign: the largest gap against Yodeck |

**Reopened by this design, for Michael to see:** none of A to J. Choices the letters did not settle were made here and are open to review: version 6 goes to web items (4.1); the kiosk user loses private addresses and its own networks on every device, not only those with web pages (3.4); a turn that shows the fallback image writes no play record (4.1); and the web window draws without the GPU (3.2). Three things may come back to Michael after the bench, each named where it arises: an unrestricted compositor socket (3.2, RES-133), the GPU for the web window (3.2), and `https://*` on the kiosk's address list (3.5, RES-129).

## 11. Register entry

DEC-49 in `docs/decisions-2026-11.md`, added 2026-12-13. P2-06 is marked decided in `docs/portal-v2/README.md`. The residuals of 5.5 are in `docs/security/controls.json`; the threat model's section 21 and the control matrix's note record what changes when the build lands.
