# Portal v2, stage C: emergency messages and takeover (CMS-14 design)

Date: 2026-12-06. Status: **DECIDED** by Michael on 2026-12-06 (section 12; DEC-40 in `docs/decisions-2026-11.md`). Card CMS-14. **Built** (status of 2026-12-07): steps 1 to 7 of section 11 are on main, and step 8, the end-to-end proof (`tests/e2e/20-emergency-journey.spec.ts`), with the latency of section 5.3 now measured. The design text below is as decided on 2026-12-06: every claim about existing code was then read at `origin/main` `3dbba44` and its line numbers checked again after merging `dbd71e0`, and nothing was run; line numbers may have moved since. Written by Fable; reviewed against the code by Opus, whose confirmed findings are folded in.

Sources: the tender requirements matrix, row TR-19 and subtask TR-19.1 (kept outside this repository: one action publishes an emergency or safety message in near real time to chosen screens or groups, overriding the schedule, confirming delivery, then returning to normal content); `docs/yodeck-gap-analysis-2026-11-28.md:112`, `:398`, `:456` and package 3 at `:639-640`; scenario E2E-01, "emergency override is on screen within 5 minutes of publishing; audit shows who did it" (`docs/acceptance-tests.md:157`). Scope rule: the generic core now, shaped to what the tenders describe; client-specific integrations later.

**What it delivers.** A member with the new `emergency.trigger` key writes a short message, picks all screens or some, picks how long, confirms once, and every chosen screen that is reporting covers its content with that message within about 20 seconds. The portal lists, per screen, whether the player has reported showing it. When the message is cleared or runs out, the screens show exactly what they would have shown anyway, because their content was never changed.

**Model in six sentences.** An emergency message is one row with fixed text, a severity, an expiry and its targets; it never touches a publication, an assignment or `desired_publication_id`. A player learns of it in the reply to its heartbeat, which it already sends every 15 seconds, and says in its next heartbeat what it is showing; both need heartbeat version 2. The player draws the message itself, from text only, on a layer above every zone and every slate, while playback carries on underneath. The player takes it down when a reply no longer names it, or when the remaining time the server gave has run out on the player's own timer, whichever comes first. The message is held in memory only, so a player that restarts shows nothing until the server names the message again. A push channel (CMS-38) later only wakes the heartbeat early; it carries no state.

**Not in this build** (named, with the seam each one keeps): an image as the message, and an existing playlist as a takeover (section 1.3); screen groups or tag targeting (section 2); changing a message after it is sent, or extending it (send a new one, clear the old); scheduled or repeating messages; sound; SMS or outside feeds (weather, fire service); TINNOX staff triggering for a customer (section 3); a message that survives a restart of an offline player (decision F).

---

## 1. What an emergency message is

### 1.1 Content: text, drawn by the player

| Field | Rule |
|---|---|
| `severity` | `emergency`, `warning` or `notice`. Fixes the colours and the label word (section 9); the operator chooses no colour. |
| `heading` | 1 to 60 characters, one line. |
| `body` | 0 to 280 characters; line breaks kept. |

The player draws it as it draws the Text app today: nothing is fetched, operator text is set with `textContent` only, styles through CSSOM (`docs/player-protocol-v1.md:237`; `textBlock`, `packages/app-render/src/render.ts:196-218`). So there is nothing that can fail to load, no media URL, no cache and no download between the trigger and the screen. That is the answer to "what does the player show if the content cannot load": in this build the case cannot arise, and when an image is added later (1.3) the text stays mandatory and is what shows until, or instead of, the image.

### 1.2 Full-screen override

- A new element after `#screen` and before `#diagnostics` in `apps/player-web/index.html:21-23`. Stacking there is by document order (no `z-index` in `apps/player-web/src/styles.css`), so it covers the stage with all its zones (`apps/player-web/src/ui/stage.ts:33-43`) and also the opaque slates (`styles.css:123-132`): a screen showing a waiting or fault slate shows the message too.
- Geometry: the content rectangle of the active manifest, with its canvas scale and rotation (`layoutBoxes`, `apps/player-web/src/core/layout-boxes.ts:54-93`), because on an LED sign the content rectangle is the part of the frame a person can see. With no active manifest (nothing published yet): the whole window, not rotated, as the slates are (`apps/player-web/src/ui/screens.ts:19`).
- Playback is not stopped. Items keep changing underneath, new pushes still stage and activate, schedules and zones keep their own time. Removing the layer is the whole "return to normal": the screen shows what it would have shown had there been no message. Nothing is resumed, re-pushed or restored, so there is no wrong content to return to.
- It is **not** a player phase. The phases stay as they are (`apps/player-web/src/core/machine.ts`; chart in `docs/player-protocol-v1.md:115-149`). This matters on the Linux device (section 8).
- Shown in the phases that hold a credential and send heartbeats: `idle`, `playing`, `faulted` (`docs/player-protocol-v1.md:111`). A revoked or unpaired player shows none.
- Outside working hours the stage is black today (`playableIndexes`, `apps/player-web/src/core/time-rules.ts:69-98`). The message shows anyway (decision E). The player cannot switch a panel on; a panel that is powered off stays dark.
- Several active messages for one screen: the player is told one, the highest severity, then the newest.

### 1.3 Later content types, and the seam

The wire object carries `content: { type: 'text', heading, body }`. Later types are new members of that union in a later heartbeat version:

- **Image.** Needs a signed URL outside a publication; today a media URL is tied to the display's current publication (`docs/player-protocol-v1.md:330`). The text stays required and is the fallback.
- **Playlist as takeover** (Yodeck's "screen takeover", gap analysis `:456`). A different mechanism: a temporary publication the player stages beside its active one. It reuses this page's targets, lifetime, permission, audit and status, and none of its renderer. It is a separate card-sized piece of work; decision B.

## 2. Targets

- `scope: 'all'`: every screen of the organisation that is not deleted (`deleted_at IS NULL`, as push filters, `apps/api/src/routes/push.ts:182-183`), decided when each heartbeat is answered, so a screen paired during the emergency is included. It has no target rows.
- `scope: 'screens'`: a list of 1 to 200 display ids, fixed at the trigger (the limit of a push, `maxPushDisplays`, `packages/contracts/src/limits.ts:118`).
- **Groups and tags: the seam.** Screens have tags (`display_tag`, `db/migrations/0005_portal_v2_stage_a.sql:132-145`) and every screen has a site (`db/migrations/0001_schema.sql:80`), but no API selects screens by either, and groups are not built (matrix TR-15, undecided). The trigger request therefore takes display ids only. The portal's picker can filter the list by tag, as the screens list does today (`apps/portal/src/features/displays/list/ScreensList.tsx:355-358`; a site filter would be new work), and send the resulting ids; when groups exist, a group is resolved to ids the same way, in the portal or by a new `scope` value. Nothing in the tables or the player changes for it, because a player only ever asks "is there a message for my display".

## 3. Who may trigger and clear

- **A new key, `emergency.trigger`**, for both sending and clearing. It is reserved today (`packages/contracts/src/session.ts:11-12`; `docs/portal-v2/stage-c.md:51`). **Holders: Admin and Owner only** (decision A). The roles record had suggested "Editors and up define and trigger a message" (`docs/portal-v2/stage-c-roles-decision.md:134`); Michael chose the narrower set, so the key joins the `ADMIN` list of `ROLE_PERMISSIONS` (`packages/domain/src/permissions.ts:26`). An Editor sees an active message and its status, and cannot send or clear one.
- **The condition that goes with it.** Each customer should have at least two Admins, and the people expected to send messages are made Admins. That is a line of the onboarding checklist, not something the product enforces. A per-person grant of the key to an Editor is a possible later card; because the key is separate, it would not change this design.
- Clearing uses the same key and is not limited to the sender: whoever may send may stop any message of the organisation.
- Reading (the list, the banner, per-screen status) is `org.read`: every member, Viewers included, sees that a message is on the screens and who sent it.
- **Confirmation.** One dialog, no typing and no second sign-in: it shows the message as it will look, the number of screens, the names of up to five, and the time it ends, with the button "Show on 12 screens". A fresh sign-in is not asked for: none exists for any action today (residual SCR-24, `docs/security/controls.json:714-719`), and a password prompt is the wrong thing to meet when a building is being evacuated.
- **TINNOX staff cannot trigger for a customer.** The product has no staff access path (`docs/portal-v2/stage-c-roles-decision.md:340-359`: "No hidden staff accounts, ever"; `support.grant` is reserved for H1). This page adds none. A customer who cannot reach the portal cannot send a message; TINNOX's help is over a shared screen, as today. Whether a support grant may ever include this key is H1's decision; recommended no.

## 4. Lifetime

- **Start.** At the commit of the trigger, on the server clock. There is no "start later".
- **Expiry is required.** The sender picks 15 minutes, 1 hour (default), 4 hours or 24 hours; 24 hours is the maximum (decision C). A message for a closure of several days is sent again each day.
- **Clearing** sets `cleared_at`. A cleared or expired message is never shown again and cannot be reopened.
- **Expiry writes nothing.** A message is active while `cleared_at IS NULL AND now() < expires_at`; no job flips a flag, so there is no late job to leave a message up and no state change without an audit row.

**The player's rules** (the server cannot enforce them; they are the contract):

1. Every heartbeat reply names the message for this display, or none, with `remainingMs`, the time left on the server's clock. The player never compares a server timestamp with its own clock: it counts down from the moment it sent the heartbeat that reply answers (as built: so a slow reply can only end the message a round trip early, never late; `apps/player-web/src/core/emergency.ts`), on a timer the wall clock cannot move (`monotonicClock`, `apps/player-web/src/core/timing.ts:10`). This is the lesson of the pairing code (`docs/player-protocol-v1.md:63`).
2. A reply that names no message, or another one, takes the old one down at once. A reply that names the same one refreshes the countdown.
3. The countdown reaching zero takes the message down, with or without a network.
4. **Offline while a message is up:** it stays until the countdown ends (rule 3). Any heartbeat that gets no valid reply counts as offline here: a timeout, a 5xx, a 429, a refused report. The player cannot learn of a clear, so a cleared message can stay on an offline screen until its own expiry, at most 24 hours. This is deliberate: networks fail in real emergencies, and dropping the message when the network drops is the worse fault. It is the reason expiry is required and capped.
5. **After any restart** (page reload, browser restart by the watchdog, device restart, power cut) the player shows no message until a reply names one. The message is not written to the state store. So an offline player that comes back after the expiry cannot show a stale message: it holds none, and the first reply names none. Online, the message is back with the first heartbeat, which the loop sends as soon as it starts (`apps/player-web/src/core/heartbeat.ts:165-175`). The cost is decision F: a player that restarts while offline loses a message that is still current.
6. `401 device_revoked` clears it with everything else (`docs/player-protocol-v1.md:448`).

## 5. Delivery

### 5.1 Why the heartbeat reply, and not the manifest

- A manifest is a publication: it never changes, and its ETag is the publication id (`docs/player-protocol-v1.md:166`). A message inside it would mean a new publication per screen at the trigger and another at the clear, each staged and verified before it activates (`docs/player-protocol-v1.md:359-362`), and a clear would have to rebuild what the screen "should" show. **The manifest version does not change; it stays at 5.**
- The heartbeat already goes out every 15 seconds and already carries a hint from the server (`desiredPublicationId`, `packages/contracts/src/player.ts:186`). Its reply is the cheapest place that exists.

### 5.2 Heartbeat version 2

Both heartbeat schemas are strict, and the player rejects a reply with a field it does not know: `HeartbeatResponseSchema` is `.strict()` (`packages/contracts/src/player.ts:180-190`), a reply that fails it is a failed send (`apps/player-web/src/platform/api.ts:451-453`), and the loop then backs off to 30 to 60 seconds and stops passing on server time and publication hints (`apps/player-web/src/core/heartbeat.ts:177-196`). So the field cannot simply be added. The protocol already says what to do: a new field is a new heartbeat schema version (`docs/player-protocol-v1.md:431`).

- **Request v2** = v1 with `schemaVersion: 2` and `emergency: { "id": "uuid" } | null`, the message on screen at the moment of sending.
- **Reply v2** = the v1 reply and `emergency: null | { id, severity, content: { type: 'text', heading, body }, remainingMs }`.
- **The server answers in the version it was asked in.** A v1 request gets today's v1 reply, byte for byte.
- **A new player against an API without v2** (one rolled back, or a device release ahead of a deploy) would get `400 validation_failed` on every heartbeat, because v1 is `schemaVersion: z.literal(1)` and strict (`packages/contracts/src/player.ts:111-113`). Two rules: the API with v2 is deployed before `0.6.0` is served or released; and a player whose v2 heartbeat is answered `400` sends v1 until its next start.
- **Older players** (`player-web/0.5.0` and before, `apps/player-web/src/release.ts:5`) keep sending v1, keep working, and never show a message. The portal says so per screen ("This player is too old to show messages.", with "Reload the screen" for a browser player and "It needs a player update" for a device), from the heartbeat schema version of the last stored report. Nothing stores that today (`display_delivery`, `db/migrations/0001_schema.sql:321-346`), so step 2 adds the column. Unlike a new manifest version, nothing breaks on a player that was not reloaded; it only misses the feature. The player with v2 is `player-web/0.6.0`.
- The Linux player's plan also reserves "heartbeat version 2" for device telemetry (`docs/linux-player-build-plan.md:101`, `:175`), and the update design runs a static pointer file "until heartbeat version 2" (`docs/linux-player-update-design.md:39`). Decided 2026-12-06: this design takes version 2, and that telemetry becomes version 3; section 8.

`docs/player-protocol-v1.md` has its section for this since step 1 ("Heartbeat version 2"; TR-19.1 asks for it).

### 5.3 Latency, measured and derived

**Measured** on 2026-12-07 by step 8 (`tests/e2e/20-emergency-journey.spec.ts`, test "latency"), on one development machine (macOS, loopback): the real API with its default interval (every answer said `nextHeartbeatInMs` 15 000; the players' regular gaps had a median of 14.9 s and a worst of 16.5 s), production player builds in Chromium, three paired players per message. Three runs of 8 trigger-and-clear rounds each, so 72 samples per row (24 phase points: the three players keep a fixed offset from each other). Each trigger and clear waits a seeded random 0 to 17 s first, so it lands at a random point of the heartbeat cycle. From the moment the trigger's `201` (or the clear's `200`) reached the test, which is after the commit, to the moment `#emergency` changed in the page (a MutationObserver; the paint follows within a frame):

| Case | Median | 90th percentile | Worst | Derived (below) |
|---|---|---|---|---|
| Trigger to on screen | 8.4 s | 13.2 s | 15.5 s | typical about 8 s, worst about 17 s |
| Clear to off screen | 8.0 s | 13.7 s | 15.7 s | the same |
| On screen to the server holding the report that names it (what the portal reads) | 2.0 s | 2.0 s | 2.0 s | about 2 s plus a round trip |
| Player offline at the trigger, from the network coming back to on screen (3 runs) | 4.9 s | | 5.0 s | about 75 s |
| Player restarted offline, from the network coming back to on screen (3 runs) | 3.4 s | | 3.6 s | a few seconds |
| Offline, countdown end against the end the reply gave (3 runs) | 30 ms early | | 32 ms early | at the expiry, up to a round trip early |

The online figures agree with the derivation: the median is about half an interval plus the 2 s report, and no sample went past 16.5 s. One figure disagrees, for the better: a player coming back from an outage showed the message after about 5 s, not about 75 s. The browser's `online` event wakes the heartbeat loop, which then waits only the 5 s floor between failing attempts (`baseMs`, `apps/player-web/src/core/heartbeat.ts`). The test's outage is Playwright's offline mode, which the browser reports; an outage the browser does not notice (a dead upstream link, a captive network) is not measured, and for it the derived figure of about 75 s stands. In the portal journey itself (an Admin's send and clear through the panel, 2 screens, 3 runs) the overlay came on after 6.8 to 12.5 s and went off after 0.7 to 12.9 s. The test asserts only that every sample is under 45 s; the figures are written to `emergency-latency.json` in the run's evidence folder.

**Derived** before the build, from the constants:

| Case | Worst case from commit to on screen | From |
|---|---|---|
| Stage 1, player online and healthy | 16.5 s + one round trip + the draw. Typical about 8 s. | Interval 15 s with a spread of 0.1 (`DEFAULT_HEARTBEAT_TIMINGS`, `apps/player-web/src/core/heartbeat.ts:76-81`; `jitteredInterval`, `apps/player-web/src/core/backoff.ts:40-43`). A call may take up to 15 s before it fails (`JSON_TIMEOUT_MS`, `apps/player-web/src/platform/api.ts:26`). |
| Stage 1, heartbeat failing when the message is sent | About 75 s after the network is back; longer while a `429` hold lasts (at most 10 minutes, `docs/player-protocol-v1.md:462-463`). | A call sent during the outage may hang 15 s, then the backoff maximum of 60 s (`heartbeat.ts:80`). |
| Stage 1, clear | The same figures. | Same reply. |
| Stage 1, the portal sees "showing" | About 2 s after the screen shows it, plus a round trip. | The player reports a change after `minGapMs` 2 s (`heartbeat.ts:79`). |
| Player offline | When it next reports, if the message is still active. | Section 4. |
| Stage 2, push wake-up (CMS-38) | 1 to 2 s; without the channel, the stage 1 figures. | Not designed here. |

E2E-01 asks for 5 minutes; stage 1 meets it about eighteen times over for a reporting screen. A knob exists if a customer needs faster before CMS-38: `LIMIT_HEARTBEAT_INTERVAL_SECONDS` (`packages/contracts/src/limits.ts:65`, `:90`; the reply may say as little as 1 s, `player.ts:188`). At 5 s the worst case is about 6 s, for three times the heartbeat writes; it is one setting for the whole server, not per customer (derived; only the 15 s default was measured).

### 5.4 The staged path

1. **Ships first (this card):** heartbeat v2, as above. No new connection, no new infrastructure, the polling fallback is the mechanism itself.
2. **Waits for CMS-38:** a long-lived stream on the device credential whose only message is "send your heartbeat now". State stays in the heartbeat reply, so a lost or late push costs latency and never correctness, and the fallback needs no code. Recommended form: server-sent events read with `fetch` (so the `Authorization` header can be sent, which `EventSource` cannot) on the API origin the page may already reach. Open for CMS-38, not settled here: connections held per API process and how a trigger reaches every process; the edge (Caddy, `infra/deploy/Caddyfile:64-67`, no timeouts set) and Fastify's 15-minute request timeout (`apps/api/src/app.ts:54-55`); the device (section 8). Nothing like it exists in the API today.

Decision D: stage 2 is not pulled forward. "Near real time" and "within minutes" are both met by stage 1.

## 6. Acknowledgement and delivery status

- A v2 heartbeat names the message the player is drawing. The server stores it with the rest of the report (`display_delivery`, one row per display, already written on every accepted report, `apps/api/src/routes/player.ts:783-805`) and, the first time a display names a message, inserts one row in `emergency_delivery` with the time. That row is kept: it is the record of delivery after the message has ended.
- An id counts only if the message targets this display (it may be cleared or expired: that is how a player legitimately names it one last time). Any other id is stored as none and writes no delivery row, and the report is otherwise accepted and answered as usual. It is deliberately **not** a `409` like an unknown publication (`docs/player-protocol-v1.md:413`): a refused heartbeat gets no reply, and a player with no reply keeps its message (rule 4 of section 4), so a refusal here could hold a cleared message on screen. A stale-`seq` or revoked report stores nothing, as today (`docs/player-protocol-v1.md:409-411`).

Per screen, the portal shows one of:

| Status | Meaning |
|---|---|
| Showing | The last report, newer than 60 s (`heartbeatStaleAfterSeconds`, `packages/contracts/src/limits.ts:66`), names this message. With the time it was first reported. |
| Waiting | The screen is reporting and has not named the message yet. Normal for the first 20 seconds. |
| Not reporting | No accepted report in the last 60 s. Says since when. Whether it showed the message before is in the first-reported time. |
| Player too old | The last report was version 1. |
| No player | Unpaired. |

And a summary line: "Reported showing on 10 of 12 screens."

**What "confirmed delivery" honestly means.** The player software reported that it drew the message. It is not proof that the panel is lit or that anyone read it: a report is "evidence of what the player software believes, not proof of what a panel shows" (`docs/player-protocol-v1.md:5`), and a stolen credential can send a false one (section 7). The portal says "reported showing", never "delivered" or "displayed", in keeping with DEC-33's honest status wording. A tender answer should use the same words.

## 7. Security

**Tables** (sketch; the migration is step 2). `emergency_message` (`id`, `org_id`, `severity`, `heading`, `body`, `scope`, `created_at`, `created_by`, `expires_at`, `cleared_at`, `cleared_by`, `idempotency_key` unique per organisation; CHECK `expires_at <= created_at + 24 hours`), `emergency_target` (`emergency_id`, `display_id`, `org_id`), `emergency_delivery` (`emergency_id`, `display_id`, `org_id`, `first_reported_at`), and two columns on `display_delivery`: the message last reported and the heartbeat schema version last reported. All with `org_id`, forced row-level security and the tenant policy, composite foreign keys that include `org_id`. Grants to `tinnox_app`: SELECT and INSERT; UPDATE on `(cleared_at, cleared_by)` only; no DELETE. So the text of a sent message cannot be edited or removed by the application: the row is the record of what was shown. No `sec.*` function and no cross-organisation read are needed: the operator's organisation comes from the session and the player's from its credential, as today.

**Tenant isolation.**
- Trigger: every display id is checked under row-level security before anything is written; another organisation's id answers as an id never issued does (404, DEC-35). `tests/integration/cross-org.test.ts` needs a case per new route and table, and `roles-matrix.test.ts` a row per route.
- Heartbeat: the read is on the device's own organisation handle and is filtered by the credential's display, so a player is told only a message that targets its display, never another screen's, even inside its organisation.

**Audit.**
- New category `emergency`; actions `emergency.trigger` and `emergency.clear`, written in the same transaction as the change, through `changeAsOperator` like every operator write (`apps/api/src/auth/permissions.ts:587-617`).
- Detail, closed: `{ severity, scope, screens: <count>, expiresAt }` and `{}`. **Never the heading or body**: audit rows hold no content (AGENTS.md, section 3). The text is in the `emergency_message` row, which the audit row names as its object.
- **Every attempt.** The matrix asks for every trigger and clear attempt. Both join the class "every attempt, whatever its result" beside publishing (AGENTS.md, section 3; a line of that rule changes in step 3). A role refusal is already `security.permission_denied`. A trigger refused by the hourly limit is recorded the way a refused publish is: as the audit row of its own change, with the refusal as the change's value, so it commits on the route's own transaction (`auditRejectedPublication`, `apps/api/src/publishing.ts:1001-1006`; detail `{ reason }`, as `packages/contracts/src/audit.ts:511-533`). It does not use `recordRefusal`, which is held to upload refusals (`ATTEMPT_AUDITED_ACTIONS`, `apps/api/src/route-audit.ts:94-103`). An unknown screen id answers 404 and writes no row, as push does (`apps/api/src/routes/push.ts:180-188`); so does a clear of an unknown or already ended message. Known limit, the same as publishing: an attempt whose transaction rolled back (a 503 or a 500) writes no row. The class is decision D3 of DEC-38, so the register row changes with the AGENTS.md line, and AGENTS.md is within a few bytes of its size limit (`scripts/lib/docs-check.ts:24`), so that line needs a cut elsewhere.
- Expiry writes nothing and so audits nothing; the trigger's row carries `expiresAt`. The heartbeat's acknowledgement is telemetry (D3), as the heartbeat is; `emergency_delivery` therefore needs an entry in the audit-debt guard's `EXEMPT_TABLES` (`packages/db/src/audit-debt-guard.ts:92-96`), which is a reviewer's call in step 2.

**Rate limits.** The operator limiter is in memory, per process and keyed by client address (`perMinute`, `apps/api/src/context.ts:32-35`), so it is not what bounds this. In the database, counted from the message rows under a per-organisation advisory lock (as the alert address list is, `docs/portal-v2/stage-c-alerts.md:28`): at most 20 triggers per hour per organisation. There is no cap on active messages, so a real evacuation is never refused because notices are up; a screen shows one at a time (section 1.2). Plus the route limit, 30 a minute like push (`apps/api/src/routes/push.ts:170`), and a required `Idempotency-Key` so a double click sends one message. The header parser is reusable (`idempotencyKeyOf`, `apps/api/src/publishing.ts:222`); `changeOncePerKey` (`:302`) is not, because its lock and lookup are per display and publication (`:247-266`), so step 3 writes a sibling over the `idempotency_key` column.

**Abuse: a taken-over account.**
- An Editor's account cannot send a message (decision A). It can still replace the content of every screen by push (`push.publish` is an Editor key, `packages/domain/src/permissions.ts:18`), as today; this feature does not change that.
- An Admin's or Owner's account can send one. Against a push, what a message adds is speed (no staging) and authority: a false "Evacuate" on a public sign does more harm than a blank one.
- What limits that: text only, so no image, link, QR code or script; the fixed layout marks it as a message from the sign's operator; every member sees a banner in the portal while a message is active, with the sender's name; any holder of the key clears it in one action; an Admin signs the member out everywhere (`member.manage`); the audit row names the sender; and an e-mail goes to the organisation's confirmed alert addresses on every trigger and clear (step 7, on CMS-15's mailer, `apps/api/src/mail.ts:15-18`), so the people who run the account learn of it within a minute even with the portal closed.
- What does not limit it: nothing asks for a second person or a fresh sign-in. The condition of decision A puts more people in the Admin role, and an Admin also manages people and reads the full audit log, so the accounts worth phishing become more numerous; that trade was accepted with the decision. The threat model has no row for this yet (`docs/security/threat-model.md`: T10 and T17 are the nearest); step 3 adds one and a residual.

**A stolen device credential** (T8, `docs/security/threat-model.md:88`).
- Learns: the text of a message aimed at that one display, which the sign shows to the street anyway, and that a message is active. Nothing about other screens.
- Can do: send a false "showing" or a false "not showing" for that display, as it can already misreport playback. It cannot trigger, clear or read the operator side: a device token gives no access to `/api/*` (`docs/player-protocol-v1.md:30`).
- Revocation ends it, as today.

## 8. The Linux device

Read, not edited: `apps/player-supervisor`, `infra/player-image`, `docs/linux-player-build-plan.md`, `docs/linux-player-update-design.md`.

**Nothing in the supervisor or the image changes for stage 1.**
- The supervisor does not fetch, poll or interpret the manifest or the heartbeat; the page calls the API itself (`docs/linux-player-build-plan.md:100-101`), and the supervisor only hands out the heartbeat sequence number (`apps/player-supervisor/src/state-routes.ts:53`). Heartbeat v2 passes it by.
- The message is not persisted, so the state store needs no new record. This matters: the supervisor's state interface is a closed table of strict routes (`packages/player-state/src/state-routes.ts:57`; `apps/player-supervisor/src/state-routes.ts:30-73`), and a new record would need a route, a handler and a new state level under the update design (`docs/linux-player-update-design.md:267-272`).
- The overlay is not a phase, so the alive reports are unchanged. A new phase would be refused by a supervisor built before it (`ALIVE_STATES`, `packages/player-state/src/alive-route.ts:31-41`; `apps/player-supervisor/src/alive.ts:118-119`), read as silence, and end in browser restarts. The watchdog looks only at those reports (`apps/player-supervisor/src/watchdog.ts:31-39`), which come from a timer independent of what is drawn (`apps/player-web/src/platform/device-platform.ts:200-237`), so a layer over the content triggers nothing.
- The same API origin, so the page's `connect-src` (`apps/player-web/index.html:12`) and the firewall are untouched.

**What to tell that team.**
1. **Heartbeat version numbers, decided 2026-12-06.** Emergency messages take heartbeat version 2 and ship first. The device telemetry of phase 4 becomes heartbeat version 3 (`docs/linux-player-build-plan.md:175`, changed with this page). Other lines of the Linux documents still say "heartbeat version 2" for that telemetry (`docs/linux-player-build-plan.md:101`; `docs/linux-player-update-design.md:39`, `:308`, `:516`); they are that team's to update, and they mean version 3.
2. **Reaching devices.** A device gets the new page only inside a signed release, supervisor and bundle together (U3, `docs/linux-player-update-design.md:32`), applied in the night window. The pointer route is on main since 6 December 2026 (`db/migrations/0018_player_updates.sql`); until it is deployed and signing is set up, a device shows messages only from a new image. After that, a fleet picks the feature up about a day after a release, and the portal marks the rest "Player too old" meanwhile.
3. **Please do not add a phase for it**, and expect none from us.
4. **Restarts.** A browser restart by the watchdog, the 03:30 nightly restart (`infra/player-image/README.md:813`) or a power cut drops the message until the first heartbeat reply: a few seconds online, for good offline (decision F). If decision F is ever reopened for option b, that is the supervisor change named above; we would ask for it then, with the state level.
5. **For CMS-38 later, not now.** A stream read with `fetch` over `https` to the API origin fits today's `connect-src`; a `wss:` URL probably does not (our reading of the specification, unverified pending runtime), and nothing long-lived has been tested on the device or through the edge.

## 9. Accessibility of the message on the screen

- **Contrast.** Three fixed pairs, each at 7:1 or better (WCAG AAA for text), chosen in step 5 and held by a test: white on dark red (`emergency`), black on amber (`warning`), white on dark blue (`notice`).
- **Not by colour alone.** The severity is also a word at the top ("Emergency", "Warning", "Notice") and a shape beside it. Sentence case; capitals are for the sender to choose, not forced.
- **Size.** The player does not know the viewing distance, so sizes are fractions of the visible rectangle, fitted as the Text app's are (`fitText`, `packages/app-render/src/fit.ts:2-29`) with higher floors: heading at least 1/8 of the short side, body at least 1/16 (the Text app's floor is 1/12, shrinking to 1/24, `packages/app-render/src/render.ts:400-418`). The length limits of 1.1 and these floors are provisional: a rough estimate says a full heading and body fit on 9:16 and on a 6:1 LED band but overflow 16:9 by a few per cent. Step 1 runs a fit table over those three shapes before the limits are frozen in the contract, and lowers the body limit or the floors to make it pass. As a guide for the confirm dialog's help text: capital letters about 1/200 of the viewing distance high are readable, and a capital is about 0.7 of the font size, so a 135 px heading on a 1080 px panel one metre tall reads at about 17 m.
- **No motion.** No scrolling, flashing or blinking (WCAG 2.3.1), whatever `prefers-reduced-motion` says. No sound: every publication is muted today (`docs/player-protocol-v1.md:178`, `:427`).
- **In the portal:** the confirm dialog and the status list follow the existing dialog and page scans (AGENTS.md, section 5); status is a word with the dot, never the dot alone.

## 10. The portal, in one paragraph

A "Send emergency message" button on the dashboard and the screens list, shown to holders of the key (Admins and Owners). One panel: severity, heading, body, a live preview at the shape of the chosen screens, "All screens" or a picker (the screens list with its search, status and tag filters), duration. Choosing screens, reviewing and sending need the screen list but never wait for screen statuses. Each time the confirmation of section 3 opens, its send button ignores presses for half a second so a double tap on Review cannot send the message; after Back to edit, Cancel does the same so a double tap there cannot close the panel and lose the text. While any message is active, a banner on every page for every member: the heading, the sender, "ends at 14:30", "Reported showing on 10 of 12 screens", and for holders "Clear now" (a second, smaller confirm). The banner opens a page with the per-screen table of section 6. Past messages are listed there with who sent and cleared them, and appear in the activity log.

## 11. Build plan

Models: Sonnet for routine, Opus for ordinary, Fable for hard or security-critical; the reviewer is never the builder's model. Migration numbers: the next free one at the time (0018 is the newest on main; an open pull request holds 0019).

| # | Step | Needs | Difficulty | Security-critical | Build / review |
|---|---|---|---|---|---|
| 1 | Contracts: heartbeat v2 request and reply, message DTOs, `emergency.trigger`, audit actions and closed details; the fit table that freezes the length limits (section 9); `docs/player-protocol-v1.md` section | - | 2 | Yes (wire contract, audit shapes) | Opus / Fable |
| 2 | Migration: three tables and the two `display_delivery` columns, RLS, grants, catalogue snapshot, `db/upgrade-tests.json` entry, the `EXEMPT_TABLES` entry | 1 | 3 | Yes | Fable / Opus |
| 3 | API, operator side: trigger, clear, list, detail with status; the hourly limit; idempotency; audit and refusals; cross-org, roles-matrix and audit-failure cases; threat-model row; the AGENTS.md line and DEC-38 D3 | 1, 2 | 4 | Yes | Fable / Opus |
| 4 | API, device side: accept v2, answer in the request's version, name the message, store the acknowledgement; revocation-window and stale-`seq` cases. The version is lost before the route today: `packages/delivery` normalises to v1 only (`src/port.ts:8`, `src/browser/browser-route.ts:67-78`) and `packages/domain` is typed to it (`src/delivery-state.ts:47-51`), so both change | 1, 2 | 3 | Yes (untrusted input) | Fable / Opus |
| 5 | Player 0.6.0: send v2 with the fall-back to v1, the overlay in `packages/app-render`, countdown and the six rules of section 4, contrast and fit tests | 1 | 3 | No | Opus / Fable |
| 6 | Portal: panel, confirm, banner, status page, activity wording, a11y scans | 1; 3 to integrate | 3 | No | Opus / Opus (frontend round), Sonnet for wording and fixtures |
| 7 | E-mail on trigger and clear to confirmed alert addresses | 3 | 2 | No (addresses never logged, as CMS-15) | Sonnet / Opus |
| 8 | End-to-end: E2E-01 with a measured latency, offline and restart cases, old-player case, adversarial cases (other organisation's screen, false acknowledgement, limits); acceptance-test rows | 3 to 6 | 3 | Yes (it is the proof) | Opus / Fable |
| 9 | Push wake-up | CMS-38 | 4 | Yes | With CMS-38 |

In parallel: after 1, step 2 and step 5 start together; after 2, steps 3 and 4 run side by side (different route files) with 6 against mocked contracts; 7 follows 3; 8 is last. Later cards, not steps: image content; playlist takeover; group targeting (after TR-15); a persisted message on the device (decision F b).

## 12. Decisions (Michael, 2026-12-06)

A is option b, in his words "okay, deal". B to G are the recommended options: "I accept your other recommendations".

| | Question | Options | Decided | What it costs |
|---|---|---|---|---|
| A | Who holds `emergency.trigger` | a) Editor, Admin, Owner. b) Admin and Owner only. | **b.** Admin and Owner only. Condition: each customer has at least two Admins and the people expected to send messages are made Admins (an onboarding checklist line). A per-person grant for Editors is a possible later card. | Whoever must be able to send a message also gets people management and the full audit log. A customer with one Admin who is away cannot send. |
| B | Content in the first build | a) Text only. b) Text and an image. c) Also a playlist as takeover. | **a.** Text only. | No site map or pictogram on the message, and Yodeck's "takeover" stays a gap until its own card. |
| C | Expiry | a) Required; 15 min, 1 h, 4 h or 24 h; 24 h is the maximum. b) Also "until cleared". | **a.** | A closure of several days is re-sent daily. |
| D | Delivery | a) The heartbeat reply now (worst case about 17 s); push with CMS-38. b) Build the push channel now. | **a.** | Up to about 17 seconds, not 1 to 2. |
| E | Outside working hours | a) The message shows. b) The screen stays black. | **a.** | A screen meant to be dark at night lights up, if its panel is powered. |
| F | A player that restarts while offline | a) Shows no message until the server names one. b) Stores the message and shows it again from the stored clock. | **a.** | A power cut plus a network outage during an emergency loses the message on that screen. |
| G | TINNOX staff triggering for a customer | a) No. b) Wait for H1 and decide there. | **a.** | TINNOX cannot send a message for a customer who cannot sign in. |
| - | Heartbeat version numbers (delegated by Michael) | | Emergency messages are version 2 and ship first; the Linux phase 4 telemetry is version 3. | The Linux documents that say "version 2" for telemetry need their wording changed (section 8). |

## 13. Register entry

DEC-40 in `docs/decisions-2026-11.md`, as decided:

> **Emergency messages (CMS-14).** Added 2026-12-06. A member with the key `emergency.trigger` (Admins and Owners only) sends a text message with a severity to all screens of the organisation or to chosen ones; it covers each screen's content, zones and slates until it is cleared or expires, and the screens then show what they would have shown anyway, because no publication or assignment is changed. Each customer should have at least two Admins, and the people expected to send messages are made Admins (an onboarding checklist line); a per-person grant for Editors is a possible later card. Expiry is required, 24 hours at most. Players learn of a message in the reply to their heartbeat and report what they show: this is heartbeat version 2, the manifest is unchanged, and the Linux player's telemetry becomes heartbeat version 3. An online screen follows within about 20 seconds (derived, not measured), and a push channel (CMS-38) may later shorten that without carrying state. The portal reports per screen that the player "reported showing" the message, which is the player's word and not proof of the panel. A player offline keeps a message until its expiry and cannot learn of a clear; a player that restarts shows none until the server names one. Every trigger and clear attempt is audited (except one whose transaction rolled back, as for publishing), without the text, which is kept in the message's own row; the organisation's confirmed alert addresses are e-mailed on each. Messages show outside working hours. TINNOX staff cannot send one for a customer. Images, playlist takeover and group targeting are later work. Design: `portal-v2/stage-c-emergency.md`.
