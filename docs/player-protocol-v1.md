# Player protocol v1

Date: 2026-11-14. Status: implemented in `apps/api` (prototype M0), exercised by `apps/api/test/*.integration.test.ts` and `apps/api/scripts/live-check.mjs`. Schemas are the zod definitions in `packages/contracts`; this page explains how they are used on the wire. Where this page and the schemas disagree, the schemas win.

The protocol is plain HTTPS polling (plain HTTP only on loopback in development). There is no push channel. A player is an **untrusted client**: nothing it sends authorises an operator action, and a report is evidence of what the player software believes, not proof of what a panel shows.

## 1. Transport rules

| Topic | Rule |
|---|---|
| Base URL | `API_PUBLIC_ORIGIN` (development: `http://localhost:4000`). All paths start with `/player`. |
| Bodies | JSON, `Content-Type: application/json`, UTF-8. Unknown fields are rejected (strict schemas). |
| Body size | 256 KiB at most; `POST /player/heartbeat` 16 KiB at most; `POST /player/plays` 32 KiB at most. Larger: `413 payload_too_large`. |
| CORS | `Access-Control-Allow-Origin` is sent only when `Origin` equals `PLAYER_ORIGIN` or, when it is set, `PLAYER_DEVICE_ORIGIN`, and only for `/player/*`. `PLAYER_DEVICE_ORIGIN` is the Linux device player's loopback origin (`docs/linux-player-build-plan.md`, section 2.5): exactly `http://127.0.0.1:<port>`, in production too, and never the portal's, the player's or the API's own origin; the API refuses to start with any other value. Both comparisons are exact string matches; no pattern, and no list taken from a request. No credentials mode. Allowed methods: GET, HEAD, POST, DELETE. Allowed request headers: `Authorization`, `Content-Type`, `If-None-Match`, `Range`, `If-Range`. Exposed response headers: `ETag`, `Content-Range`, `Accept-Ranges`, `Content-Length`, `Retry-After`. |
| Caching | Every JSON response is `Cache-Control: no-store`, except the manifest (`private, no-cache`). Media is `private, max-age=31536000, immutable`. |
| Errors | Every non-2xx response is `{"error":{"code","message","details"?,"requestId"}}` (`ApiErrorSchema`). Act on `code`; `message` is for people. |
| Request id | Every response carries `X-Request-Id`. |
| Time | All timestamps are ISO 8601 UTC. The server never trusts the player clock. |

## 2. Credentials

Three separate secrets exist. All are 32 random bytes, base64url (43 characters, `OpaqueTokenSchema`).

| Secret | Who holds it | Sent as | Lifetime |
|---|---|---|---|
| Polling token | The player, during pairing only | `Authorization: Bearer` on `GET /player/pairing/:id` | Until the pairing session completes or expires (10 minutes) |
| Device token | The player, in IndexedDB; on the Linux device, in the supervisor's state file (not encrypted, RES-104) | `Authorization: Bearer` on manifest, media-urls, heartbeat, registration, update, plays, closures | Until revoked. Never expires by itself in M0. |
| Media URL signature | Inside a URL issued to the player | Query parameter `sig` | 300 seconds by default (`LIMIT_MEDIA_URL_TTL_SECONDS`) |

The server stores only the SHA-256 of the polling token and of the device token. A device token is bound to one registration, which is bound to one display of one organisation. It is not a session cookie and gives no access to `/api/*`; an operator session gives no access to `/player/*`.

A device token is lost if the single response that carries it is lost. The player then pairs again.

Exposure limits: the token lives in the browser profile of the player origin. Anyone with access to that profile, or script running on the player origin, can read it. It can fetch only the current publication of its own display, ask what is closed on the maps of that display (section 14) and post reports for it. Revocation is the remedy.

## 3. Pairing

```
player                      API                          operator (portal)
  | POST /player/pairing     |                               |
  |------------------------->| creates session, code         |
  |<-- 201 pairingId, code, pollingToken, expiresAt          |
  | shows the code on screen |                               |
  | GET /player/pairing/:id  |                               |
  |------------------------->|  200 {status:"pending"}       |
  |                          |<-- POST /api/displays/:id/claim {code}
  |                          |    atomic claim, old player revoked
  | GET /player/pairing/:id  |                               |
  |------------------------->| creates the registration, stores the token hash
  |<-- 200 {status:"claimed", deviceToken, registrationId, orgId, display}
  | GET again -> {status:"consumed"}                         |
```

### `POST /player/pairing`

No body, no credential. Response `201` (`PairingCreateResponseSchema`):

```json
{ "pairingId": "uuid", "code": "K7M2QX4D", "pollingToken": "43 chars",
  "expiresAt": "2026-11-14T06:47:00.000Z", "expiresInSeconds": 600, "pollIntervalMs": 2000 }
```

- `expiresAt` is server time. A player must **not** compare it with its own clock: a device whose clock runs ten minutes fast would treat every fresh code as expired. Count down from `expiresInSeconds`, measured from when the response arrived, and let the poll answer (`expired`, `consumed`, `404`) decide that a code is gone. The browser player gives up on its own only when its local deadline has passed by 30 s and the server cannot be reached. (`expiresInSeconds` was added on 2026-11-14 after a review found that a fast clock prevented pairing.)

- The code is 8 symbols from `23456789ABCDEFGHJKMNPQRSTVWXYZ`, chosen with a CSPRNG. Show it as `K7M2-QX4D` (`formatPairingCode`).
- Limit: 10 pairing sessions per client address per 10 minutes (stored as a keyed hash of the address, never the address). Over the limit: `429 rate_limited` with `Retry-After`.
- A code alone gives nothing: claiming needs a signed-in operator, and collecting the credential needs the polling token, which never leaves the player.
- A request that waits longer than the server's lock timeout (5 s) for a lock is answered `503 service_unavailable` with `Retry-After: 2`, as an operator's change is, and stores nothing; ask again (section 10). Until 2026-11-29 it answered `500 internal_error`.

### `GET /player/pairing/:id`

`Authorization: Bearer <pollingToken>`. Poll every `pollIntervalMs`.

| Response | Meaning | Player action |
|---|---|---|
| `200 {"status":"pending","expiresAt"}` | Not claimed yet | Keep polling |
| `200 {"status":"claimed", deviceToken, registrationId, orgId, display:{id,name,canvas,contentRect}}` | Claimed. **Returned exactly once.** | Store the token, registration id, org id and display; start syncing |
| `200 {"status":"consumed"}` | The token was already handed out; or the claim ended before this collection: it was cancelled between this poll and the collection, or the member who claimed the code has since been removed from the organisation or had their sessions ended (removal, a lower role, sign out everywhere), which a later return of that member does not undo | If the collection response was lost, the player has no token. Show a fresh code and ask the operator to pair the same screen again. |
| `200 {"status":"expired"}` | The code expired unclaimed, or its claim was cancelled before the player collected it (a newer code was claimed for the display, or the operator revoked the display's player) | Start a new pairing |
| `404 not_found` | Unknown id, wrong polling token, missing header, or locked session. Deliberately indistinguishable. | Start a new pairing |

A poll that waits longer than the server's lock timeout (5 s) for a lock, in the read or in the collection, is answered `503 service_unavailable` with `Retry-After: 2` and changes nothing: no wrong attempt is counted and no credential is issued, so the next poll answers as this one would have (until 2026-11-29 it answered `500 internal_error`). A collection whose `COMMIT` went unconfirmed still answers `500 internal_error` (section 10).

Five wrong polling tokens lock a session permanently. Five wrong codes by one operator within 10 minutes block that operator's claims (`429 pairing_locked` on the portal side).

Before the code is checked, the claim needs the organisation's licences (`docs/licence-phase-1-build-spec.md` section 6.2): an organisation in try-out or whose licences have ended gets `409 licence_required`, and one whose screens in use (live players, and claims no player has collected yet) already fill its licences gets `409 licence_limit_reached`. Neither uses a wrong-code attempt, so the code stays claimable and the player keeps polling `pending`. A screen that already uses a licence (it has a live player, or a claim no player has collected yet) adds none, so while the organisation is active it can always get a new player, at its limit and over it (a licence ended while more screens were connected). An organisation at or over its limit cannot connect a screen that uses no licence yet, until its screens in use leave room for one more; over the limit the refusal names both numbers. Each refusal is audited as `pairing.claim` with result `denied` and its reason; an unknown display, or another organisation's, still answers `404` first.

Claiming a display that already has a player revokes the previous registration (reason `replaced`). It also cancels every earlier claim of that display that no player has collected yet, and so does revoking the display's player: only the newest claim can complete, and completing never replaces an active registration.

## 4. Registration lifecycle

```
(none) --pairing completed--> active --operator revoke--------> revoked (operator)
                                 |-----screen deleted---------> revoked (operator)
                                 |-----new player paired------> revoked (replaced)
                                 |-----DELETE /player/registration--> revoked (player_reset)
```

Deleting a screen in the portal (`DELETE /api/displays/:id`, CMS-41) revokes its registration with reason `operator` and cancels its claimed pairings in the same transaction; to the player it is an operator revoke, and needs no change there. Revocation is permanent. A revoked or unknown device token gets `401 device_revoked` on every credentialed route; a missing or malformed header gets `401 unauthenticated`. Failed lookups are counted per client address: after 30 in 10 minutes, credentialed requests from that address get `429 rate_limited` (with `Retry-After`) without a database lookup, unless they carry a credential the server verified recently. Real players behind one address are therefore not blocked by an attacker sharing it, but a player paired during such a block must wait. Signed media URLs issued earlier stop working at the same moment (`401 device_revoked`), because the registration is looked up on every media request.

The revocation window (D8). Revocation applies to every request whose credential or signed-URL lookup starts after the revocation commits. A request already past that lookup finishes its one transaction, with no overall limit (up to 5 s to get a database connection, then up to 15 s per statement), and a media response already started may run to the request timeout. No lock closes this window: what a device writes is untrusted telemetry that authorises no operator action (control B14). One side effect is closed: a heartbeat's write takes effect only while its registration is still active (the rule "Registration still active" under the heartbeat), so a late report from a replaced player never hides the new player's. `apps/api/test/revocation-window.integration.test.ts` tests both.

Revocation stops **future** server access. It cannot erase a device that is offline; that device keeps playing what it has cached until it next contacts the server, sees `401`, and must then stop and clear its cache.

### `DELETE /player/registration`

Player-initiated reset. `Authorization: Bearer <deviceToken>`. Response `204`. The registration is revoked with reason `player_reset`. A reset that waits longer than the server's lock timeout (5 s) for its registration's row, held by another change to that registration, or for the organisation's screen licence lock, held by a pairing claim in the portal (section 3), is answered `503 service_unavailable` with `Retry-After: 2` and revokes nothing; retry it as any 5xx (section 10). The player should call this before deleting its local state when it is online; when offline it clears locally and the operator revokes from the portal. "Reset this player", on the screen a revoked player shows, asks a second time before it does this; on a device whose image has touch, or has not said whether it has, it takes a mouse only, never a finger (`docs/wayfinding-kiosk-design.md` K10). (This route is not in `ROUTES` of `packages/contracts`.)

A player that is paired to a display of another organisation must first delete every cached asset and all state of the previous registration. Cache names must include the organisation id and registration id from the `claimed` response.

### Player phases

The browser player is in one phase at a time, and an event either moves it along an arrow below or is refused and changes nothing. The chart is generated from the player's transition table (`apps/player-web/src/core/machine.ts`); `npm run check:docs` fails when the two differ, and `npm run check:docs -- --write` writes it again. A player starts in `booting`. It holds a credential and talks to the credentialed routes only in `idle`, `playing` and `faulted`. `REVOKED` is the answer `401` to any player call; `resetting` reloads the page into `booting`.

<!-- player-state-chart:start (generated from the transition table in apps/player-web/src/core/machine.ts by `npm run check:docs -- --write`; do not edit by hand) -->

```mermaid
stateDiagram-v2
    booting --> standby: LEADERSHIP_WAITING
    booting --> unpaired: NO_REGISTRATION
    booting --> idle: REGISTRATION_LOADED
    booting --> revoked: REVOKED_REGISTRATION_LOADED
    standby --> standby: LEADERSHIP_WAITING
    standby --> unpaired: NO_REGISTRATION
    standby --> idle: REGISTRATION_LOADED
    standby --> revoked: REVOKED_REGISTRATION_LOADED
    unpaired --> pairing: PAIRING_CODE_ISSUED
    unpaired --> resetting: RESET_REQUESTED
    pairing --> pairing: PAIRING_CODE_ISSUED
    pairing --> unpaired: PAIRING_LOST
    pairing --> idle: PAIRED
    pairing --> resetting: RESET_REQUESTED
    idle --> playing: ITEM_STARTED
    idle --> idle: NO_CONTENT
    idle --> faulted: PLAYBACK_FAILED
    idle --> revoked: REVOKED
    idle --> resetting: RESET_REQUESTED
    playing --> playing: ITEM_STARTED
    playing --> idle: NO_CONTENT
    playing --> faulted: PLAYBACK_FAILED
    playing --> revoked: REVOKED
    playing --> resetting: RESET_REQUESTED
    faulted --> playing: ITEM_STARTED
    faulted --> idle: NO_CONTENT
    faulted --> faulted: PLAYBACK_FAILED
    faulted --> revoked: REVOKED
    faulted --> resetting: RESET_REQUESTED
    revoked --> revoked: REVOKED
    revoked --> resetting: RESET_REQUESTED
    resetting
```

<!-- player-state-chart:end -->

## 5. Manifest

### `GET /player/manifest`

`Authorization: Bearer <deviceToken>`, optional `If-None-Match`.

| Response | Meaning |
|---|---|
| `204` | Nothing is published to this display |
| `200 {"manifest": Manifest}` with `ETag: "<publicationId>"` | The current (desired) publication, of version 1 to 8 (below) |
| `304` with the same `ETag` | `If-None-Match` named the current publication |
| `401` | Credential revoked or invalid |

ETag rules: the ETag is the publication id in double quotes (`manifestEtag`). `If-None-Match` may carry one value or a comma-separated list; weak validators (`W/"..."`) are accepted. A publication never changes, so the same ETag always means byte-identical content. A new publish produces a new id and therefore a new ETag.

### Holding manifest

Added 2026-12-23 (`docs/licence-email-phase-design.md` sections 6 and 8), within version 1: no new version. Built by the licence e-mail phase and not yet live: nothing is held in production before the mail provider review (RES-114).

While a screen is held (its organisation's licence ended, or the screen is parked, and the notice period passed), the route answers 200 with a version 3 holding manifest of one `app` item of type `text` in place of the stored publication. With nothing published it answers 204, as before, held or not.

- Its `publicationId` is a version 8 UUID worked out from the screen and the content, not a publication.
- The stored publication is untouched, and is answered again once the screen is no longer held.
- The player removes no media file while a holding manifest is its active version (`collectGarbage`, `apps/player-web/src/core/staging.ts`; added 2026-12-24), so after the hold the player takes the stored publication at its next poll, checks that every file decodes, and downloads only what is missing. A player that does not read the stored publication's version refuses it as before the hold, but its last content is now the holding slate: it stays there until it reads that version or something it can read is pushed. While the player stays registered there are two exceptions. A new publication that does not fit or cannot be stored (`quota_exceeded`, or a `storage_error`, unless the device's supervisor could not be reached or answered 503): every file goes that neither it nor the screen uses. This includes a call to the supervisor that times out and a supervisor that restarts between two parts of a download; the files that went are downloaded again if the old content returns first. A file of the publication that was stored before the attempt and does not open or decode: it goes, once for each file until a publication becomes active or the page restarts. The next attempt downloads what is missing. A reset, a revocation or a new pairing removes every file, as always. Players from `player-web/0.3.0` to `player-web/0.11.0`, or up to `player-device/0.11.0`, remove the files when the holding manifest becomes active, and download them again (section 9).
- The player takes it as any new publication (section 7, step 3): an image, an app or a web page on air gives way at once; a video on air finishes first.

`ManifestV1` (`ManifestV1Schema`):

```json
{
  "schemaVersion": 1,
  "publicationId": "uuid",
  "displayId": "uuid",
  "createdAt": "2026-11-14T06:37:12.345Z",
  "canvas": { "width": 1920, "height": 320 },
  "contentRect": { "x": 64, "y": 0, "width": 1792, "height": 320 },
  "muted": true,
  "assets": [
    { "assetId": "uuid", "mediaType": "image/jpeg", "kind": "image", "bytes": 7320,
      "sha256": "64 hex", "durationMs": 5000, "fit": "cover", "width": 640, "height": 360 }
  ]
}
```

- `assets` is the ordered play list. The same `assetId` may appear more than once; it then has identical `bytes`, `sha256` and `mediaType`.
- `durationMs` is the time on screen. For video it is the natural duration measured at validation.
- `fit` is already resolved (`contain` or `cover`); the display's default was applied at publish time.
- `contentRect` null means the whole canvas. Content is drawn only inside the rectangle; the rest of the frame stays black. A non-null `contentRect` also decides how the canvas meets the window: when the rectangle fits, the player draws the canvas at scale 1 from the window's top-left instead of scaling it to fit (CMS-87; `apps/player-web/README.md`, Renderer).
- `muted` is always `true` and says nothing about a screen's sound. A player keeps every video silent until the `sound` field of a version 4 heartbeat reply (section 8) allows sound, and then follows the latest such reply, within the limits named there.
- The manifest contains no URLs. A player must reject a manifest whose `schemaVersion` it does not know (`parseManifest` distinguishes "unsupported version" from "malformed") and keep playing the previous version.

### Manifest v2 (stage B, slice 1)

`ManifestV2Schema` is the v1 document with `schemaVersion: 2` and these fields added. Every field is required; none has a default.

| Field | Meaning |
|---|---|
| `timeZone` | The IANA zone of the screen's site, for example `Australia/Melbourne`. The contract only checks its length (1 to 64); the server checks the zone when it builds the manifest. |
| `transition` | `cut` or `fade`. Fade is 500 ms and only from one image to the next image; the first item and anything with a video cut. |
| `shuffle` | `true` plays every item once per round in a new order each round. |
| `rotation` | `0`, `90`, `180` or `270`, clockwise. The canvas keeps its size; the player turns the picture. |
| `workingHours` | `null` (always on) or 7 entries, index 0 = Monday. Each is `null` (closed all day) or `{start, end}` as `HH:mm`, with `start < end`; `24:00` is the only way to say midnight at the end of a day. At least one day is open. |
| `assets[].availableFrom`, `assets[].availableUntil` | `null` or a wall-clock `YYYY-MM-DDTHH:mm` (year 1000 or later) in `timeZone`. From is inclusive, until is exclusive; when both are set, from is before until. |

`assets` stays a flat top-level list with `assetId`, and `activeItemIndex` in the heartbeat stays an index into `assets`, also under shuffle.

Time rules (required player behaviour, `apps/player-web/src/core/time-rules.ts`):

- Rules are evaluated with the player's clock corrected by the server: offset = `serverTime` of the last heartbeat reply minus the local clock.
- The local wall clock in `timeZone` decides. Outside working hours (the day is `null`, or the time is not `start <= time < end`) nothing is shown: the stage is black, no slate, and the player reports `state: idle` with `activePublicationId: null`.
- Inside working hours an item plays when `availableFrom <= now < availableUntil` (a `null` side is no limit).
- Fail open: when the corrected clock is more than 5 minutes before the publication's `createdAt`, or the browser does not know `timeZone`, every item plays. A screen never goes blank because of a dead real-time clock or an old time zone database.
- Rules are checked at item boundaries, so an item may run past an edge by up to its own length. An edge inside the repeated hour of a daylight-saving fall-back is ambiguous.
- When at least one item is playable but every playable item fails, the player reports a playback fault as in v1; a window cannot hide a broken publication behind "nothing is due".

The portal shows a screen whose player holds the desired publication, is idle and shows nothing as `standing_by` ("Standing by"), in the in-sync group.

### Manifest v3 (stage B, slice 2: built-in apps)

`ManifestV3Schema` is the v2 document with `schemaVersion: 3`, and `assets` may also hold app items. It keeps every v2 field (`timeZone`, `transition`, `shuffle`, `rotation`, `workingHours`, and the windows on media items). The server writes v3 only when at least one item is an app.

An app item (`ManifestAppItemV3Schema`, strict, no `assetId`):

```json
{ "kind": "app", "appId": "uuid", "durationMs": 10000,
  "content": { "type": "clock", "settings": { "hourCycle": "12", "showSeconds": false,
    "textColour": "#ffffff", "backgroundColour": "#000000" } } }
```

- `content` is a copy of the app's settings at publish time (`ManifestAppContentV3Schema`), not a reference: editing or deleting the app later does not change a publication. Every field is required. The six types below have flat settings of strings and booleans; a directory's (v7) also hold numbers and arrays.
- Types: `clock` (`hourCycle` `12` or `24`, `showSeconds`), `date` (`format` `long`, `short` or `numeric`), `countdown` (`target` as wall-clock `YYYY-MM-DDTHH:mm` in `timeZone`, `label`, `finishedText`, `showSeconds`), `ticker` (`text`, `speed` `slow`, `medium` or `fast`), `qr` (`content`, `caption`), `text` (`heading`, `body`). Every type has `textColour` and `backgroundColour` as lower-case `#rrggbb`. v3 to v6 take these six types only (`ManifestAppItemV3Schema`); v7 adds `directory` (CMS-142, `DirectorySettingsSchema` in `packages/contracts/src/directory.ts`: `title`, up to three `columns` of `kind` `text` or `arrow` with a `header`, `rows` as arrays of string cells, one per column, `sort`, five more colours, `rowSlots`, `textSize` and `pageSeconds`).
- App items have no availability window and are never named in `POST /player/media-urls`; repeated-`assetId` and window checks apply to media items only. `activeItemIndex` stays an index into `assets`, apps included.
- A publication of apps only stages with no download and activates without calling `/player/media-urls`.

Required player behaviour (`player-web/0.3.0`, `apps/player-web/src/ui/presenter.ts`, drawn by `packages/app-render`):

- The player draws the app itself. Nothing is fetched; operator text is set with `textContent` only, styles through CSSOM, motion through the Web Animations API.
- An app is shown for `durationMs` like an image, obeys working hours, and always cuts (fade stays image to image). An app that cannot be drawn within 15 s is a `playback_error` item failure, counted like any other.
- Clock, Date and Countdown use the server-corrected clock (as for the time rules) in `timeZone`; an unknown zone falls back to the device zone. After a reload without a network the device clock is used, or the last good time the player stored when the device clock is behind it (`apps/player-web/src/core/clock.ts`).
- Countdown: the remaining time is the difference of two instants, so a daylight-saving change in between is handled. At zero it shows `finishedText` for good (no count-up) and drops its label. A target inside the skipped or repeated daylight-saving hour may be off by an hour.
- Ticker: one line at 0.6 of the box height (at most 0.25 of its width) scrolls right to left at 2, 3 or 4.5 character heights per second (slow, medium, fast), measured in canvas pixels, so rotation does not change it. With `prefers-reduced-motion: reduce` the text stands still and wraps.
- QR code: error correction M, black modules on white with a 4-module quiet zone whatever the colours. A box at least 1.6 times as wide as high puts the caption beside the code; otherwise it goes below.
- Text sizes are fitted to the app's own box, with a readability floor of 1/12 of its short side. Text that does not fit at that floor first has its over-long words broken anywhere, then shrinks to at most 1/24 of the short side; only text that does not fit even then is clipped (frontend review round 2, FCU-02). Single lines (clock, date, the countdown value, the QR caption, the Text heading) wrap only when they would overflow at that floor. Locale is `en-AU`.

### Manifest v4 (stage B, slice 3: schedules)

`ManifestV4Schema` is the v3 document with `schemaVersion: 4` and one added field, `schedule`. It keeps every v3 field. The server writes v4 only when the screen has a schedule assigned in which at least one event uses a playlist other than the schedule's default playlist (section 9).

The fields that differ from v3 (every other v3 field is present as before; here `assets` holds five items, the default playlist's three and then the event playlist's two):

```json
{
  "schemaVersion": 4,
  "transition": "cut",
  "shuffle": false,
  "schedule": {
    "playlists": [
      { "count": 3, "transition": "cut", "shuffle": false },
      { "count": 2, "transition": "fade", "shuffle": true }
    ],
    "events": [
      { "playlist": 1, "days": [true, true, true, true, true, false, false], "start": "11:30", "end": "14:00" }
    ]
  }
}
```

- `assets` stays one flat list. `schedule.playlists` cuts it into consecutive slices: the first `count` items are playlist 0, the next `count` items are playlist 1, and so on. The counts add up to `assets.length`. Playlist 0 is the **default playlist**; a playlist that several events use appears once. There are 1 to 51 playlists; the server only writes the block with two or more.
- Each playlist carries its own `transition` and `shuffle`. The top-level `transition` and `shuffle` equal those of playlist 0.
- `schedule.events` (1 to 50) are weekly events **in priority order**. `playlist` is an index into `schedule.playlists` and may be 0. `days` has 7 entries, index 0 = Monday, at least one `true`; a day is the day on which the event **starts**. `start` and `end` are `HH:mm`; `start` is never `24:00`, `end` is never `00:00` (`24:00` is the only way to say midnight at the end) and the two differ.
- An event covers a moment as `eventCovers` in `packages/contracts/src/schedule.ts` says: with `end` after `start`, on a ticked day while `start <= time < end`; with `end` before `start` it runs past midnight, so it covers a ticked day from `start` and the following day before `end`. `00:00` to `24:00` is the whole day.
- The manifest holds no playlist id, no schedule id and no slice start. `activeItemIndex` in the heartbeat stays the index into the flat `assets`, counted across all playlists, default playlist first. `POST /player/media-urls` and the media route cover the media of every playlist.

Required player behaviour (`player-web/0.4.0`, `apps/player-web/src/core/time-rules.ts` and `core/playback.ts`). All of it is decided on the player, from the server-corrected clock in `timeZone`; nothing is fetched at a change of playlist.

Which items may play at a moment, in this order:

1. (v1 only: every item.)
2. Fail open: when the corrected clock is more than 5 minutes before `createdAt`, or the browser does not know `timeZone`, every item of the **default playlist** plays, windows ignored. Playlists are never mixed.
3. Outside working hours nothing plays. Working hours outrank the schedule.
4. The events are checked from the top. Each covering event's playlist is a candidate, in order, each playlist once, and the default playlist is the last candidate. The first candidate that has an item to show now plays: an item of that playlist inside its availability window (apps always count). So a higher event whose playlist has nothing to show at that moment lets the next covering event play, and the default playlist plays only when no covering event has anything.
5. No candidate has anything: nothing is due, as in v2.

At any moment every item on air comes from one playlist.

- **Change of playlist.** A playlist starts at its first item (or a new shuffle round) each time it comes on, and its own `transition` decides how its items are shown. There is no resume at the interrupted item. A change of playlist is not a change of publication: nothing is downloaded and `activePublicationId` does not change.
- **Moment of change.** For v4 the hold of an image or an app is checked at every wall-clock minute and ends early when the item may no longer be shown, so images and apps change on the minute, at an event edge and also at a working-hours or window edge. A video is never cut: it finishes first. For v1 to v3 nothing changes: rules are checked at item boundaries.
- **A broken event playlist.** When every playable item of an event's playlist fails in a row, that playlist is skipped and the next candidate plays (rule 4); each failure is reported as `playback_error` as usual, the last good item stays on screen meanwhile, and the player does not report a playback fault. The skipped playlist is tried again after five minutes while its event still covers the moment, at the next item boundary at which the playlist on air is not part-way through a run of failures; the skip ends when the event ends, so the playlist is tried afresh the next time its event comes on. Only the default playlist failing completely is the playback fault of v2 (`playerState: error`).
- **Daylight saving.** The rule is the wall clock, as for working hours: an event wholly inside the skipped hour does not play that day, one that starts inside it starts when the clock resumes, and in the repeated hour an event edge applies twice.
- A clock that is wrong but not behind the publication picks the wrong event with no signal to the server. The diagnostics overlay of the browser player shows what the events ask for at its corrected clock ("Schedule picks").

### Manifest v5 (stage B, slice 4: layouts)

`ManifestV5Schema` is the v3 document with `schemaVersion: 5` and one added field, `zones`. It keeps every v3 field and has no `schedule`. The server writes v5 exactly when the screen has a layout assigned (section 9).

The fields that differ from v3 (here `assets` holds four items, the main zone's three and then the band's one):

```json
{
  "schemaVersion": 5,
  "transition": "cut",
  "shuffle": false,
  "zones": [
    { "rect": { "x": 0, "y": 0, "width": 1920, "height": 918 }, "count": 3, "transition": "cut", "shuffle": false },
    { "rect": { "x": 0, "y": 918, "width": 1920, "height": 162 }, "count": 1, "transition": "cut", "shuffle": false }
  ]
}
```

- `assets` stays one flat list. `zones` cuts it into consecutive runs: the first `count` items are zone 0, the next `count` items are zone 1, and so on. The counts add up to `assets.length`. There are 2 to 4 zones. Zone 0 is the **main zone**; the top-level `transition` and `shuffle` equal its own.
- `rect` is in canvas pixels, already resolved by the server for this screen, at least 16 px each way, inside the content rectangle (the whole canvas when there is none). Zones never overlap; touching is allowed. Anything outside every zone is black.
- A playlist used by two zones is sent twice, once in each run.
- The manifest holds no layout id or name. `activeItemIndex` in the heartbeat is the main zone's item, and its index into the flat `assets` (the main zone's run starts at 0). `POST /player/media-urls` and the media route cover the media of every zone.

Required player behaviour (`player-web/0.5.0`, `apps/player-web/src/core/zones.ts`, `ui/stage.ts`):

- Each zone plays on its own, as a v3 publication of its own run (`manifestZones` in `packages/contracts/src/manifest.ts` builds one v3 view per zone with the zone's rectangle as its content rectangle). So every v3 rule applies inside each zone: availability windows, working hours, transition, shuffle, failures and item-boundary checks.
- The main zone speaks for the screen: the playback phase, `activePublicationId`, `activeItemIndex`, the waiting and fault slates. A band zone whose items all fail goes black and is tried again after 30 seconds; its failures are reported as `playback_error` as usual, and the player does not report a playback fault for it.
- A change of publication reaches the main zone at its next item. At that moment zones that the new publication no longer has stop (a video in them is cut), the other zones take the new publication at their own next item (a still or an app ends at once, a video finishes first), and new zones start. For up to one video length the old and the new geometry can share the screen. When the new publication has another canvas size or rotation, a zone still on the old one is hidden instead until it takes the new publication, since its rectangle is in the old canvas's pixels (LYX-01). An activation ends the main zone's idle wait or a still's or an app's hold and wakes the other zones with it, also one of the publication already playing (a repair), so a zone waiting to retry after its items failed tries again at once (LYX-02). An item of a newly activated publication that a zone already shows is not cut by that activation. A video is never cut: while the main zone plays one, the other zones are woken only when the activation repairs the publication they play, and a new publication reaches them when the main zone adopts it after the video.
- The whole canvas (rotation, scale, letterbox) follows the main zone's publication.

### Manifest v6 (CMS-18: web pages)

Designed in `docs/portal-v2/stage-c-web-pages.md` section 4.1 (DEC-49) and built in contracts (CMS-18 step 1, `ManifestV6Schema` in `packages/contracts/src/manifest.ts`). `player-web/0.8.0` reads it in a Chrome tab (build step 4); the Linux device reads it from release 0.9.0 (below); the server writes it from build step 6.

`ManifestV6Schema` is the v3 document with `schemaVersion: 6`, optionally with v4's `schedule` or v5's `zones` (never both; absent, not null, when there is neither), and one more item kind, `web`. Every v3, v4 and v5 rule holds for the shape the document has. The server writes v6 exactly when an item of the publication is a web item; every other screen keeps getting v1 to v5 (section 9).

`ManifestV7Schema` is the v6 document with `schemaVersion: 7` and one more item kind, `wayfinding`: a map the screen draws (`packages/contracts/src/wayfinding-screen.ts`; `docs/wayfinding-plan.md` section 6.5). The item names its map by the published version's id, its size and its SHA-256 (`map`), the place the screen stands at (`hereRef`), the direction its viewer faces (`facingDegrees`), the directory's categories and the address its code says (`code`, or null). It carries no route and no walking time: the screen works those out from the map. The server writes it exactly when an item of the publication is a map (wayfinding step 3.1) or a directory and nothing in it needs v8 (section 9), and pins the map's published version at that push: a later publish of the map changes nothing on the screen until the next push. Which players read it, and what they do with a map, is under "Which player reads v7" below (wayfinding step 3.3).

**`touch`, optional** (CMS-118; `docs/wayfinding-kiosk-design.md` section 12.2, decided by Michael on 23 December 2026). A wayfinding item may carry one more object, `touch`, of three whole numbers: `idleSeconds`, from 30 to 180, is the time without a touch before the screen warns that it will start again; the warning's own 20 seconds are added to it. `panelDiagonalMm`, from 250 to 3000, is the panel's diagonal in millimetres, or null when none was given; a player given null takes no touch unless it can read the size itself. `panelLowerEdgeMm`, from 0 to 2000, is the height of the panel's lower edge above the floor in millimetres, or null when none was given; the first version of the touch kiosk may leave it unused. All three are there when the object is, and nothing else is taken. The server writes it exactly when the Wayfinding app's touch setting is on (step 4.4); it then always gives the diagonal, and null for a height nobody typed. Without the object the map takes no touch, and the item is what it was before the object existed. A push refuses a publication that holds a map with the object and any web page (`wayfinding_touch_with_web`), and neither refuses nor warns for a player that has no visitor's session. A player that has no visitor's session reads the object and ignores it: the screen is the same with it and without it. It could be added to v7 because no released player read v7 yet; once a player that reads v7 is released, v7 is frozen, as the version rule in section 9 says. One player already reads v7 without the object, the browser player on the test site: a tab left open there refuses a manifest that has one, and keeps its content, until its page is reloaded.

```json
{
  "kind": "web",
  "appId": "5b0c…",
  "url": "https://dashboard.example.com/board?id=7",
  "pageWidthPx": 1920,
  "durationMs": 60000,
  "fallback": { "assetId": "9e1f…", "mediaType": "image/jpeg", "bytes": 182044, "sha256": "…", "fit": "contain", "width": 1920, "height": 1080 },
  "availableFrom": null,
  "availableUntil": null
}
```

- `url` is the canonical `href` of a public `https` address with a host name, at most 2,048 characters, which the API judged with the shared validator (`checkWebAddress`, `packages/contracts/src/web-page.ts`; the rules of the design's section 2.2). A player reads it back under the same rules without TINNOX's own domains, which it does not know, and with the reserved `.test` domain allowed for the end-to-end stack. **The address is a secret:** a player never sends it anywhere: not in a heartbeat error message, a play record or a log line.
- `pageWidthPx` (320 to 3840) is the width the page is laid out at before it is scaled to its box.
- `fallback` is the image shown for the item's time when the page cannot be shown, or null (the item is then skipped). It carries what a media item carries for its download and check, so `POST /player/media-urls` covers it and the player verifies it as any asset (`manifestItemFiles`); a repeated `assetId` must carry the same bytes, `sha256` and `mediaType` as everywhere else in the document.
- `durationMs` is the image item's limit, up to 24 hours. The availability window is a media item's.
- `isMediaItem` is true for image and video items only, so a player built before v6 never takes a web item for media.
- A web item that cannot be shown fails as `playback_error`, with a fixed message that names the item's place in the list its loop plays and never the address (`the web page was not ready in time (item 2)`); there is no new heartbeat code. With a fallback image the item does not fail: the image shows for the item's time.
- A play record is written for a web item only when the page was shown: its frame's `load` event fired, or the device's web window answered `showing`. A turn that showed the fallback image, or nothing under an emergency message, writes none. The player cannot see inside a page, so "shown" is not "loaded as intended" (RES-130).
- **Which player reads v6.** `player-web/0.8.0` in a Chrome tab reads, stores and shows v6: every web item in a sandboxed frame of the player page. The Linux device's player of 0.8.0 reports v6 as `manifest_unsupported_version`: a stored record that may hold v6 is a new stored format, which takes two releases (`docs/linux-player-update-design.md` 7.3). 0.8.0's supervisor reads such a record and does not write one; release 0.9.0 writes it, and its player (`player-device/0.9.0`) reads v6 (`DEVICE_STORED_MANIFEST_VERSION`, `packages/player-state/src/records.ts`). A device takes 0.9.0 only after it has run 0.8.0, and goes back from it to no release before 0.8.0. On the device a web item is then shown in a second browser window or in a frame, or not at all, by what the device's image has (`docs/portal-v2/stage-c-web-pages.md` sections 3 and 9.4).
- An emergency message removes every web item first, and none is prepared or shown while one is active (section 10's rules are unchanged).

What a player does with v7 (wayfinding step 3.3, `docs/wayfinding-plan.md` section 14.22):

- **Which player reads v7.** A Chrome-tab player reads, stores and shows v7 from `player-web/0.10.0`. The Linux device takes v7 in two releases, because a stored record or a stored file that may hold it is a new stored format (stored-state level 3, `docs/linux-player-update-design.md` 7.3). The first, 0.10.0, reads level 3 and still writes level 2: its supervisor reads a stored record of v7 and a stored map, stores neither, and its player still reports v7 as `manifest_unsupported_version` and keeps its content (`DEVICE_STORED_MANIFEST_VERSION` 6). The second, 0.11.0, writes level 3: its supervisor stores both and its player takes v7 (`DEVICE_STORED_MANIFEST_VERSION` 7). A device takes 0.11.0 only after it has run 0.10.0, and goes back from it to 0.10.0 and no release before it.
- **The map is a file of the publication.** The player asks for its address with the publication's other files (`POST /player/media-urls`, by `map.assetId`), downloads it from the same origin by the same route as a media file (section 6), and checks its byte count and SHA-256 before anything uses it (D14): an answer that runs past `map.bytes` is stopped (`size_mismatch`), one that ends short is tried again and then `size_mismatch`, other bytes are `integrity_mismatch`, and a document that is not JSON is `decode_failed` and removed, each reported as a bad media file is, by code and asset id. The map's route answers a `Range` request with the whole document, which the player takes from the start. The map is kept with the publication's media, counted in the room an update needs, played offline and after a restart, and removed when no active or staging publication names it, but not while a holding manifest is active (section 5). On the device it is a file of the supervisor's store (`<sha256>.json`), read by the page whole into memory through the asset interface, never as a blob and never at a media element's address.
- **Drawing.** The player reads the stored document back, checks its size (at most 8 MiB, `maxDocumentBytes`) and SHA-256 again, parses it, makes it ready once per map and item settings (`prepareWayfindingKioskV2`, `packages/domain`, of which a map without touch shows the resting view; not at each turn, page or resize) and draws it (`renderWayfinding`, `packages/app-render`). A map that cannot be read or shown draws "This map cannot be shown." for the item's time: the turn neither fails nor ends early, and the loop and the other zones go on.
- **The code** is drawn as a QR code and nothing else: the player never opens or fetches it and never puts it, or the link's token in it, in a log line, a heartbeat, a play record or an error message.
- **A visitor's touches** (step 4.2, `docs/wayfinding-kiosk-design.md`; `docs/wayfinding-plan.md` section 14.36). A map whose item has `touch` takes touches where all of section 6.3 of that note holds: the map can be shown and is the only item of its playlist, the panel's size is known, the zone is large enough and low enough for controls a finger can use, and, on the Linux device, the image says it has the feature `touch-1` (the supervisor's answer for web pages carries it). Until it has first said yes, a device whose supervisor has not answered within one second shows the resting map for that turn, and asks again at the next. In a Chrome tab no image is asked. A visitor's session changes nothing in this protocol: **no request, heartbeat field, play record, stored value, log line or error text says that one happened, what was typed or what was chosen**, and none is sent sooner or later because of one. One thing beside it is not settled: on a touch image the page tells its own supervisor whether it has the focus, which a first touch after a start of the browser may change, and the supervisor's own log then has that time (`docs/wayfinding-plan.md` sections 14.37 and 14.38); it is sent nowhere. A turn of the loop that shows the same map with the same settings keeps the drawing and the session, and each turn still writes its own play record. A new publication that changes the map, its settings or its place on the panel, an emergency message, a hidden page and a lost store each end the session at once. A fault in a session ends it, and the resting map shows; the one trace is a heartbeat error `internal_error` with the fixed message "a touch session on a map ended with a fault; the map shows again", with no publication or asset named, at most once an hour, sent with the next ordinary heartbeat.
- **Play records.** A map that was drawn is recorded as its Wayfinding app (`app_id`), as an app and a web page are; its plain state stands in for it and writes none, as a web page's fallback image writes none (section 13).
- **A Directory app** (CMS-142) is drawn by the same release as any built-in app (`renderApp`); no server writes one while `DIRECTORY_APPS_ENABLED` is off.

### Manifest v8 (CMS-199: dates on schedule events; CMS-200: the look of a text app)

Designed in `docs/portal-v2/schedule-event-dates.md` and built in contracts (`ManifestV8Schema` in `packages/contracts/src/manifest.ts`). An editor gives an event its dates in the schedule editor, and a Text app its look in the app editor, while the environment's setting for v8 is on (section 9).

`ManifestV8Schema` is the v7 document with `schemaVersion: 8` and two changes:

- **Dates.** Every event of `schedule` has two more fields, always both: `startDate` and `endDate`, the first and the last day on which the event may start, as `YYYY-MM-DD` in the manifest's `timeZone`, or null for no limit. Both days are included, and the last is not before the first.
- **App settings.** An `app` item takes the types and settings of `AppContentSchema` as it is now. Versions 3 to 7 keep the settings they were released with: v3 to v6 `ManifestAppItemV3Schema`, v7 `ManifestAppItemV7Schema`. What v8 adds is the look of a `text` app: three optional fields, each left out when nothing was chosen, one set for the heading and the message.

  | Field | Values | Left out |
  |---|---|---|
  | `textSize` | `small`, `medium`, `large` | The size is fitted to the text |
  | `textWeight` | `normal` | Bold |
  | `textAlign` | `left`, `right` | Centred |

  A text app with none of them is drawn as in v3 to v7. With a `textSize`, the message is the square root of the box's area (inside its padding) divided by 18, 12.5 or 9, and the heading 1.6 times that; text that does not fit at its size shrinks by the rules of v3. `left` and `right` are the sides of the screen, whatever the script. `docs/portal-v2/stage-b.md` (Text) has the reasons.

```json
{ "playlist": 1, "days": [true, true, true, true, true, true, true], "start": "20:00", "end": "02:00", "startDate": "2026-12-31", "endDate": "2026-12-31" }
```

```json
{ "type": "text", "settings": { "heading": "Lift closed", "body": "Use lift 3", "textColour": "#ffffff", "backgroundColour": "#000000", "textSize": "medium", "textAlign": "left" } }
```

An event covers a moment as in v4, and the day on which it **started** must also lie within its dates. So the event above plays from 20:00 on 31 December to 02:00 on 1 January, once. Its dates are compared as calendar days on the site's wall clock, so a change to or from daylight saving moves neither. `eventCovers` is the one rule for v4 to v8: an event of v4 to v7 has no dates and is read as having none. Everything else of v4 holds, the moment of change included: with no network, a still or an app changes on the minute at which a dated event first starts or last ends, which is midnight only for an event that starts at 00:00 or ends at 24:00.

**Which player reads v8.** A Chrome-tab player reads, stores and shows it (`PLAYER_MANIFEST_VERSION` is 9 since CMS-203, so it also reads v9: v8 with layouts in the schedule, see Manifest v9 below. No server writes v9 while `MANIFEST_V9_ENABLED` is off, and the Linux device refuses it). The Linux device does not yet: it reports v8 as `manifest_unsupported_version` and keeps its content (`DEVICE_STORED_MANIFEST_VERSION` is 7). It learns v8 in two releases, as stored-state level 4 (`docs/linux-player-update-design.md` 7.3), and the first of them waited until everything that joins v8 was in it (section 4 of the design). With the look of a text app it is: a further field is v9. A Chrome tab opened before the release that brought that look reads the dates, but refuses a document that uses the look as malformed, and keeps its content, until its page is reloaded.

The limits of v4's clock weigh more with dates. A clock that is wrong but not behind the publication is believed, so an event that is over can play again, or one that is due can be missed, with no signal to the server. A device with no clock battery that restarts without a network starts at the last time it saw, until the network is back.

### Manifest v9 (CMS-203: layouts in schedules)

Designed in `docs/portal-v2/schedule-layouts.md` and built in contracts (`ManifestV9Schema` in `packages/contracts/src/manifest.ts`). `ManifestV9Schema` is the v8 document with `schemaVersion: 9` and a wider `schedule` block. An event of the schedule may show a layout instead of a playlist. Nothing else changes: the items are v8's.

The `schedule` block of a screen of 1920 by 1080 (here `assets` holds nine items: three for the default playlist, two for each zone of the layout and two for the second event's playlist):

```json
"schedule": {
  "playlists": [
    { "count": 3, "transition": "cut", "shuffle": false },
    { "count": 2, "transition": "cut", "shuffle": false },
    { "count": 2, "transition": "cut", "shuffle": false },
    { "count": 2, "transition": "cut", "shuffle": false }
  ],
  "layouts": [
    { "zones": [
      { "rect": { "x": 0, "y": 0, "width": 1920, "height": 900 }, "playlist": 1 },
      { "rect": { "x": 0, "y": 900, "width": 1920, "height": 180 }, "playlist": 2 }
    ] }
  ],
  "events": [
    { "layout": 0, "days": [true, true, true, true, true, false, false], "start": "09:00", "end": "17:00", "startDate": null, "endDate": null },
    { "playlist": 3, "days": [false, false, false, false, false, true, true], "start": "12:00", "end": "13:00", "startDate": null, "endDate": null }
  ]
}
```

- `schedule.playlists` are the slices of `assets`, as in v4, each playlist once. A playlist that two zones or two events use is sent once. Slice 0 is what the screen falls back to: the default playlist, or the main zone of the default layout.
- `schedule.layouts` lists each layout once. A layout has 2 to 4 `zones`, and zone 0 is the **main zone**. A zone has a `rect` in canvas pixels and a `playlist`, an index into `schedule.playlists`. The key is absent when the schedule names no layout.
- An event has `playlist` or `layout`, never both and never neither. The other key is absent, not null.
- `defaultLayout` is an optional index into `schedule.layouts`. Without it, slice 0 fills the screen when no event wins. **No server writes it yet:** the default of a schedule is still a playlist, and a default that is a layout comes in a later pull request.
- The schema also checks: every index is in range; a zone lies inside the content rectangle and the zones of one layout do not overlap; with `defaultLayout`, the main zone of that layout plays slice 0; every layout is named by an event or by `defaultLayout`, and every slice is slice 0 or is named by an event or a zone, so a screen downloads no file it can never show. There are at most 51 layouts and 204 slices.
- The document holds no layout id, layout name, zone name or schedule id. A v9 document has a `schedule` or top-level `zones`, never both.

**When the server writes it.** Only when the schedule block it sends names a layout. A schedule that can only ever show one scene (one playlist on the whole screen, or one layout) is sent as that scene, with no schedule block. Scenes are counted, not playlists: a default playlist and an event with a layout whose zones all play that playlist are two scenes.

**Which player reads v9.** A Chrome-tab player reads, stores and shows it (`PLAYER_MANIFEST_VERSION` is 9). The Linux device does not yet: it reports v9 as `manifest_unsupported_version` and keeps its content (`DEVICE_STORED_MANIFEST_VERSION` is 7). It needs a release that reads v9 and then a release that writes it (section 3.8 of the design). No server writes v9 while `MANIFEST_V9_ENABLED` is off (section 9).

**What plays when.** Events are checked from the top. The first one that covers the moment and has something to show wins, and its playlist or its layout fills the screen. Otherwise the default does. For a layout, "has something to show" is judged on its **main zone** only: when the main zone has nothing, the event is passed over, even when another zone could show something. When every item of the main zone's playlist fails, that scene is passed over for five minutes; the default is never passed over. When every item of another zone's playlist fails, that zone goes empty and the rest of the layout plays on. Outside working hours every zone stops on the minute.

Required behaviour at a change of scene:

- The main zone decides the moment for the whole screen. A still, an app or a web page in the main zone ends on the minute. A video in the main zone is never cut: the change waits for its end.
- The main zone prepares its first item of the new scene while the old scene stays on the screen. When that item is shown, the old other zones are removed, the main zone takes its new box, and then the new other zones start at their first item. A video in another zone is cut. When the first item of the new scene is an app, a web page or a map, the main zone's box takes its new rectangle while the item loads.
- When that item cannot be shown, the old scene stays whole and the player tries the next item of the new scene.
- When the old and the new scene are the same layout, or the same playlist on the whole screen, nothing restarts. When only the main zone's playlist is the same, it goes on at its next item in its new box.
- At most two web pages are alive at any moment. While the main zone prepares a web page of the new scene, a zone of the old scene that plays web pages keeps the page it shows and starts no new one.

Play records name the flat index and the zone the item was shown in (section 13).

## 6. Media download

### `POST /player/media-urls`

`Authorization: Bearer <deviceToken>`. Body (`MediaUrlsRequestSchema`): `{ "publicationId": "uuid", "assetIds": ["uuid", ...] }` (1 to 500 ids).

Response `200` (`MediaUrlsResponseSchema`): `{ "publicationId", "urls": [{ "assetId", "url", "expiresAt" }] }`, one entry per distinct asset id.

`404 not_found` when the publication is not the **current** publication of this display, or when any asset is not part of it. A player that gets `404` here fetches the manifest again. A player can therefore never obtain URLs for another display's content, even inside its own organisation.

An asset id is a media item's `assetId`, a web item's `fallback.assetId`, or a wayfinding item's `map.assetId` (manifest v7): the id of the map version the publication pinned. A Wayfinding app's own id is no file.

### Signed URL format

```
<API_PUBLIC_ORIGIN>/player/media/<assetId>?pub=<publicationId>&reg=<registrationId>&exp=<unix seconds>&sig=<43 chars>
```

`sig` is base64url of `HMAC-SHA256(MEDIA_URL_HMAC_SECRET, "tinnox-media-url-v1\n" + reg + "\n" + pub + "\n" + assetId + "\n" + exp)`. Query parameters are exactly `pub`, `reg`, `exp`, `sig` (`MediaUrlQuerySchema`); any other parameter makes the URL invalid.

Treat the URL as a secret for its lifetime. Never log it, never put it in a heartbeat error message.

### `GET /player/media/:assetId`

No `Authorization` header is needed; the signature is the authorisation, so a service worker or a media element can fetch it. The server checks, in this order:

1. shape of the path and query, then the signature in constant time: `403 url_signature_invalid`;
2. expiry against the server clock: `403 url_expired` (request new URLs);
3. the registration named by `reg` is still active: `401 device_revoked`;
4. the asset belongs to publication `pub`, and `pub` belongs to the display of that registration: `404 not_found`.

Response: `200` with the bytes, or `206` for a single `Range: bytes=a-b`, `a-` or `-n` request (`416 range_not_satisfiable` with `Content-Range: bytes */<size>` otherwise; multi-range requests get the whole object). Headers: `Content-Type` (`image/jpeg`, `image/png` or `video/mp4`, from validation, never from the upload), `Content-Length`, `Accept-Ranges: bytes`, `ETag: "<sha256>"`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline; filename="tinnox-<assetId>.<ext>"`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-site`. `If-None-Match` with the ETag gives `304`. `HEAD` is supported and reports the real `Content-Length` (it reported 0 before 2026-11-14).

For a wayfinding item's map (manifest v7) the answer is the map's public document, the bytes whose size and SHA-256 the manifest carries: `200` with `Content-Type: application/json`, `Content-Length`, `ETag: "<sha256>"`, `Cache-Control: private, max-age=31536000, immutable`, `Accept-Ranges: none`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox` `Content-Disposition: attachment; filename="tinnox-map-<assetId>.json"` and `Cross-Origin-Resource-Policy: same-site`. The whole document in one answer (at most 8 MiB): a `Range` request is answered with all of it. `If-None-Match` with the ETag answers `304`. The four checks above are the same, so only the screen whose publication names that version downloads it, and only its public part exists to download.

Rate limit: 900 file downloads (requests to this route) per minute per client address, so all screens behind one internet address share them. Over the limit: `429 rate_limited` with `Retry-After`.

The bytes behind an asset id never change. Media that an operator deletes from the library stays downloadable for as long as a publication references it. A map version stays downloadable in the same way after its map is withdrawn, deleted or published again.

## 7. Update and cache activation (required player behaviour)

The server cannot enforce this; it is the contract a v1 player implements (D14).

1. Poll `GET /player/manifest` with `If-None-Match` (suggested: with every heartbeat, and at once when a heartbeat response shows a different `desiredPublicationId`).
2. On a new manifest, **stage** it: request URLs, download every distinct asset into a staging set, and for each asset check that the byte count equals `bytes` and the SHA-256 equals `sha256`. Probe that the media decodes, and that a map's document (manifest v7) parses as JSON.
3. Only when every asset is verified, commit the new publication as the active version in one local transaction, and switch at the next item boundary.
4. On any failure (network, `size_mismatch`, `integrity_mismatch`, `quota_exceeded`, `unsupported_media`, `decode_failed`) keep the previous version playing, report the error in the next heartbeat, and retry later. Never show a partial version.
5. Garbage-collect only assets referenced by neither the active nor the staging version.
6. With no network, keep playing the active version from cache and keep increasing `seq`; report when the connection returns.

State as the server sees it (`display_delivery`):

```
desired      set by publish only
downloaded   last publication the player reported as fully downloaded and verified
active       publication and item index the player reported as rendering
staging      {publicationId, phase: downloading|verifying|ready|failed, assetsDone, assetsTotal} or null
```

## 8. Heartbeat

### `POST /player/heartbeat`

`Authorization: Bearer <deviceToken>`. Body `HeartbeatV1Schema`:

```json
{
  "schemaVersion": 1,
  "seq": 42,
  "sentAt": "2026-11-14T06:40:00.000Z",
  "displayId": "uuid",
  "downloadedPublicationId": "uuid or null",
  "activePublicationId": "uuid or null",
  "activeItemIndex": 1,
  "playerState": "idle | playing | error",
  "staging": null,
  "errors": [
    { "code": "integrity_mismatch", "message": "short text", "at": "2026-11-14T06:39:58.000Z",
      "publicationId": "uuid or null", "assetId": "uuid or null" }
  ],
  "player": { "version": "build id", "storagePersisted": true, "online": true }
}
```

Response `200` (`HeartbeatResponseSchema`):

```json
{ "accepted": true, "ignoredReason": null, "desiredPublicationId": "uuid or null",
  "serverTime": "2026-11-14T06:40:00.120Z", "nextHeartbeatInMs": 15000 }
```

Rules:

- **Sequence.** `seq` must increase with every report of one registration (persist it locally, so it survives a reload). A report whose `seq` is not greater than the stored one is answered `200 {"accepted": false, "ignoredReason": "stale_seq"}` and changes nothing but the record of runs (version 3, below). A delayed or replayed report therefore cannot overwrite newer state. The check and the update run under one row lock, so concurrent reports cannot interleave.
- **New registration, new sequence.** The stored sequence belongs to the registration that produced it. A newly paired player starts again from any number.
- **Registration still active.** A report is stored only while the credential's registration is still the active one at the moment of the write. A request whose credential was accepted, and whose registration was revoked before its write (an operator revoke, a reset, a new player paired to the display), is still answered `200` by the sequence rule above, but stores nothing and is not kept as history; the next request gets `401 device_revoked`. A late report from a replaced player therefore never replaces the new player's report.
- **Display.** `displayId` must be the display of the credential: otherwise `403 forbidden`.
- **Publications.** Every publication id named anywhere in the report (downloaded, active, staging, errors) must be a publication of that display: otherwise `409 conflict`. **A version 8 id that is no publication is taken as a holding id and stored as none.** A publication of another display of the same organisation is refused too.
- **Holding screen.** `desiredPublicationId` is the holding id while the screen is held and has something published (section 5, Holding manifest), unless a fault keeps the server from judging the hold: the report is then answered as if the screen were not held.
- **Shape.** Schema violations (unknown fields, `playing` without an active publication, `activePublicationId` and `activeItemIndex` not both set, `assetsDone > assetsTotal`, more than 10 errors, messages over 300 characters): `400 validation_failed`.
- **Rejected reports change nothing** and are not stored.
- **Lock wait.** A report that waits longer than the server's lock timeout (5 s) for the display's row, held by another report or a publish to that display, is answered `503 service_unavailable` with `Retry-After: 2`, as an operator's change is, and changes nothing; retry it as any 5xx (section 10).
- `errors` is the most recent problems, newest first, replaced as a whole by each accepted report. Messages must not contain URLs or tokens.
- Send every `nextHeartbeatInMs` (default 15 s). The portal marks a display stale when the last **accepted** report is older than 60 s (`LIMIT_HEARTBEAT_STALE_AFTER_SECONDS`), measured on the server clock at the time the status is read. Nothing stores an "online" flag. Raw reports are kept as diagnostic history only when accepted, at most one per display per 10 s, for `LIMIT_HEARTBEAT_LOG_RETENTION_HOURS` (default 24); ignored reports (stale `seq`) are not stored.
- Rate limit: 120 reports per minute per credential.

### Heartbeat version 2 (CMS-14: emergency messages)

Status, 2026-12-06: the schemas are in `packages/contracts` (`HeartbeatV2Schema`, `HeartbeatResponseV2Schema`, `packages/contracts/src/player.ts`; the message, `packages/contracts/src/emergency.ts`). The API accepts version 2 (build step 4 of `docs/portal-v2/stage-c-emergency.md`; `apps/api/src/routes/player.ts`, `apps/api/src/player-emergency.ts`), and `player-web/0.6.0` sends it (step 5, `apps/player-web/README.md`, "Emergency messages"), falling back to version 1 against an API without it. Versions 3 and 4 are below; the Linux device's telemetry takes a later version.

Body `HeartbeatV2Schema`: version 1 with `"schemaVersion": 2` and one more field, the message the player is drawing at the moment it sends, or `null`:

```json
{ "schemaVersion": 2, "...": "every field of version 1, with its rules", "emergency": { "id": "uuid" } }
```

Response `200` (`HeartbeatResponseV2Schema`): the version 1 reply and `emergency`, the one message this display is to show now, or `null`:

```json
{ "accepted": true, "ignoredReason": null, "desiredPublicationId": "uuid or null",
  "serverTime": "2026-12-06T06:40:00.120Z", "nextHeartbeatInMs": 15000,
  "emergency": { "id": "uuid", "severity": "emergency | warning | notice",
    "content": { "type": "text", "heading": "1 to 60 characters", "body": "0 to 280 characters, at most 2 line feeds" },
    "remainingMs": 3600000 } }
```

Rules:

- **The server answers in the version it was asked in.** A version 1 report gets the version 1 reply, unchanged; `emergency` is never sent to it, because a version 1 player refuses an unknown field and would count the heartbeat as failed.
- **Which version a body is.** Only a body whose `schemaVersion` is the number `2` is read as version 2 and held to `HeartbeatV2Schema`: without `emergency`, or with anything in it but one `id` that is a UUID, it is `400 validation_failed`. The numbers `3` and `4` are versions 3 and 4 (below). Every other body, one with no version or an unknown one included, is read as version 1 and answered as it always was. Every rule of version 1 above (sequence, display, publications, shape, lock wait, rate limit) holds for version 2 unchanged.
- **A server without version 2** answers a version 2 report `400 validation_failed` (version 1 is `schemaVersion: 1` and strict). A player that gets `400` to a version 2 report sends version 1, and asks in version 2 again once an hour (`player-web/0.6.0`; one request an hour, so a stray `400` cannot turn messages off until a restart). The API with version 2 is deployed before a player that sends it is served or released.
- **Which message.** Only a message that targets the credential's display and is active (not cleared, and the server's `now()` before its expiry). Of several, the highest severity, then the newest. Never a message of another display or organisation.
- **Ignored reports too.** A reply to a report ignored for a stale `seq` (`accepted: false`) names the current message all the same, so it never takes a message down by mistake. Its `emergency` field is not looked at and nothing of it is stored.
- **Registration still active.** A message is named only while the credential's registration is still the active one as the message is read and as the report is written. A request whose registration was revoked after its credential was accepted is still answered `200` by the sequence rule, with `"emergency": null`, and stores no acknowledgement; the next request gets `401 device_revoked`.
- **Expiry is the database's clock**, read after the report has its row lock, not the API's clock and not the time the request arrived.
- **A stored message the contract would refuse** (text that breaks a rule of `EmergencyContentSchema`, which the checks of the table cannot all hold) is not sent: it is passed over for the next message in the order above (of the best five), and the server logs an error with its id, once. A reply the player would refuse costs it the publication hint as well.
- **The text rules never loosen within version 2.** The reply embeds the content, and a version 2 player refuses a whole reply whose text breaks a rule it knows; looser text, or another kind of content, is a new heartbeat version.
- **`remainingMs`** is the time left on the server's clock, 1 ms to 24 hours. The player counts it down on a clock the wall clock cannot move, from the moment it sent the heartbeat (`player-web/0.6.0`; earlier than the reply's arrival, so a slow reply ends the message early, never late), and never compares a server time with its own.
- **Showing and taking down.** A reply that names no message, or another one, takes the old one down at once; one that names the same message refreshes the countdown. The countdown reaching zero takes it down, with or without a network. A heartbeat with no valid reply (a timeout, a 5xx, a 429, a refused report) changes nothing: the message stays until its countdown ends, so an offline screen cannot learn of a clear and shows a cleared message until its expiry, at most 24 hours.
- **Nothing is stored on the device.** After any restart the player shows no message until a reply names one. `401 device_revoked` clears it with everything else.
- **Drawing.** Text only, set with `textContent` and styled through CSSOM, fitted at the largest size that fits and shrunk below the usual floors only when the text does not fit there (`EMERGENCY_FIT`), on a layer above every zone and slate, in the phases that send heartbeats (`idle`, `playing`, `faulted`), outside working hours too. It is not a player phase, and playback carries on underneath. The severity is also a word ("Emergency", "Warning", "Notice"), never colour alone; nothing moves, flashes or plays sound.
- **The acknowledgement** (`emergency` in the report) is stored with the report, and the first time a display names a message the server records when. An id that is not a message targeting this display (an id never issued, a message for other screens, another organisation's: all three get the same answer) is stored as none and changes nothing else (a cleared or expired message that targets it still counts until 10 minutes after its expiry: the player may name it once more after it ended, and a cleared one stays on an offline screen until its expiry): the report is accepted and answered as usual, never refused, because a refused heartbeat gets no reply and a player with no reply keeps its message. It is the player's word, not proof of what the panel shows: the portal says "reported showing".

### Heartbeat version 3 (copied players)

Body `HeartbeatV3Schema` (`packages/contracts/src/player.ts`): version 2 with `"schemaVersion": 3` and one more field, `run`, a UUID. The API accepts it from the release with migration 0040, and `player-web/0.13.0` and `player-device/0.13.0`, whose page is the same code, send it; later releases send version 4. Design: `docs/licence-copied-players-design.md` section 6.

```json
{ "schemaVersion": 3, "...": "every field of version 2, with its rules", "run": "uuid" }
```

Response `200`: the version 2 reply, unchanged.

Rules:

- **The run** is a random id the page draws once, when it starts. It is the same in every report of that page and different after a reload. The player keeps it in memory only: it never stores it, logs it or sends it on another route.
- **What it is for.** Two copies of one player share a credential, so their runs take turns. A run that comes back after another one has reported is a return, and ten returns within ten minutes are taken as a sign of copies. TINNOX staff are told; the reply says nothing of it and the player does nothing about it.
- **Without `run`**, or with one that is not a UUID, a version 3 report is `400 validation_failed`. Reports of version 1 and 2 have no run, and all of them count together as one run, "none".
- **Which reports count.** Every report that passed every check that can refuse it, one ignored for a stale `seq` included. An ignored report changes nothing else, and its answer is unchanged. A refused report does not count, nor does one whose registration was revoked before the write.
- **A new registration** starts with no runs.
- **A server without version 3** answers a version 3 report `400 validation_failed`. The player then sends version 2, and version 1 if that is refused too, and asks in version 3 again once an hour. The API with version 3 is deployed before a player that sends it is served or released.
- Every other rule of versions 1 and 2 above holds unchanged.

### Heartbeat version 4 (the sound of a screen)

Body `HeartbeatV4Schema` (`packages/contracts/src/player.ts`): version 3 with `"schemaVersion": 4` and one more field, `sound`, what the player says of its own sound. The API accepts it from the release with migration 0042, and `player-web/0.14.0` and `player-device/0.14.0`, whose page is the same code, send it. Design: `docs/sound-on-screens-design.md` sections 2 and 3 (CMS-242, DEC-59).

```json
{ "schemaVersion": 4, "...": "every field of version 3, with its rules", "sound": "on | muted | blocked" }
```

Response `200` (`HeartbeatResponseV4Schema`): the version 2 reply and `sound`, the screen's setting, never `null`:

```json
{ "...": "every field of the version 2 reply", "sound": { "muted": false, "volume": 50 } }
```

Rules:

- **The setting.** `muted` and `volume` (0 to 100) are the screen's, as an operator last saved them, whatever is published to it. `volume` keeps its value while `muted` is `true`. 100 is the file's own level.
- **What the player does with it** (required of the player). Its videos follow the latest version 4 reply, also in the middle of a video. Until the first such reply after a start they are silent. The next rule limits this. A heartbeat with no valid reply changes nothing: the last setting stays. A player whose reports are no longer accepted in version 4 goes silent, because it could not be muted.
- **Silent whatever `sound` says** (required of the player). Every video is silent while an emergency message is active, whether or not the message can be drawn, and behind the full-screen fault screen. Sound comes back when that ends. The server does not apply this: its reply carries the setting beside the message. Of a layout, one zone is heard: the main zone, or the first zone in order whose list holds a video if the main zone's list holds none (sections 4 and 5 of the design).
- **The report.** `on`: the setting has sound on, and the browser has not refused it so far. A message or the fault screen does not change the word. `muted`: the setting is muted, or its volume is 0, or no setting has arrived yet. `blocked`: the setting has sound on, and the browser refused the last try, or the device's image cannot play sound. It is the player's word: it does not say that anybody hears the screen. Without `sound`, or with any other value, a version 4 report is `400 validation_failed`.
- **Ignored reports too.** A reply to a report ignored for a stale `seq` (`accepted: false`) carries the setting all the same. Otherwise a mute would never reach one of two copied players. What such a report says of its sound is not stored.
- **Registration still active.** A report whose registration was revoked before its write (as in version 1) is answered `"sound": { "muted": true, "volume": 0 }`, whatever the setting is, and nothing of it is stored; the next request gets `401 device_revoked`.
- **Read under the row lock.** A report that waited for the display's row is answered with the setting as it is after the wait.
- **Only version 4 gets it.** Reports of versions 1 to 3 are answered exactly as before: those players refuse an unknown field.
- **A server without version 4** answers a version 4 report `400 validation_failed`. The player then sends version 3, and 2 and 1 if those are refused too, is silent, and asks in version 4 again once an hour. The API with version 4 is deployed before a player that sends it is served or released.
- Every other rule of versions 1 to 3 above holds unchanged; `run` counts as in version 3.

What the portal derives (`GET /api/displays/:id/status`, `DeliveryStatusViewSchema`): `summary` is `unpaired`, `nothing_published`, `awaiting_player`, `stale`, `updating`, `standing_by`, `error` or `in_sync`. `standing_by` means the player holds the desired publication and reports nothing is due to show now (idle, no active publication); it is also reported for a moment between activation and the first item. `reportedSound` is what the player last said of its sound in version 4, or `null` when its last report was of an older version. Reports from a registration that is no longer the active one are not shown as current.

## 9. Capability negotiation

M0 negotiates on the server, at publish time, not with each device.

- Every display has a `route` (only `browser` exists). Each route has a capability profile (`CapabilityProfileSchema`, `packages/delivery`). For the browser route, profile version 4: JPEG, PNG and MP4 with H.264 (8-bit 4:2:0); `contain` and `cover`; up to four regions (the zones of a layout; one without a layout; version 1 had one full-frame region); muted; optional content rectangle; canvas up to 16384 px per side; video up to 3840x2160; assets up to the upload limit; up to 200 items; web pages (`webPages`, CMS-18; version 2 had none); maps (`wayfinding`, CMS-117; version 3 had none). A route without `webPages` is refused a web item at publish (`web_pages_not_enabled`), and a route without `wayfinding` a map (`wayfinding_not_enabled`). `wayfinding` says what the route carries, not which build a screen runs: a player from before the release that draws maps reports `manifest_unsupported_version` and keeps its last content. The device and the Chrome tab share the route, so `webPages` cannot say whether a device's image has the web features; the player falls back where it does not.
- `POST /api/playlists/:id/publish` checks the playlist against the profile of the target display's route. A playlist the route cannot show is refused with `422 publication_rejected` and one readable reason per item (`PUBLISH_REJECTION_CODES`). Nothing unsupported reaches a manifest.
- Before the profile, the organisation's licences (`docs/licence-phase-1-build-spec.md` section 6.3): while it is in try-out or its licences have ended, a publish is refused with `422 publication_rejected`, and a push answers `rejected` for every screen with content assigned, each with the one reason `licence_required` (issue path `playlist`, `schedule` or `layout`) and a failed `publication.create` row, after the screen and the playlist were found (an unknown screen or playlist, or another organisation's, still answers `404`). A repeat with the same `Idempotency-Key` of a publication already made answers as before and makes nothing; a repeat of a refusal is decided again.
- A schedule (stage B, slice 3) is checked the same way when it is pushed: the item total of all its playlists is checked first (over the limit it is the only issue). The server counts the stored item rows before it loads any item, and does not load the items of a schedule or a layout whose rows are over the limit. The answers keep their order: while a setting for layouts or for dates is off, those are judged first (below), then each layout on the screen, then the item total, then each playlist on its own, then the combined list, so the item limit of the profile applies to **all playlists of a schedule together** (`too_many_items`, issue path `schedule`). There is no separate limit for schedules.
- A layout (stage B, slice 4) is checked the same way, after two more steps first. A stored zone set the layout API itself would refuse blocks every screen with the layout: one zone, or more than four (`zone_count_out_of_range`, issue path `layout`; a layout with no zones reads as nothing assigned, because the API finds no main zone before the planner runs), or a zone that overlaps an earlier one (`zone_overlap`, issue path `zones[n]`); the layout API never writes one, but the database does not refuse it (LYX-03). Then its zones are resolved to pixels of the screen's content area, and a zone under 16 px either way blocks that screen alone (`zone_too_small`, issue path `zones[n]`); other screens with the layout are pushed. Then the item total of all its zones (`too_many_items`, issue path `layout`), each zone's playlist on its own (`zones[n].playlist`, `zones[n].items[k]`), and the combined list (path `layout`). A playlist used by two zones counts twice.
- Last, the built manifest's size, measured by the database before the insert as `publication_manifest_shape` measures it (`pg_column_size`, at most 1 MiB; CMS-142). Over it, a publish is refused with `422 publication_rejected`, and a push answers `rejected`, each with the one reason `manifest_too_large` (issue path `playlist`, `schedule` or `layout`) and a failed `publication.create` row. The push plan judges it too, for every screen a push would act on (the database measures only a manifest that a bound worked out from its text cannot clear), so such a screen shows as `blocked` with that issue, not as pending.
- A directory (CMS-142) needs manifest version 7, which a player reads only from release 0.10.0 (on the Linux device from 0.11.0, the second of its two releases of stored-state level 3; section 5), so an environment setting, `DIRECTORY_APPS_ENABLED`, gates it. While it is off, a publish of content that holds one is refused with `422 publication_rejected`, and a push answers `rejected`, each with one reason `directory_not_enabled` for each directory item and a failed `publication.create` row; the push plan shows such a screen as `blocked` with that issue.
- What only manifest version 8 carries is gated by one environment setting, `MANIFEST_V8_ENABLED` (CMS-199; `docs/portal-v2/schedule-event-dates.md` section 6), off by default until the environment's players read version 8. While it is off, a schedule that holds no date cannot be given one (`400 validation_failed`, which names each date), and a schedule whose publication would need version 8 because of a date is not sent: a push answers `rejected` with one reason `schedule_dates_not_enabled` for each event that has a date (issue path `events[n]`) and a failed `publication.create` row, and the push plan shows such a screen as `blocked` with those issues. The look of a text app follows the same rule (CMS-200): one that has none cannot be given one (`400 validation_failed`, which names each setting, `content.settings.textSize`), and one that has a look may keep it, change it or lose it. A publish of content that holds a text app with a look is refused with `422 publication_rejected`, and a push answers `rejected`, each with one reason `text_look_not_enabled` for each such item and a failed `publication.create` row; the push plan shows such a screen as `blocked` with those issues. The dates are judged first, before any item.
- A layout in a schedule needs manifest version 9, and is gated by one more environment setting, `MANIFEST_V9_ENABLED` (CMS-203; `docs/portal-v2/schedule-layouts.md` section 5.3), off by default until the environment's players read version 9. It needs `MANIFEST_V8_ENABLED`: the API does not start with version 9 on and version 8 off. While it is off, a schedule that holds no layout cannot be given one (`400 validation_failed`, which names each such event), and a schedule that shows a layout is not sent: a push answers `rejected` with one reason `schedule_layouts_not_enabled` for each event that shows a layout (issue path `events[n]`) and a failed `publication.create` row, and the push plan shows such a screen as `blocked` with those issues. This is judged before the dates.
- A player declares nothing about itself except `player.version` and, from heartbeat version 4, `sound` (section 8). If a device cannot play an asset that the profile allows (for example a browser build without H.264), it reports `unsupported_media` or `decode_failed` in the heartbeat and keeps the previous version. Per-device capability reports are a later addition and would be a new field in a new heartbeat schema version.
- Version handling: `schemaVersion` is explicit in the manifest and the heartbeat. There is no per-player version negotiation. The server writes manifest v9 exactly when the schedule block it publishes names a layout (CMS-203), whatever its items are. Otherwise it writes v8 exactly when an event in that block has a first or a last day (CMS-199) or an item of the publication is a text app with a size, a weight or a side of its own (CMS-200), whatever its other items are. Otherwise it writes v7 exactly when an item of the publication is a map (CMS-117) or a directory (CMS-142), with a layout, a schedule or neither, and with web items or none. Otherwise it writes manifest v6 exactly when an item of the publication is a web item (CMS-18; with a layout, a schedule or neither). Otherwise it writes manifest v5 exactly when the screen has a layout assigned. It writes manifest v4 exactly when the screen's assigned schedule has an event that uses a playlist other than its default; a schedule without such an event (no events, or events that all name the default playlist) is sent as its default playlist, v1 to v3. Otherwise it writes v3 when any item is an app; otherwise v2 when the publication needs it (a transition other than `cut`, shuffle, a rotation other than 0, working hours, or an availability window on any item); otherwise v1. So a screen whose settings did not change keeps getting the same kind of document; removing every app makes the next push v2 or v1 again, and removing the schedule, or its last event that uses another playlist, makes it v1 to v3 again. The ETag stays the publication id; there is no request header, `Vary` or down-conversion.
- A v1 player (before `player-web/0.2.0`) that receives v2 reports `manifest_unsupported_version` and keeps playing its last content. Nothing reloads a running player: it moves to v2 only when its page is reloaded. The portal says so under that error on the screen's Overview tab.
- A player before `player-web/0.3.0` that receives v3 reports `manifest_unsupported_version` and keeps playing its last content, or its waiting slate when it has none; the same Overview hint applies.
- A player before `player-web/0.3.0` refuses the holding manifest and keeps its last content (section 5, Holding manifest). A player from `player-web/0.3.0` to `player-web/0.11.0`, or up to `player-device/0.11.0`, shows it, removes its media files and downloads them again after the hold. Nothing reloads a running player, so reload every browser screen, and update every Linux player, before the first hold.
- A player before `player-web/0.4.0` that receives v4 reports `manifest_unsupported_version` and keeps playing its last content, or its waiting slate when it has none; the same Overview hint applies. Such a player also fetches the manifest again and sends a heartbeat about every 2 seconds until its page is reloaded (read from the 0.3.0 code, not measured): it does not remember a publication it refused, so every heartbeat reply that names it starts another attempt. Both stay under the route limits. Reload every screen before the first push of a schedule with events.
- From `player-web/0.4.0` a player remembers the publication of a manifest it refused (unsupported version or malformed, when the id can be read) and retries it on its update backoff, not after every heartbeat. This is for the next version's rollout; a released 0.3.0 cannot be fixed.
- A player before `player-web/0.5.0` that receives v5 reports `manifest_unsupported_version` and keeps playing its last content, or its waiting slate when it has none; the same Overview hint applies. A 0.4.0 player retries it on its update backoff, not every 2 seconds. Reload every screen before the first layout push.
- Version rule: a new manifest schema version is cut whenever a released player would reject the document. Players parse every version with strict objects, so any new field or item shape needs a new version. v2, v3 and v4 are frozen. v5 is frozen when `player-web/0.5.0` is released, so the next addition is v6: web items (CMS-18, DEC-49, `docs/portal-v2/stage-c-web-pages.md` section 4.1; built in contracts, written by the server from build step 6; section 5, Manifest v6). The addition after that is v7: wayfinding items (CMS-117, `docs/wayfinding-plan.md` section 6.5), which shipped first, so by the same rule dated events take the version after it, v8 (CMS-199), with the text app's new settings (CMS-200); layouts in schedules, which Michael had put beside them on 21 December 2026, wait for a later version (Michael, 26 December 2026; `docs/portal-v2/schedule-event-dates.md` sections 3 and 9). That version is v9 (CMS-203). v7 also carries the app type `directory` (CMS-142, decision Q7 a of `docs/portal-v2/directory-app-plan.md`): v3 to v6 keep the six app types they were released with, so the server writes v7 exactly when an item is a map or a directory app and nothing needs v8, and the first release that reads v7 draws both. There is no push refusal for an older player (Q8 b): it reports `manifest_unsupported_version` and keeps its last content. A Chrome-tab player reads v7 from `player-web/0.10.0`, a Linux device from 0.11.0, the second of its two releases of stored-state level 3 (section 5, "Which player reads v7"). A player before the release that reads v6 reports `manifest_unsupported_version` and keeps its last content, as for v5; every screen that is to show a web page must be on that release first: `player-web/0.8.0` for a Chrome-tab player, and for a Linux device 0.9.0, which a device may take only once it has run 0.8.0 (the stored-state rule).

**Answers read strictly.** The unit test `packages/contracts/src/wire-pins.test.ts` requires a pin or a reason for exemption for every player route. For each answer a released player or supervisor reads strictly, it compares the contract’s JSON Schema with the pin for that answer and version in `packages/contracts/src/wire-pins/`. Never edit a pin. Even an optional field needs a new version and a new pin, or proof that every released reader tolerates the change. For updates and closures a new fact needs a new path (sections 12 and 14). Only a Zod upgrade that renders unchanged contracts differently may replace pins. Replace them in the upgrade pull request itself, change no contracts and explain the replacement in the body. Include the passing pin test on the parent commit with the previous Zod to show that every contract matched its pin. If the rendering stays the same, update only `pinnedZod` in the test. Review changes to refinements separately because JSON Schema cannot express all of them.

A later LED route (a dedicated player over HDMI, or controller-native playback) gets its own profile and its own `route` id. Nothing in this protocol claims compatibility with any LED controller. Until then the Linux device player of DEC-36 pairs on the `browser` route and sends the heartbeat version of its player release; its version, `player-device/<release>`, tells it apart (`docs/linux-player-build-plan.md` section 2.5).

## 10. Error codes a player must handle

| HTTP | `error.code` | Where | Player action |
|---|---|---|---|
| 400 | `validation_failed`, `bad_request` | any | Bug in the player or a corrupted request; log it, do not retry unchanged (`bad_request` can also come with a framework 4xx such as 406) |
| 401 | `unauthenticated` | credentialed routes | No or malformed credential; pair |
| 401 | `device_revoked` | credentialed routes, media | Stop syncing, clear cache and registration, show the pairing screen |
| 403 | `forbidden` | heartbeat | The report names another display; local state is corrupt, reset |
| 403 | `url_signature_invalid` | media | Request new URLs |
| 403 | `url_expired` | media | Request new URLs |
| 404 | `not_found` | pairing poll | Start a new pairing |
| 404 | `not_found` | media-urls, media | The publication was superseded; fetch the manifest |
| 404 | `not_found` | update | No update is offered to this display; stay on the running release |
| 409 | `conflict` | heartbeat | The report names an unknown publication; drop that local state. A version 8 id that is no publication is taken as a holding id and stored as none, so it is not refused |
| 413 | `payload_too_large` | heartbeat | Shorten the error list |
| 413 | `payload_too_large` | play records | Halve the batch and send again |
| 416 | `range_not_satisfiable` | media | Restart the download from byte 0 |
| 429 | `rate_limited` | any | Wait for `Retry-After`, then continue |
| 5xx | `internal_error`, `service_unavailable`, `commit_outcome_unknown` | any | Keep playing from cache; retry with backoff (`commit_outcome_unknown` answers only a POST or DELETE, never a GET (a GET answers `internal_error` whatever it did, including `GET /player/pairing/{id}`, which writes) or `POST /player/media-urls` (a read-only transaction, which answers `internal_error`). The write may have been applied, and a repeat is harmless: the browser player takes a new, higher `seq` for every heartbeat attempt, so a repeated heartbeat is a newer report and is accepted (a repeat that reuses the same `seq` is ignored as `stale_seq`); a repeated `POST /player/pairing` starts a new pairing session; and `DELETE /player/registration` is sent once, as best effort, and the browser player ignores the answer and resets locally, so it never repeats it. A client that does repeat it gets `401 device_revoked` if the first attempt was applied) |

`Retry-After` is delay-seconds or an HTTP-date (RFC 9110). The browser player waits at least
that long and at least its ordinary backoff. A value above 10 minutes is read as 10 minutes
(the longest window this API sends); a missing or unreadable header keeps the ordinary backoff.
This also holds when a media download gives up on a 429 (the next update attempt waits for it)
and when a pairing code is about to expire (the code's deadline shortens only the ordinary backoff).
A 5xx answer keeps the backoff even when it also carries `Retry-After`.
Since 2 January 2027 a request that changes state and that PostgreSQL ends as the victim of a
deadlock gets the same `503 service_unavailable` with `Retry-After: 2` as one that waits past the
lock timeout (sections 3, 4 and 8, and `POST /player/plays` of section 13), and stores nothing;
before, it answered `500 internal_error`, as a read still does (card CMS-323).
Since 30 November 2026 the browser player's transport (`PlayerHttpApi`) also keeps the wait for
each route (method and path pattern; every pairing poll is one route, and so is every media file):
after any answer that carries `Retry-After`, the `503` of a lock wait included, no request to that
route starts before that time, whichever part of the player asks, and the other routes are not
held. A request starts at the later of that time and the caller's own backoff.

## 11. What was verified, and how

Run on 2026-11-14 against PostgreSQL 17 and the real application:

- `npm run test:integration -w @tinnox/api` (28 tests): one winner among eight concurrent claims across two organisations and exactly one token among six concurrent polls; lockouts; reset; stale and concurrent heartbeats; rejected reports; staleness from the clock; ETag and 304; signed URL tampering of every field, expiry, cross-display, cross-organisation and revocation; CORS.
- `node apps/api/scripts/live-check.mjs` (105 checks) through a real Keycloak sign-in with TOTP, the real worker container and real JPEG, PNG and H.264 files.

Not verified here: behaviour of a real browser player (owned by `apps/player-web` and the end-to-end tests), long outages, and anything on LED hardware.

## 12. Device software update

Added 6 December 2026 (CMS-67), within version 1: one route and no heartbeat field.

### `GET /player/update`

`Authorization: Bearer <deviceToken>`. Asked by the Linux device's supervisor, not by the page: which release of the device software this display should run (`docs/linux-player-update-design.md`, sections 9 and 14.3). The browser player never asks.

| Response | Meaning |
|---|---|
| `200 {"product", "target": {"sequence", "manifestSha256"} or null, "keysetVersion"}` (`PlayerUpdatePointerSchema`) | TINNOX staff assigned the display to a channel. `target` is the pinned release, else the one the channel offers; null when neither offers one. `keysetVersion` is the higher of the channel's and that release's |
| `404 not_found` | The display is not assigned: no update is offered |
| `401` | Credential revoked or invalid |

- The answer is `Cache-Control: no-store` with no `Age`, and its `Date` is the device's trusted time; it is the same with or without an `Origin` header.
- **The answer never grows.** Every installed supervisor reads it with the strict schema, so a new fact needs a new path, never a new field.
- Only TINNOX staff write what it reads (DEC-39); nothing on the device or in the portal changes it. It writes no audit row (a read).
- Rate limit: 10 requests per minute per credential.

## 13. Play records

Added 9 December 2026 (CMS-16, `docs/portal-v2/stage-c-playback-report.md`), within version 1: one route and no heartbeat field or version. Status: the schemas are in `packages/contracts/src/playback.ts` (build step 1) and the route is built (step 3, `apps/api/src/player-plays.ts`; integration tests in `apps/api/test/player-plays.integration.test.ts`). `player-web/0.7.0` sends records (step 5, `apps/player-web/README.md`, "Play records"); the route has not yet run against a player (step 7). The API with the route is deployed before a player that sends records is served or released; until then a 0.7.0 player keeps recording in memory. An API without the route answers `404` without CORS headers (an unknown path under `/player` is answered by the API's general not-found handler; its preflight is allowed), so the browser sees a network error and the player retries on its backoff (one request every 2.5 to 5 minutes once full, at most 24 an hour); the one-hour `404` rule applies only to an API that answers `404` with CORS headers. Read at integration on 9 December 2026.

### `POST /player/plays`

`Authorization: Bearer <deviceToken>`. Body `PlayBatchEnvelopeSchema`, at most 32 KiB (`ABSOLUTE.maxPlayBatchBodyBytes`):

```json
{ "schemaVersion": 1, "batchId": "uuid made by the player", "sentAt": "2026-12-08T03:10:00.000Z",
  "lost": 0,
  "records": [ { "publicationId": "uuid", "itemIndex": 3, "zone": 0, "endedAt": "2026-12-08T03:09:41.000Z",
                 "durationMs": 10000, "plays": 1, "end": "completed", "obscured": "none", "clock": "server" } ] }
```

- A record (`PlayRecordSchema`) is one item, in one zone, for 1 to 300 000 ms on screen. `end` is `completed`, `running`, `cut` or `failed`. `plays` counts the passes completed inside the record: a pass is counted at the moment its hold ends (or its video ends by itself), on the record open at that moment, and never again on a later fragment of the same showing. The item stays on screen until the next one is revealed, and a change of `obscured` in that time splits the record, so a record can end `completed` with `plays: 0`. `obscured` is `none`, `emergency`, `slate` or `hidden`; only `none` counts as played. `clock` is `server`, `floor` or `device`. No media id, name or display id: the server reads the item from the publication it stored, and the display is the credential's.
- The envelope is strict, with 1 to 100 records, each a JSON object; breaking it is `400 validation_failed`. Each record is then checked on its own (`splitPlayRecords`): a record that fails, names a publication that is not this display's, an index past its list, a `zone` that is not the run its index lies in (for a v9 schedule with layouts: a zone in which the document places that run in no scene, where a playlist on the whole screen is zone 0), or an `endedAt` more than 8 days before or 5 minutes after the server's receive time, is dropped and counted, and the rest is stored.
- A record is also dropped and counted when it claims more `plays` than fit: more than `durationMs` divided by the item's own duration in the manifest, rounded down, plus one. The window of `endedAt` is judged on the server's clock, and `sentAt` does not move it.
- A play record that names a holding id is dropped and counted.
- `batchId` and the records stay the same at every attempt; `sentAt` is stamped again. `lost` counts records the player dropped from its queue (full at 20 000, or older than 7 days) since its last stored batch.

Reply `200` (`PlayBatchResponseSchema`): `{ "stored": 98, "dropped": 2, "duplicate": false }`. Every `200` tells the player to forget the batch: a repeat of a `batchId` for this display is `duplicate: true` with nothing stored or counted; a registration revoked after its credential was accepted, and a display over 400 000 records in 24 hours, get `stored: 0` with every record of the batch counted in `dropped`. A batch is stored whole or not at all against that limit: one that would pass it stores none of its records.

| Response | Player |
|---|---|
| `200` | Forgets the batch |
| `400 validation_failed` | Drops the batch and notes a local error |
| `413 payload_too_large` | Halves the batch and sends again |
| `401 device_revoked` | Clears everything, as for every route |
| `404` (an API without the route) | Keeps recording; tries again in an hour (`PLAY_ROUTE_MISSING_RETRY_MS`) |
| `429`, `5xx`, timeout, offline | Keeps the batch with the same `batchId`; retries with backoff and `Retry-After` |

- The player sends when 50 records wait or the oldest has waited 60 s, and catches up after an outage at one batch every 5 s at most. Rate limit: 30 requests per minute per credential, counted for this route alone: a player at this limit still sends heartbeats.
- CORS: the `200` and the error replies of this route (`400`, `401`, `413`, `429`) carry `Access-Control-Allow-Origin` for the player's origin, and `Retry-After` is exposed, so a browser player reads each of them (held by test).
- `player-web/0.7.0` also: drops a batch only on `400`; retries every other answer (any other `4xx`, such as a `403` from a proxy, `408` and `429`; `5xx`; a timeout; offline; a `200` that is not a `PlayBatchResponse`) with the same `batchId`, from 5 s doubling to a nominal 5 minutes with 50 to 100 % jitter (one request every 2.5 to 5 minutes once full) and never before a `Retry-After`, until the queue's 7-day limit drops the batch and counts it in `lost`; on `413` keeps the older half under a new `batchId` (the refused one was not stored), puts the rest back and waits on the same backoff, and drops a single record still too large; holds `plays` to the bound above at close; on `pagehide` sends one last batch with `keepalive`.
- A record closed because its zone's loop stopped, or its stage was cleared, keeps its item's end state when the item's own time had ended (a completed pass stays `completed`), and is `cut` otherwise.
- The server stamps its own receive time and keeps `sentAt`; it never rewrites `endedAt`. A row is marked "time uncertain" when `clock` is not `server`, or when `sentAt` and the receive time differ by more than 2 minutes (`isPlayTimeUncertain`).
- Records are telemetry: no audit row. They are kept 93 days from their receive time (`LIMIT_PLAY_RECORD_RETENTION_DAYS`).
- A map (manifest v7) is read from the stored manifest as its Wayfinding app: the record's row names the app (`app_id`), never the map version, the place or the code, and the zone of a v7 manifest with a layout is the run its index lies in, as for v5 and v6 (`apps/api/src/player-plays.ts`). The playback report names it by the app's name, and a deleted one as "Deleted app", as any app row (`apps/api/src/routes/reports.ts`).

## 14. What is closed on a map

Added 30 December 2026 (CMS-168, `docs/wayfinding-kiosk-closures-design.md` sections 3, 4, 5.2 and 8), within version 1: one route, and no manifest or heartbeat field. Staff close paths, lifts, stairs and doors of a map in the portal; this route tells a screen what is closed now, without a push. The route is built (`apps/api/src/player-closures.ts`; integration tests in `apps/api/test/player-closures.integration.test.ts`). Players ask since release 0.15.0, as "What a player does" below says (`apps/player-web/src/core/closures.ts`).

### `GET /player/closures`

`Authorization: Bearer <deviceToken>`. No parameter: the screen is the credential's. Response `200` (`PlayerClosuresResponseSchema`), `Cache-Control: no-store`:

```json
{ "maps": [ { "assetId": "uuid", "kept": true, "paths": ["path-12"], "connectors": ["lift-a"] } ] }
```

- **Which maps.** Every map version in three publications of this display: the one it last reported as playing, the one it last reported as downloaded, and the one it was last pushed. Each version is there once. `assetId` is the map version's id, as in the manifest's `map`: an entry is for that version and for no other. A display with no publication, or with no map, gets `{ "maps": [] }`.
- **What is closed.** `paths` and `connectors` hold the references of all closures of the map that are in force at this moment by the database's clock, each once, in a fixed order. Capitals do not tell two references apart. The same state gives the same bytes. A reference the player's version does not have closes nothing there, and the player must then say that it may not know.
- **`kept`** is true only when this version is the published one of a map that is not deleted, and wayfinding is switched on for the organisation. Staff can close only what is on that version. On any other, a way can be closed on the ground and nobody can say so here, so a player that gets `false` must say that it may not know. What is recorded as closed is sent all the same.
- **A map with nothing closed** is there with two empty lists. **A map that is missing** has no answer. It never means that nothing is closed.
- **A deleted map.** Its closures in force go on to their end. One that had not started when the map was deleted never starts.
- **Size.** The body is at most 1.5 MB (`PLAYER_CLOSURES_MAX_BYTES`; one map can take about 670 KB). A map that does not fit is left out, and only that one: a smaller one after it still goes in. What the display plays is given room first, then what it downloaded, then what it was last pushed.
- **The answer never grows.** Every player since 0.15.0 reads it with the strict schema, so a new fact needs a new path, never a new field.
- **What it never holds:** a reason, a time, the number of closures, a member, a name or note, the map's own id, a publication's id, or a closure that has not started.

| Response | Meaning |
|---|---|
| `200` | The answer above |
| `401` | Credential missing, malformed, revoked or invalid, as for every credentialed route |
| `404` | An API without this route. It has no CORS headers, so a browser player sees a network error (section 13) |
| `429 rate_limited` | More than 20 questions in a minute with this credential, too many invalid credentials from this address, or too many screens asking at this moment. Wait for `Retry-After` |
| `5xx`, timeout, offline | No answer |

- Rate limit: 20 requests per minute per credential, counted for this route alone (`PLAYER_CLOSURES_PER_MINUTE`). One API process also works at no more than four questions at once, two of them for one organisation; one more is answered `429` with `Retry-After: 2`. So screens that all start together get their answers some seconds apart.
- It is a read: no audit row, and nothing about the display changes. The log line has the method and the path, which holds no id.
- An answer that has not changed is sent whole again. There is no `ETag`.

**What a player does.** While its content, shown or being downloaded, holds a map, it does the following. An update that failed counts again when it is tried again. It:

- asks at start; at once when content with a map arrives; when the network comes back or the page is shown again; and otherwise about every 60 seconds, give or take 20 %. One question at a time, and at least 5 seconds from the start of one to the start of the next: what comes up meanwhile makes it ask again after that. A question without an answer after 10 seconds has failed. After a failure, or an answer that lacks the map on the screen, it asks again after about 5 seconds, then at growing distances up to a minute, which begin again at 5 seconds when the network or the page comes back or other content does. `Retry-After` is waited out in full. With an answer other than `429` the browser player waits for it inside the next question (section 10): when the network, the page or other content comes back meanwhile, two questions can then start at the same moment, and a good answer can count as older than it is, never as newer;
- counts everything but a `200` that the schema accepts and that holds the map as no answer for it, never as "nothing is closed";
- goes on without an answer: new content does not wait for one, and the last answer for that map version stays in use, so what was closed stays closed until the next one. On the Linux device the whole last answer of the server outlives a restart of the page, but not an earlier one for a map that it left out: the page's own supervisor keeps it in memory (`packages/player-state/src/closures-route.ts`), for this registration only. An answer that comes back so never counts as the last answer of the next point, however young it is;
- says that it may not know which paths are closed, unless the device reports a network and the last answer for the map on the screen is at most 2 minutes old, has `kept` true and names nothing that this map lacks. So it says so at once without a network, and while a map has no answer yet. The 2 minutes run on a timer that the device's clock cannot move.
