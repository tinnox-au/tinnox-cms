# Copied players: detection design

Date: 2026-12-17, revised 2026-12-18. Branch: `claude/licence-copied-players-635ddc`. Board: none yet (the work that residual RES-137 and section 3.6 of `docs/licence-phase-1-build-spec.md` leave for later). Status: **APPROVED** by Michael on 2026-12-18 ("Approve all"; section 8). **Changed** by Michael on 2026-12-24 ("Accept all recommendations"): the run that is dropped beyond 16 (section 6.3, step 5), where `licence-list` reads the episodes (section 6.4) and the text of RES-137 (section 7). The same day he approved new words for that text's last limit ("Accept all nine"), and section 6.3 states the same rule. **Changed** by Michael on 2026-12-27 ("Take all eight"): a player revoked while its report is handled is told no emergency message, also when that report is ignored; the server's clock set back (section 6.3, steps 4 and 6); what `licence-list` shows and its words (section 6.4, item 9). The e-mail phase, which changes the heartbeat first, is in `main` since 2026-12-26, and slices 1 to 5 are built on this branch (2026-12-26) and not merged. Step 2 waits for his word after the pilot. The same day he approved the words of the decision register ("Take all nine"): DEC-58, with the clauses of DEC-36, DEC-40, DEC-46, DEC-47, DEC-50 and DEC-56 that name a heartbeat version or a copied player.

**Place in the licence phases.** Michael set the build order on 2026-12-18 ("Yes, that order"): parked screens, trials, the e-mail phase, then this design, step 1 only, then Stripe. So this design takes the next free migration, 0038 (0031 in the approved text; main has since taken 0031 to 0037) and control part B26.9, and builds on the e-mail phase's heartbeat change (section 6.1). The revision of 2026-12-18 follows an independent review of the five licence designs side by side: it words the advice by licence state, keeps the heartbeat's audit rule as it is, builds in two steps, shows copies to staff before mail runs, and uses the shared address lists. The same day Michael approved all sixteen shared decisions of the later licence phases ("Approve all"); what they settle here is marked in section 8.

**How to read this.** Section 0 is the whole thing in plain words. Section 1 is the problem, and section 2 is what the code does today. Section 3 compares the ways to detect or stop a copy. Section 4 compares what to do when one is found. Section 5 is the recommendation, and section 6 is its design, for the engineers and the reviewer. Section 7 is what it still does not catch. Section 8 lists what needs Michael's yes, and section 9 what was not researched.

**How to read the evidence.** A path such as `apps/api/src/routes/player.ts:720` is a file and line at commit `24e2171` (`origin/main` on 17 December 2026). A web address is a vendor's or a standards body's own page, read on 17 December 2026. "Unverified pending runtime" marks something read in the code and not yet run.

## 0. Summary

1. **A copy of a paired player works.** A player's credential is a random token in its storage. Copy the storage (a Chrome profile, or a Linux device's card) and the copy shows the same screen's content on a second screen. The licence counts registrations, so the copy uses no second licence (RES-137).
2. **Nothing notices today.** A copy's reports are either accepted in turn with the original's, or ignored, and neither leaves a trace. A player's sequence number is its own clock time, so two browser copies take turns and both are accepted. On the Linux device the number can run up to an hour ahead of the clock after a restart, so the other copy's reports are ignored for up to an hour, and an ignored report stores nothing. The only sign is a warning in the log when play records of one screen overlap.
3. **Recommended: each run of the player gets a random id, and the server watches for two runs that take turns.** A run is one start of the player page. The id is drawn at start and kept only in memory, so a copied profile or card does not carry it. A restart gives a new run, and the old one never comes back. A copy is a second run that keeps coming back. One new field in the heartbeat, and a few new columns in an existing table. No new table, no grant and no `sec.*` function.
4. **Two steps.** Step 1 records each copy with an audit row and shows it to TINNOX staff: in the staff tool's `licence-list` and in the API's log, and, once the mail provider review passes, by e-mail to `LICENCE_STAFF_EMAILS`. The customer sees nothing in step 1. Step 2 tells the customer, by e-mail to the organisation's licence contacts and with a notice on the screen's page. It is built only after a pilot shows that the threshold makes no false alarms, because a false alarm would tell a paying customer in writing that they copied a player.
5. **Do not cut anyone off.** Revoking stays a person's act. Automatic revocation would also stop the real screen, perhaps at a site nobody visits. And the advice to revoke and pair again is given only to an organisation that can pair again. A locked organisation, or one with every licence in use, is told to contact TINNOX first: a revoked screen there would stay without content.
6. **What it cannot catch.** A player someone has changed, or whose reports someone blocks (with a browser extension, say). Copies where both run software older than the release that sends the id. A copy that only runs while the original is off. Catching a changed player needs the credential bound to the device. The browser player cannot have that; the Raspberry Pi could, with its one-time-programmable key and secure boot. That belongs with the Linux plan's phase 4, not here.
7. **Rejected for now.** Rotating the credential on every heartbeat would also stop a changed copy that never reports. But a player whose storage lost its newest token (a power cut, a restored backup) would wipe itself and show a pairing code. It also needs a `sec.*` change, a change to the guard that keeps a credential fixed, and either an exemption from auditing or thousands of audit rows per screen per day.
8. **RES-137 narrows, it does not go.** After the build it says what is detected and what is not (section 7).

## 1. The problem

A paired player holds a device credential: 32 random bytes, sent as `Authorization: Bearer`, stored by the server only as a SHA-256 (D8, `docs/prototype-m0.md:24`; `docs/player-protocol-v1.md` section 2). It names one registration, bound to one display of one organisation, and it never expires. Nothing ties it to the device that collected it:

- **The Chrome-tab player** keeps it in IndexedDB of the player origin (`docs/player-protocol-v1.md` section 2). Copying the browser profile copies it.
- **The Linux device** keeps it in the supervisor's state file on the data partition, not encrypted (RES-104, `docs/linux-player-build-plan.md:96`: "the Pi has no hardware key store"). Copying the card copies it.

A copy is a second working player on the same registration. Since licence phase 1, the pairing claim counts registrations (`sec.screens_in_use`, `docs/licence-phase-1-build-spec.md` section 6.2), so the copy uses no licence. The register records this three times:

- **RES-137** (`docs/security/controls.json`; accepted by Michael on 16 December 2026, review by 2027-03-12): a copied player uses no second licence and is not detected; detection, "an alert when one player reports from two places", is its own later piece of work.
- **T7** (`docs/security/threat-model.md:87`): "two clones produce conflicting `seq` values, which the design tolerates but does not alert on"; "Run two contexts with one token" is a test never run (`docs/security/threat-model.md:130`).
- **T23** (`docs/security/threat-model.md:103`): more use than licensed, which names the copy.

The same copy is a security problem when the customer did not make it: someone with the card or the profile shows the customer's content elsewhere, which threat T8 (a stolen token) covers. Detection serves both: a customer who did not copy a player wants to know, and TINNOX wants to know about a customer who did.

## 2. What the code does today

Each fact below decides something in sections 3 to 6.

| Fact | Where | Why it matters |
|---|---|---|
| A credential is looked up by its hash on every credentialed request; unknown and revoked look the same (401 `device_revoked`) | `apps/api/src/routes/player.ts:201-232`, `packages/db/src/sec.ts:535-548` | Every route is open to a copy, not only the heartbeat |
| A registration's credential can never change: a trigger refuses any update of `token_hash` | `db/migrations/0001_schema.sql:131-148` ("the credential of a registration never changes") | Rotating it needs this guard changed (option C) |
| The heartbeat takes the display's `display_delivery` row with `FOR UPDATE`, then applies the sequence rule | `apps/api/src/routes/player.ts:770-791`; `packages/domain/src/delivery-state.ts:71-91` | State kept on that row is updated in order, with no new lock |
| A report whose `seq` is not above the stored one is answered `accepted: false, ignoredReason: stale_seq` and stores nothing | `packages/domain/src/delivery-state.ts:73-75`; `docs/player-protocol-v1.md:440` | A copy whose reports are ignored leaves no trace today |
| Both players draw `seq` from the wall clock, above the last one they used: `max(last + 1, now in ms)`. The Linux supervisor hands numbers out below a ceiling kept in its state file, and after a restart starts above it: up to an hour (`HEARTBEAT_SEQ_RESERVE`) ahead of the clock, and restarts add up | `apps/player-web/src/platform/idb-store.ts:194-204`; `apps/player-supervisor/src/file-state-store.ts:17-36`, `:68`, `:452-470` | Two browser copies whose clocks agree take turns and both are accepted. Two Linux copies do too, except that after either one restarts, the other's reports are ignored for up to an hour (section 3.1, A2) |
| A heartbeat every 15 s, ±10 %, plus one soon after a change of phase, connectivity or staging (at most one every 2 s) | `apps/player-web/src/core/heartbeat.ts:112-117`, `:211-214`; `apps/player-web/src/app.ts` | The report rate depends on what the player does |
| One tab per browser profile runs the player; the others wait (Web Locks, else a BroadcastChannel election) | `apps/player-web/src/platform/leader.ts:1-8` | Two tabs of one profile are not two runs |
| Reports go to `heartbeat_log` only when accepted, at most one per display per 10 s, kept 24 hours | `apps/api/src/routes/player.ts:880-903`; `docs/player-protocol-v1.md:449` | History cannot show two copies reliably |
| Play records that share more than a second in one zone of one display are counted and logged as a warning, and stored | `apps/api/src/routes/player.ts:978-986`; `apps/api/src/player-plays.ts:204-234`; threat model section 19 | The only sign of a copy today; RES-123 accepts that a copy doubles counts |
| The Linux device's page sends the heartbeat; its bundle comes with each signed release, not with the image | `apps/player-web/src/platform/device-platform.ts:14-20`, `:155-160` | A heartbeat change reaches devices by a release, with no new image |
| The machine identity of a Linux device is a hash of the board's serial number, derived at every boot; the serial is not secret | `infra/player-image/README.md:598-603` | A copied card on another board has another identity, but anything can claim any serial |
| Customer alerts: confirmed `alert_recipient` addresses, claimed and audited in the display alerts job about once a minute, mailed after the commit | `apps/api/src/alerts.ts:94-155`, `:204-311` | The copy jobs can reuse its claim pattern, and step 2 can be a step of the job itself |
| Staff alerts: `PLAYER_UPDATE_ALERT_EMAILS`, the player update alert | `apps/api/src/config.ts:228`; `apps/api/src/alerts.ts:322-406` | The pattern for a TINNOX staff list |
| The alert job runs only with a mail server, and production refuses one until `REVIEWED_SMTP_HOSTS` lists it | RES-114; `docs/linux-player-update-design.md:674` | Until then a copy alert would not run in production (section 7) |
| Revoking is "Revoke player", for Owners, Admins and Editors (`screen.pair`; corrected 2026-12-26, it said Owners and Admins) | `apps/api/src/auth/permissions.ts:166-170`; `packages/domain/src/permissions.ts:41-45` | The action the alert points to |
| A pairing claim needs an active organisation and a free licence. A revoked screen no longer counts as in use, so pairing it again counts it again | `docs/licence-phase-1-build-spec.md` section 6.2; `docs/player-protocol-v1.md` section 3 | "Revoke and pair again" leaves a screen without content in a locked organisation or one over its limit (section 6.4) |
| A route or job states either the audit actions it writes or one reason it writes none, never both. The heartbeat states none, for telemetry, and the change refuses an action its statement does not name | `apps/api/src/route-audit.ts:47-52`, `:165`; `packages/db/src/change.ts:327-343` | The heartbeat cannot write an audit row on some of its runs without a change to that rule (section 6.4) |
| The staff tool's `licence-list` reads the licences inside the one organisation it names | `scripts/lib/provision.ts:1385-1409` | It can show that organisation's copies too, with no new grant |
| The session's licence summary gives every role the state and the screens in use against the limit | `packages/contracts/src/licence.ts:124-134` | The portal notice can choose its advice by licence state |

## 3. The ways to detect or stop a copy

Four families. For each: what it catches, what it misses, what it costs the player protocol and the Linux image, which honest events could set it off (a restart, a network change, others), and what it can do on detection.

### 3.1 A: signs in what players send today (no protocol change)

**A1. Two sources: the client address.** Keep a keyed hash of each report's address (as pairing keeps one, `pairingClientKey`), and flag one registration whose reports alternate between two.

- Catches: copies on two networks.
- Misses: **copies on one network**, behind one public address: the case most likely for licences, more screens in the same building. Also copies behind one carrier-grade NAT.
- False alarms: sites with several outgoing addresses (load-balanced or failover links), mobile routers whose address changes, and a client that alternates between IPv4 and IPv6. It also depends on the proxy settings giving the client's address (`trustProxy`, `apps/api/src/app.ts:55`).
- Cost: no protocol change; a migration; an address hash per report is personal information to weigh under APP 11.
- Verdict: no. It misses the main case and alarms on ordinary networks.

**A2. Impossible sequence numbers.** The protocol expects a copy to show up as `stale_seq` (T7). It mostly does not, because `seq` is clock time (section 2). Two copies A and B whose clocks differ by *d* ms: a report of the one behind is ignored only when it arrives within *d* ms after a report of the other. At one report each per 15 s that is about *d* / 15 000 of its reports.

- Clocks set by NTP agree to tens of milliseconds, so the copy behind gets roughly 0.1 to 0.5 % of its reports ignored: about 5 to 30 of its 5,760 a day. Both copies are otherwise accepted in turn.
- A copy whose clock is more than 15 s behind gets almost all its reports ignored. It still plays, fetches the manifest and media, and sends play records; the server keeps no trace of the ignored reports.
- **On the Linux device it is a strong sign after a restart.** A copied card holds the original's sequence ceiling. After either copy's supervisor restarts, its numbers run up to an hour ahead of the clock, so the other copy's reports are almost all ignored until the clock catches up (`apps/player-supervisor/src/file-state-store.ts:26-36`). One device alone does not do this: its own numbers only rise.
- One player alone can still produce a stale report now and then: the last request of a page that is reloading, or a request that timed out at the client (15 s, `apps/player-web/src/platform/api.ts:32`) and reached the server after its successor.
- Cost: no protocol change; a counter (a migration), and a write for an ignored report, which today writes nothing.
- Verdict: not as the trigger. A fast, strong sign on the Linux device after a restart; a slow, weak one in the browser (hours to a day); and not zero for one player. Option B counts these ignored reports anyway (section 6.3), which is what makes B work for the Linux device.

**A3. Report rate.** Two copies double a registration's reports. But one player's rate already varies with what it does (section 2: a report soon after each change), and players before `player-web/0.4.0` could send one every 2 seconds (`docs/player-protocol-v1.md` section 9). Verdict: no. Too noisy to alert on.

**A4. Overlapping play records.** Already computed and logged (section 2). Two copies that play and send records overlap within the first batch of each.

- Misses: players that send no play records; a copy whose records are dropped (a full day's bound, a revoked registration); and it reads at most 20 stored rows around each record, "a sign and not a measure" (threat model section 19).
- False alarms: a player whose clock steps back during playback (records carry the player's times).
- Cost: none to keep. Turning it into an alert needs state (a migration).
- Verdict: keep the log line. Not the trigger.

### 3.2 B: two runs that take turns (one heartbeat field)

**How.** At start, the player page draws a random id (`crypto.randomUUID()`), its **run**. It keeps it in memory only, never in IndexedDB or the state file, and sends it in every heartbeat. The server remembers, for the display's current registration, the last few runs that reported, and counts **returns**: a report from a run that reported before, when the report just before it came from another run.

- One player that restarts: the old run stops and a new one starts. No return, or a few if requests of the old run reach the server after the new run's first report (after a client timeout, more than one can still be on its way).
- A crash loop: every run is new. No return.
- Two copies: almost every report is a return, about 7 a minute at 15 s each.
- Three or more copies: the same. The server remembers 16 runs, and still sees a larger group (section 6.3).
- A report with no run (a player on an older release) counts as one run of its own, "none". So an old copy that was never updated, next to an updated original, is caught too.

**Catches.** Every copy that runs the player as released and reports at the same time as the original: a copied profile, a copied card, a copied card in another board, on one network or on two, whatever the clocks say. It catches a copy whose reports are all ignored as stale (section 6.3 counts ignored reports too). That matters most on the Linux device, where the copy behind is ignored for up to an hour after a restart (A2).

**Misses.** Section 7: a changed or filtered player that sends no heartbeat; copies that both run an older release; a copy that runs only while the original is off; a copy that is offline. It detects; it does not stop.

**Cost to the protocol.** One field in a new heartbeat version (section 6.1). The reply does not change. An ignored report now records its run, so "rejected or ignored reports change nothing" gains one exception, on the server only.

**Cost to the Linux image.** None. The page is in the release bundle, so devices get it with their next release. The supervisor does not change.

**False alarms.** A restart, a crash loop, a network change, a new address, a clock step, a lost reply: none (section 6.3 gives the numbers). Two tabs in one profile: one leads, so no. A profile where neither Web Locks nor BroadcastChannel works runs two tabs unguarded, and with BroadcastChannel a frozen leader can miss an election (`apps/player-web/src/platform/leader.ts`): either way two players are really running. A broken player that sends a different run with each report would be a crash loop: no returns. A real false alarm needs several restarts within ten minutes, each followed by late requests of the page that stopped.

**Load.** Two short arrays (normally one entry each, because runs silent for 10 minutes are dropped), a counter and four times, on a row the heartbeat already locks and writes; one more write for an ignored report.

### 3.3 C: rotating the credential on each heartbeat

**C1. Rotate the device token.** Each accepted heartbeat's reply carries a new token, and the old one stops working once the new one is used. This is refresh token rotation for OAuth clients. RFC 9700 section 4.14.2 (https://www.rfc-editor.org/rfc/rfc9700.html) says the server "cannot determine which party submitted the invalid refresh token" and revokes the active one. Its cost, by its own account, is that the legitimate client must get a fresh grant: here, a screen paired again. Neither RFC 9700, RFC 6749 section 6 nor RFC 10017 (OAuth 2.0 for browser-based applications, August 2026) says anything about a lost reply or a grace period. So the two-token rule below would be TINNOX's own. RFC 10017 section 5.1.2 adds that rotation "is not sufficient to prevent abuse of a refresh token" on its own (https://www.rfc-editor.org/rfc/rfc10017.html).

- Catches: **every copy that cannot get the newest token in time**, including a changed copy that never sends a heartbeat. Once the original's next token is used, the copy's token answers 401. The copy is not just detected but cut off. Which copy survives is a race, though: the original may be the one cut off.
- Misses: copies that pass the newest token between them over a live link; a copy offline.
- Cost to the protocol: large. Every credentialed route accepts the newest and the previous token. The heartbeat reply gets a new field, so a new reply version. The player must store the new token before it uses it. On the Linux device, the page and the supervisor share it (`GET /player/update` is the supervisor's). A lost reply must cost nothing, so the previous token stays good until the new one is first used.
- Cost to the database and the rules: a migration that replaces the guard that keeps a credential fixed (`db/migrations/0001_schema.sql:131-148`), a second hash column, a change to `sec.device_by_token_hash`, and a grant to `tinnox_definer`. And audit: D3 writes an audit row for every change to security state, which at 15 s is 5,760 rows per screen per day. So rotation would need an exemption from audit (a new unaudited reason) or a longer period (hourly: 24 rows per screen per day, and a copy lasts up to an hour).
- Cost to the Linux image: no image change. But the state file is written durably for each new token: 5,760 writes a day on the card at 15 s, where today's design reserves sequence numbers so that it does not write per heartbeat (`apps/player-supervisor/src/file-state-store.ts:452-470`).
- False alarms, and their cost: a restart and a network change are harmless if the token was stored durably. A lost reply is harmless with the two-token rule. **The dangerous case is storage that lost the newest token after using it**: a power cut before the write reached the card, a browser that reports a write done before it is on disk, a restored backup. That player presents a retired token, gets 401 `device_revoked`, and wipes itself (`docs/player-protocol-v1.md` section 10): a pairing code on a screen nobody visits. A distinct answer would only help a player that knows it, and the player could still not prove it is the real one.
- Verdict: not now. The strongest software-only measure, and the only one here that stops a changed copy that never reports. But it trades a licence leak for a risk to every screen's pairing, and needs the most approvals. Worth revisiting if changed copies are ever found.

**C2. Rotate a value that is not the credential.** As C1, but the reply carries a fresh nonce that the next heartbeat echoes; a wrong echo is recorded, never refused. A copy echoes the wrong value. If the nonce is stored durably it costs card writes as C1. If it is kept in memory, a restart loses it and starts afresh, which is option B with more server state. Against a changed copy that stops reporting it catches nothing more than B. Against a changed copy that keeps reporting but sends a new run with every report, which B misses (section 7), a durable nonce would still show the copy, at the cost of card writes. Verdict: no for now; B does the rest more simply.

### 3.4 D: binding the credential to the device

Binding means each request proves it comes from one device, with a key the device holds and cannot hand on. Then a copy of the storage is useless without the device.

**D1. The Chrome-tab player.** A web page has no key it can keep from a copy of its own profile, and none it can use unattended:

- **A Web Crypto key marked non-extractable** cannot be exported by script, and can be kept in IndexedDB. But the specification "does not define any specific mechanisms for the storage of cryptographic keys", and "any application or user that has access to the device storage may be able to recover the key material" (W3C Web Cryptography API, section 6.2, editor's draft of 16 December 2026, https://w3c.github.io/webcrypto/). A copied profile carries the key. RFC 10017 section 8.6 says the same for browser applications: against someone who reads the profile's files, such a key "cannot be relied on" (read through a summary, not word for word).
- **DPoP** (RFC 9449, https://www.rfc-editor.org/rfc/rfc9449.html) proves, request by request, that the sender holds a key. Section 11.4 asks for a key that cannot be exported, held for example in a hardware or software security module. In a browser that is the key above, so a copy proves possession too.
- **Device Bound Session Credentials** keep a key "in secure hardware, such as a Trusted Platform Module (TPM), when available" and use it to refresh short-lived cookies (https://developer.chrome.com/docs/web-platform/device-bound-session-credentials). They bind cookies, and the player sends its credential in a header with no cookies (D7). Chrome announced them for Windows (https://developer.chrome.com/blog/dbsc-windows-announcement). No page read names Linux, and the browser in a Chrome-tab deployment is the customer's own.
- **WebAuthn** needs a test of user presence for every assertion (Level 3, section 6.3.3, https://www.w3.org/TR/webauthn-3/; read through a summary): a person touching the device. A screen nobody stands at cannot sign its heartbeats.
- **Chrome Enterprise device trust** holds a hardware key on a Mac with a Secure Enclave or on Windows with a TPM, and a software key in a file on Linux. It serves browsers an organisation manages, signing in through an identity provider (https://support.google.com/chrome/a/answer/13570263). TINNOX does not manage its customers' browsers.
- Verdict: **not possible** for the Chrome-tab player. Option B is the most it can have.

**D2. The Linux device, by the board's serial number.** The supervisor reads the serial (the firmware puts it in the device tree, `infra/player-image/README.md:598`) and sends it, or a hash of it; the server pins the first one it sees for the registration. A copied card on another board reports another serial, even while the original is off.

- Catches: an unmodified card copy on another board.
- Misses: a changed copy (the serial is not secret, and the device sends whatever it is told); the Chrome-tab player.
- False alarms: a legitimate board swap (a failed Pi replaced, the card moved): exactly what it detects.
- Cost: a protocol field, a supervisor route, a migration.
- Verdict: no. It adds nothing that B lacks for licences (a copy that runs while the original is off uses one screen at a time) and alarms on a repair.

**D3. The Linux device, by a key in the board's one-time-programmable memory.** Raspberry Pi says its computers "do not have a hardware protected key store" (https://www.raspberrypi.com/documentation/computers/raspberry-pi.html, "Device-specific private key"). What the Pi 5 and CM5 do have:

- **A device private key in OTP**: 512 bits on the BCM2712, written once by `rpi-otp-private-key` (irreversible), and read through the firmware mailbox (`vcmailbox`, `/dev/vcio`). The key is in the chip, not on the card (inferred: Raspberry Pi does not say it of cloned cards), so a copied card on another board meets another key, or none.
- **`rpi-fw-crypto`**: the firmware makes an ECDSA P-256 key in OTP, and signs, computes HMACs and gives the public key without handing the private key to software. Its README says it is "not a hardware security module" and does not protect the key from root (https://github.com/raspberrypi/utils/blob/master/rpifwcrypto/README.md). Raspberry Pi Connect for Organisations uses such an OTP key as the device's identity (https://www.raspberrypi.com/documentation/services/connect-for-organisations.html).
- **Secure boot**: the boot ROM accepts only a bootloader signed with the customer's key, whose hash is written to OTP, and the bootloader loads only signed images. It "cannot be disabled", and the key cannot be changed (https://github.com/raspberrypi/usbboot/blob/master/docs/secure-boot.md; https://github.com/raspberrypi/usbboot/blob/master/secure-boot-recovery5/README.md). Since the firmware of 16 November 2026, the device key is read-locked before the operating system starts when secure boot is on (https://github.com/raspberrypi/rpi-eeprom/blob/master/firmware-2712/release-notes.md). Kernel code can still read OTP directly, so it is only as strong as the signed system.

How it would work: at pairing, the device sends the public key of its board key. The server keeps it with the registration. Every credentialed request, not only the heartbeat, carries a signature by the board key over a fresh server value, made by the supervisor through the firmware. A copy without the board key gets no content.

- **D3a, the board key without secure boot.** Catches a plain card copy on another board, even one changed to send no heartbeat. Misses: whoever puts their own system on the original board can read the key, then use it elsewhere or write it into a second board's empty OTP (whether `rpi-otp-private-key` accepts a chosen key is not confirmed). False alarms: a board swap needs a new pairing, as with D2. Cost: an irreversible write to every board's OTP; a change to pairing and to every credentialed route; a supervisor route; a migration and a `sec.*` change.
- **D3b, the board key with secure boot.** As D3a, and another system cannot be booted on the board, so the key stays in the signed system. Cost on top: a TINNOX signing key for every image and update (beside the hardware roots of CMS-64), an irreversible fuse write per board, and a factory step. A board locked to TINNOX's key can never run anything else.
- Verdict: **not now.** D3b is the only measure here that stops a changed copy of the Linux device. It belongs with phase 4 of the Linux plan (encryption at rest, RES-104, needs the same key) and with CMS-64, and needs its own design.

**D4. A TPM on the device.** Infineon's TPM 2.0 boards (SLB 9670, 9672, 9673) work on a Raspberry Pi 5 with Raspberry Pi OS, with firmware overlays for each (https://github.com/raspberrypi/firmware/blob/master/boot/overlays/README; Infineon's "OPTIGA TPM SLx 967y TPM2.0 on Raspberry Pi QuickStarter" guide). A key made in the TPM with `fixedTPM` and `fixedParent` set cannot be duplicated off it (TCG TPM 2.0 Library, Part 1, Table 23; Part 2, Table 33). Screenly's Player Max holds its per-device key pair in a TPM (https://developer.screenly.io/edge-apps/). Verdict: as strong as D3b against copying, and needs no fuse, but adds a board to every device and does not stop a changed system from using the key on the device itself. Weigh it against D3b in the same phase 4 design.

### 3.5 The comparison

| | A1 address | A2 sequence | A4 play overlap | **B runs** | C1 rotate token | D2 serial | D3b board key and secure boot |
|---|---|---|---|---|---|---|---|
| Copy on the same network | No | Slowly | Yes, if it sends plays | **Yes** | Yes, cut off | Yes (card on another board) | Yes |
| Copy whose clock agrees | Yes, other network | Rarely | Yes | **Yes** | Yes | Yes | Yes |
| Copy that never reports (changed or filtered) | No | No | Partly: one that blocks only the heartbeat still sends play records | **No** | Yes, cut off from new content | No | Yes |
| Two copies, both on a release older than the change | Yes, other network | Yes, slowly | Yes | **No** | No | No | No |
| Copy running only while the original is off | No | No | No | **No** | Yes: whichever comes back second is cut off | Yes | Yes |
| Chrome-tab player | Yes | Yes | Yes | **Yes** | Yes | No | No |
| Protocol change | None | None | None | **One heartbeat field** | New reply field, every route, two tokens | One field | A signed request or a new credential form |
| Linux image | None | None | None | **None (a release)** | None; card writes per rotation | None (a release) | Factory provisioning, signed boot chain |
| Database and rules | Migration | Migration | Migration | **Migration, columns only** | Migration, guard change, `sec.*`, grant, audit exemption | Migration | Migration, `sec.*` |
| Restart | Fine | Rare stale report | Fine | **Fine** | Fine if stored durably | Fine | Fine |
| Network change | **False alarm** | Fine | Fine | **Fine** | Fine | Fine | Fine |
| Worst false alarm | Ordinary networks | One player's late requests | A clock step | **Several restarts in ten minutes, each followed by late requests of the stopped page** | **Storage loses a used token: the screen unpairs itself** | A board swap | A board swap |

### 3.6 What other products do, and what the standards say

Read on 17 December 2026, vendors' and standards bodies' own pages only.

- **Device platforms detect one identity used twice at once, by its connections.** AWS IoT Device Defender has two audit checks. "Conflicting MQTT client IDs" finds several devices connecting with one client id. "Device certificate shared", rated critical, finds concurrent connections with one certificate, whose "identity might have been cloned" (https://docs.aws.amazon.com/iot-device-defender/latest/devguide/audit-chk-conflicting-client-ids.html; https://docs.aws.amazon.com/iot-device-defender/latest/devguide/audit-chk-device-cert-shared.html). AWS IoT Core and Azure IoT Hub allow one connection per identity: the newer one wins and the older is dropped (https://docs.aws.amazon.com/iot/latest/developerguide/mqtt.html; https://learn.microsoft.com/en-us/azure/iot-hub/iot-mqtt-connect-to-iot-hub). Microsoft Defender for Cloud recommends against "Identical Authentication Credentials" across devices (https://learn.microsoft.com/en-us/azure/defender-for-cloud/recommendations-reference-iot). Option B is the same idea for a player that has no lasting connection: one credential, two runs at once.
- **"The newer one wins" does not carry over.** A device platform drops the older connection, and the two copies then keep knocking each other off, which is visible. A player has no connection to drop. A run told to stop could be the original, and nothing tells the two apart (RFC 9700 makes the same point about refresh tokens: C1 in section 3.3).
- **Platforms that bind identity use hardware.** Microsoft Entra ID binds a device's keys and its refresh token's session key to the TPM, and says Linux has no hardware binding for them (https://learn.microsoft.com/en-us/entra/identity/devices/concept-primary-refresh-token). Android keeps hardware-bound keys out of reach of the operating system and proves it with key attestation (https://developer.android.com/privacy-and-security/keystore; https://developer.android.com/privacy-and-security/security-key-attestation). Chrome's own bindings are in D1.
- **Signage vendors document licence moves, not copy detection.** No page read describes detecting two players on one identity. They identify a player by something on the device and move a licence by freeing it first:
  - BrightSign: by serial number (https://docs.brightsign.biz/hardware/move-players-to-a-new-network).
  - Xibo: by a hardware key the player app makes at install; a licence is freed by un-licensing the display (https://docs.xibosignage.com/user-manual/displays/displays).
  - Navori: one serial number per device; a licence is reset to move it (https://manual-qlpro.navori.com/PlayerProperties.html).
  - Samsung MagicInfo: by the network card's MAC address, and new devices wait for an administrator's approval (MagicInfo Player user manual, docs.samsungvx.com).
  - Signagelive: a licence is active on one player or unallocated (https://support.signagelive.com/en/articles/382123-faq-licence-management).
  - ScreenCloud: "Replace Device" moves the licence, and the old device returns to its pairing code (https://help.screencloud.com/en/articles/10120919-replace-device-how-to-move-your-screen-license-onto-a-new-replacement-device).
  - Screenly: a pairing code, and on its Player Max a key pair in a TPM (https://www.screenly.io/docs/screens/setup/connect-a-screen/).

  An identity kept on the device moves with a copy of the device. Only Screenly's TPM-backed player says it holds a key that does not.
- **Standards on rotation and browser keys**: in C1 and D1.

## 4. What to do when a copy is found

| Response | For | Against | Recommended |
|---|---|---|---|
| An audit row | The record of each episode, with or without mail | Owners and Admins read the activity log, so until step 2 the row is left out of it (shared decision 16, item 8) | **Yes, step 1** (D3) |
| Show TINNOX staff | Licences are TINNOX's business, and staff can contact the customer | Until mail runs in production, only the staff tool and the API's log can show it | **Yes, step 1**: `licence-list`, the log, and the staff list's e-mail once mail runs |
| E-mail the organisation's licence contacts | A customer who did not copy the player learns of it, and the e-mail says what to do | A false alarm accuses a paying customer in writing; a customer who copied on purpose ignores it; needs mail in production (RES-114) | **Yes, step 2**, after a pilot confirms the threshold |
| A notice on the screen's page in the portal | Visible without mail, and stays while copies run | The same risk as the e-mail; a role-dependent sentence | **Yes, step 2** |
| Revoke automatically | Stops every copy at once | Also stops the real screen, which shows a pairing code, perhaps at a site nobody visits. The customer must pair again, and may copy again. A false alarm costs a dark screen | **No**. A person revokes |
| Count a detected copy as a screen in use | A copy then uses a licence, for new claims | A change to `sec.screens_in_use`, and it does not stop publishing to an organisation over its limit (RES-138) | **Not now**. Decide with real cases |
| Refuse the copy | Stops it | Only C1 or D can do this | Not with B |

## 5. Recommendation

1. **Build option B**: a run id in the heartbeat, and the server counts returns (section 6).
2. **Step 1, on detection**: one audit row per episode, written by a job that runs with or without mail; the episode in `licence-list` and in the API's log; one e-mail to the TINNOX staff list once mail runs.
3. **Step 2, after a pilot confirms the threshold**: one e-mail per episode to the organisation's licence contacts, and a notice on the screen's page, each worded by licence state. No automatic revocation in either step, and no automatic licence charge.
4. **Keep A4**, the play record overlap, as the log line it is. Build no A1, A2 or A3.
5. **Do not build C or D now.** Record D3b and D4 for the Linux plan's phase 4, beside encryption at rest (RES-104) and the hardware roots (CMS-64): it is the one measure that stops a changed copy of a Linux device. Revisit C1 only if changed copies are found.
6. **Narrow RES-137** to what B does not see (section 7), with the same owner and review date.

Why B. It catches every copy made by copying, which is all a customer needs to do to save a licence, on both players and on any network. Its false alarms need events that do not happen in practice. It needs one heartbeat field, a few columns on a table the heartbeat already writes, and one small job, with no new table, grant or `sec.*` function. It never refuses a report and never touches the credential, so it cannot unpair a real screen.

## 6. Design of option B

### 6.1 The protocol

- **The field.** `run`: a UUID, the id the page drew when it started. Required in the new version.
- **The version.** A new heartbeat version: version 2 plus `run`. The e-mail phase, built before this, changes the heartbeat without a new version: where a report names a publication, it also accepts the screen's holding id (its design, on branch `claude/licence-email-phase-76f996`, section 6.5). DEC-40 says "the Linux player's telemetry becomes heartbeat version 3", DEC-46 puts the LED output report in heartbeat version 3 (CMS-85), and both are deferred. Two ways (item 2 of section 8): number this version 3, and give the later work the next free number, which changes a clause of DEC-40 and of DEC-46; or number this version 4 and leave 3 reserved.
- **"Version 2 or later".** Every test of the version that means "a report that can carry an emergency message" reads "2 or later", not "2". There are three: the reply's `emergency` in the heartbeat route (`apps/api/src/routes/player.ts`), `claimedEmergencyId` (`packages/domain/src/delivery-state.ts`), and the choice of the schema a report is checked against (`packages/delivery/src/browser/browser-route.ts`), which names each version.
- **The reply** is the version 2 reply, unchanged. The new version carries `emergency` as version 2 does, and `reported_schema_version` stores it with no migration (0020 made it a bound, not a list). If one of the three places above still read "2", a report in the new version would get the version 1 reply, with no `emergency`, which the player refuses; or lose its acknowledgement of an emergency message; or get a 400.
- **Ignored reports.** A report ignored for a stale `seq` still records its run (section 6.3). It still changes nothing else, and its answer is unchanged.
- **Every other rule** of versions 1 and 2 holds unchanged: sequence, display, publications, shape, lock wait, rate limit, emergency messages.
- **Fallback.** A server without the new version answers 400 to it. The player then sends version 2, and asks in the new version again once an hour, as it does from 2 to 1 today (`apps/player-web/src/core/heartbeat.ts`, `V2_RETRY_MS`). The API with the new version is deployed before any player that sends it.
- **Reports without a run.** Versions 1 and 2 are still accepted, and their reports count as the run "none".

### 6.2 The player

- `apps/player-web`: draw the run once per page start, after leadership is won and before the first heartbeat; keep it in memory; send the new version. The Linux device's page is the same code: no supervisor change.
- Never store the run, never log it, never send it on another route.
- Tests: the id is the same for every report of one page and different after a reload; it never reaches IndexedDB or the state store; the fallback from the new version to 2 and then 1.

### 6.3 The server

**State**, on `display_delivery` (the row the heartbeat already locks), for the registration in `reporting_registration_id`:

| Column | Type | Meaning |
|---|---|---|
| `recent_runs` | `uuid[]`, at most 16, newest first; an element may be null | The runs seen. Null is "none" |
| `recent_runs_at` | `timestamptz[]`, the same length | The server time of each run's latest report |
| `run_returns` | `smallint`, 0 or more | Returns counted in the current window |
| `run_returns_since` | `timestamptz` | Start of the current 10-minute window |
| `copies_first_seen_at` | `timestamptz` | Start of the current episode |
| `copies_last_seen_at` | `timestamptz` | Latest time the threshold was met |
| `copies_recorded_for` | `timestamptz` | The `copies_first_seen_at` of the episode the `copy_episodes` job recorded (step 1, section 6.4) |
| `copies_alerted_for` | `timestamptz` | The `copies_first_seen_at` of the episode the display alerts job mailed to the customer (step 2; unused until then) |

With checks that NULL cannot pass (written `IS TRUE`, or on `NOT NULL` columns), or the catalogue test asks for entries in `packages/db/test/catalogue/null-passing-checks.ts` (CX-02): the two arrays of equal length, at most 16; `run_returns` `NOT NULL DEFAULT 0`, 0 or more. One partial index, on `(org_id)` where `copies_first_seen_at` is set, so the alert job's claim reads only displays with an episode (`display_delivery` has no index on `org_id` today).

**The rule**, a pure function in `packages/domain` (beside `reduceHeartbeat`), run on every report that passed every check that can refuse it: the credential, the schema, the display, and the publications, which since the e-mail phase accept the screen's holding id. It runs for a report accepted or ignored as stale:

1. A report of a registration other than `reporting_registration_id` (a new pairing) starts afresh: every run column is cleared, and so are the four `copies_*` columns (first seen, last seen, recorded for, alerted for; the approved text said three, and its own table lists four). The audit rows of earlier episodes stay, so `licence-list` still shows them (section 6.4).
2. Entries of `recent_runs` older than 10 minutes are dropped.
3. The report's run is X (`null` for a report without one). The previous report's run is the first entry of `recent_runs`.
4. **A return**: X differs from the previous run, and X is in `recent_runs`. Then, if `run_returns_since` is empty, or more than 10 minutes from now (ago, or ahead because the server's clock was set back), the window restarts (`run_returns = 1`, `run_returns_since = now`); otherwise `run_returns` goes up by one. ("Or ahead" is Michael's of 2026-12-27; before, "more than 10 minutes ago or empty".)
5. X moves to the front of `recent_runs`, with its time in `recent_runs_at` set to now, and when there are more than 16, the ninth newest is dropped. The eight newer entries keep a slow copy beside a player that restarts. The eight older ones are those that return when more than 16 copies report in turn; dropping the oldest would never let them.
6. **Copies seen**: `run_returns` reaches 10 within its window. A new episode starts (`copies_first_seen_at = now`) if `copies_first_seen_at` is empty, or the previous `copies_last_seen_at` is more than 24 hours from now (ago, or ahead because the server's clock was set back; "or ahead" is Michael's of 2026-12-27). Then `copies_last_seen_at = now`. The `copy_episodes` job records the new episode (section 6.4). The columns hold the latest episode only; its audit row outlives them.
7. "Now" is the API's clock at receipt, as `last_heartbeat_at` is. No player time takes part.

**The numbers, checked.**

- Two copies at 15 s each: nearly every report is a return, so 10 returns take about 75 to 90 seconds. A copy backing off to one report a minute still gives about 2 returns a minute: about 5 minutes.
- A restart gives no return, or a few when requests of the old run reach the server after the new run's first report. The browser player has one heartbeat in flight at a time and gives up on it after 15 s, but the server can still receive it later, and after a timeout more than one can be on its way. Ten returns in ten minutes would need several restarts in ten minutes, each followed by late requests of the page that stopped. A Linux trial of a release with the run, rolled back to one without, gives one or two (none, then X, then none).
- A crash loop (one start every 30 s on the device, `docs/linux-player-build-plan.md` section 14) gives new runs only: 0 returns.
- Three copies, or up to 16, all return. Of a larger group a part returns, and that is enough: 17 and 32 copies in a strict turn reach the threshold in the second round.
- After a crash loop the older eight places can hold runs that ended, for up to 10 minutes. A group of 9 to 16 copies is then seen in about six or seven minutes instead of half a minute.
- All copies of one credential share its limit of 120 heartbeats a minute, and a refused report does not count. A simulation of 2026-12-24 with that limit and the player's own waiting times (not a test) saw groups of 17 to 60 in about 30 seconds and 100 in a minute. It typically saw 300 in three minutes. Groups of 1,000 take longer, and some were not seen within half an hour.
- A copy that reports once a minute beside a player that restarts every 15 seconds is seen in about ten minutes.
- **The general limit** (the last line of RES-137, section 7): copies are seen only when all runs of one registration together make 10 returns within 10 minutes. A return may go uncounted when eight other runs report between two reports of a copy, once 16 are remembered; the runs of other copies count among the eight, as new starts do. A copy that is the only one to return is missed when it reports less often than about every 66 seconds, since that gives fewer than 10 returns in 10 minutes.

**Writes.**

- An accepted report: the existing `UPDATE` (`apps/api/src/routes/player.ts`) also writes the run columns, under the same condition that the registration is still active.
- An ignored report: one new `UPDATE` of the run columns only, under the same condition. Before slice 2 such a report wrote nothing.
- Audit: none. The heartbeat stays telemetry (D3), and its statement is unchanged. The `copy_episodes` job records each episode (section 6.4), as the offline alert's job records a screen that stopped reporting.
- No log line per report. One `info` line for each return, with the organisation, the display, the registration and the count, up to the tenth of a window: the pilot's log (section 6.7). One `warn` line, with the organisation, the display and the registration, when an episode starts; its count would always be ten. Both are written after the commit, and neither names a run. The heartbeat's own history (`heartbeat_log`) keeps the report as sent, its run included, for as long as it keeps any report.
- **The cost, measured** on 2026-12-26 with 2,000 screens in 20 organisations, on a developer's Mac, as the runtime role. The accepted report's `UPDATE` took a median of 0.34 ms before and 0.36 to 0.38 ms with the run columns, and up to 0.43 ms with 16 runs. The new `UPDATE` of an ignored report took 0.33 ms. Each finds its row by the primary key. The row grows from about 125 bytes to 190 with one run and 560 with 16. The partial index is not touched while no episode opens. In rounds of 6,000 updates on freshly packed pages, 97 to 99 % were heap-only before, 87 to 98 % with one run, and 77 % with 16, which only a player that restarts often reaches. One connection sent them all: the load of many screens at once is not measured.

**The status view (step 2).** `GET /api/displays/:id/status` gains `copies: { firstSeenAt, lastSeenAt } | null`, set while `copies_last_seen_at` is less than 24 hours old and belongs to the active registration. It is a contract change (`DeliveryStatusViewSchema`, `packages/contracts/src/status.ts:36`). The schema is also the item of `GET /api/displays/status` (`packages/contracts/src/status.ts:80-83`), and the portal checks responses against it strictly (`apps/portal/src/api/endpoints.ts`, `apps/portal/src/api/client.ts`). So a portal tab opened before the release shows errors on the screen pages until it is reloaded: a release note, as licence phase 1 had.

### 6.4 Recording, staff and customers

#### Step 1: record every episode, and show it to staff

**Why a job, not the heartbeat.** A route or job states either the audit actions it writes or one reason it writes none, never both (`apps/api/src/route-audit.ts:47-52`). The heartbeat states none, for telemetry (`:165`). The change refuses an action its statement does not name, and refuses "telemetry" from a route whose statement is not that reason (`packages/db/src/change.ts:327-343`). So the heartbeat cannot write an audit row on the runs that start an episode without changing that rule. Instead, a job records the episode, as the offline alert's job records a screen that stopped reporting. The rule is unchanged. Changing it is the other way, in item 5 of section 8.

**The job.** `copy_episodes`, a new row of `JOB_AUDIT` (`apps/api/src/route-audit.ts:223`) that states `org.licence_copies_seen`.

- **When it runs.** About once a minute, from `apps/api/src/main.ts`, beside housekeeping, **whether or not a mail server is configured**. The display alerts loop starts only with one (`apps/api/src/main.ts:196-197`, RES-114), so in production today it never runs.
- **How it runs.** Under a session lock of its own, a new name `copy_episodes` in `SessionLock` (`packages/db/src/session-lock.ts:24`), so that several API processes do not make the same pass. It goes over every organisation that `sec.display_alert_orgs` lists, an existing function whose register entry gains this caller. For each organisation it makes one change (`changeAsJob`):

```sql
UPDATE display_delivery dd SET copies_recorded_for = dd.copies_first_seen_at
WHERE dd.org_id = app_org_id()
  AND dd.copies_first_seen_at IS NOT NULL
  AND dd.copies_recorded_for IS DISTINCT FROM dd.copies_first_seen_at
  AND EXISTS (SELECT 1 FROM player_registration pr
              WHERE pr.id = dd.reporting_registration_id AND pr.org_id = dd.org_id
                AND pr.revoked_at IS NULL)
RETURNING dd.display_id, dd.copies_first_seen_at
```

The built statement also joins the display, its site and its organisation, to return their names for the staff e-mail. Its conditions are these.

- **One claim per episode.** The claim compares the episode's own time with itself, not with the job's clock, so two servers whose clocks differ cannot claim one episode twice. The offline alert claims by `offline_since` the same way.
- **The audit row.** Each claim writes one `org.licence_copies_seen` row before `COMMIT`: actor `system`, object the display, result `success`, detail `{ staff }` (the number of staff addresses to be mailed, 0 without mail; a refusal is only in the log). The activity route (`apps/api/src/routes/audit.ts`) leaves this action out of the customer's activity log until step 2. Shared decision 16 shows copy alerts only in the staff `licence-list` until the mail provider review passes, and this design keeps that until step 2 (item 8). From step 2 the log shows it in words that accuse nobody: "Two running copies of this screen's player were seen".
- **The log.** One `warn` line per claim, with the organisation id, the display id and the first-seen time. It is an operator's log, read by TINNOX staff only. Until mail runs in production, it is the one place where staff can see every organisation's copies at once; `licence-list` shows one organisation at a time.
- **Staff e-mail.** Once mail is configured, after every organisation of the run is recorded and the lock is free, so that a slow mail server delays no record of that run or of another instance (reworded 2026-12-26; approved: "after the commit"). This instance's own next run waits for the e-mails, at most 60 seconds for each, and a process that is killed while it mails loses the e-mails of that run it had not sent; the records and their log lines stay. One e-mail to each address of `LICENCE_STAFF_EMAILS`, the one TINNOX staff list for every licence matter, copy alerts included (shared decision 7, decided by Michael on 2026-12-18, "Approve all"). This design adds no setting of its own.
  - With no mail server, nothing is sent, and the claim and its row still commit. Until the mail provider review passes, copy alerts show only in `licence-list` (shared decision 16).
  - With mail and an empty list, the job still records, and logs one error for each run that recorded an episode. In production the notice job refuses to start in that state anyway (shared decision 7). The copy job never refuses to run, because its record must not depend on mail.
- **Locks.** The claim takes row locks on `display_delivery`, the first job to do so. Heartbeats wait behind its short transaction, for at most 5 s, then answer 503.
- **A concurrent revocation.** One that commits while the claim runs can still let the claim through, as the offline alert's own shortcut says. The cost is one stray row and one staff e-mail.

**The staff tool.** `licence-list --org <id>` (`scripts/lib/provision.ts:1385-1409`) also prints the organisation's copy episodes recorded or still seen in the last 30 days (Michael, 2026-12-27; before, only those recorded in them): screen, site and when each was recorded, or one line that says "none". An episode recorded earlier is printed when it is still the one on the screen's record and was seen in the last 30 days, so copies that go on do not drop off the list. It reads them from the `org.licence_copies_seen` audit rows of the named organisation; "recorded" is when the job wrote the row, normally up to a minute after the first sign. For the episode still on the screen's record it also prints last seen. An episode whose player was revoked or paired again before the job's next run has no row. No grant, no audit row of its own, no new command.

**Draft: to TINNOX staff.**

```
Subject: Copied player: display <display id>

Screen: <screen name>
Site: <site name>
Organisation: <organisation name> (<organisation id>)
First seen: <UTC time>

Two runs of this screen's player have been reporting in turn. Both use one
registration, which uses one licence. The reports are the player's own:
nothing on the server confirms what a panel shows. The customer has not
been told.
```

The subject names no customer text, as the update alert's does (`apps/api/src/alerts.ts:501-509`). "The customer has not been told" becomes "The organisation's licence contacts have been told" in step 2.

#### Step 2: tell the customer

**When.** After a pilot has run step 1 long enough to show that the threshold (item 4) raises no false alarm. Until then, no customer e-mail and no portal notice, because a false alarm would tell a paying customer in writing that they copied a player. The other way is to build step 2 now behind a runtime setting that starts off (item 11).

**The claim.** A new step of the display alerts job (`apps/api/src/alerts.ts`), in a change of its own after the update alerts, so its failure costs only itself. That job runs only with mail.

```sql
UPDATE display_delivery dd SET copies_alerted_for = dd.copies_first_seen_at
WHERE dd.org_id = app_org_id()
  AND dd.copies_first_seen_at IS NOT NULL
  AND dd.copies_alerted_for IS DISTINCT FROM dd.copies_first_seen_at
  AND dd.copies_last_seen_at > now() - interval '24 hours'
  AND EXISTS (SELECT 1 FROM player_registration pr
              WHERE pr.id = dd.reporting_registration_id AND pr.org_id = dd.org_id
                AND pr.revoked_at IS NULL)
RETURNING dd.display_id
```

- **Recent episodes only.** It claims an episode seen in the last 24 hours, by the database's clock. So when mail is first turned on in production, older episodes are not all mailed at once.
- **The audit row.** Each claim writes one `org.licence_copy_alert` row: actor `system`, object the display, result `success`, detail `{ recipients }`.
- **Who gets it.** The organisation's confirmed licence contacts (shared decision 6, decided by Michael on 2026-12-18, "Approve all"). TINNOX staff record them from the order, using work addresses, and each contact confirms their address with one click. Every path that creates a licence requires one, and copy alerts use the same list. Built by the e-mail phase. Not the screen alert addresses: those are for "not reporting". With no confirmed contact, nothing is sent: the claim and its row still commit, with `recipients: 0`, and staff have the episode from step 1.
- **One per episode.** An episode that goes on raises nothing more, and the notice stays in the portal.

**The advice depends on the licence state.** The job works the state out when it sends (`licenceStateOf`, `packages/domain/src/licence.ts`), from the screens in use against the limit. A pairing claim needs an active organisation and a free licence, and a revoked screen no longer counts as in use (section 2). So:

- **Active, with a licence free** (screens in use below the limit): revoke the player and pair the screen again.
- **Try-out, locked, or every licence in use:** contact TINNOX before revoking. Pairing again would be refused: in try-out or locked for want of a licence, over the limit for want of a free one. At the limit, another claim could take the licence the revocation frees. The screen would stay without content until TINNOX helps.

**Draft: to the organisation's licence contacts.**

```
Subject: Screen player running twice: <screen name>

Screen: <screen name>
Site: <site name>
Organisation: <organisation name>
First seen: <time at the site>

Two copies of this screen's player have been reporting at the same time. They
share one pairing, so the second copy shows this screen's content on another
device or browser without being paired as a screen of its own. Each screen
needs its own pairing, and uses one of your licences.

[Active, with a licence free:]
If nobody copied the player on purpose, an Owner or Admin can open the screen
and choose "Revoke player", then pair the screen again. Revoking stops every
copy.

[Otherwise:]
If nobody copied the player on purpose, contact TINNOX before you revoke it.
Your organisation cannot pair a screen again at the moment, so a revoked
screen would stay without content until it can.

Open the screen: <link>

You receive this because TINNOX has this address as a licence contact of
<organisation name>. To change it, ask TINNOX.
```

The footer is the e-mail phase's footer for licence contacts.

**Audit actions, both steps** (item 7). Each needs:

- its name in `AUDIT_ACTIONS` and a closed detail type (`packages/contracts/src/audit.ts`);
- its row in `OFF_ROUTE_AUDIT` and its job's row of `JOB_AUDIT` (`apps/api/src/route-audit.ts:181`, `:223`);
- its words in the portal's activity log (`apps/portal/src/lib/activity.ts`);
- a case in `tests/integration/audit-failure.test.ts`.

No migration: the action column's check is a pattern. The names follow shared decision 11, which Michael approved on 2026-12-18 ("Approve all"): every licence audit name takes the prefix `org.licence_*`. So the two actions are `org.licence_copies_seen` and `org.licence_copy_alert`, with the display as their object.

### 6.5 The portal (step 2)

On the screen's Overview tab (`apps/portal/src/features/displays/detail/OverviewTab.tsx`), while `copies` is set. Every role sees the first sentence:

> Two copies of this screen's player have been reporting at the same time (first seen ⟨time⟩, last seen ⟨time⟩).

Then one sentence, by role and licence state, read from the session's licence summary (`packages/contracts/src/licence.ts:124-134`):

- **Owners and Admins, active with a licence free:** "If nobody copied it on purpose, revoke the player and pair the screen again. Revoking stops every copy."
- **Owners and Admins, otherwise:** "If nobody copied it on purpose, contact TINNOX before revoking: your organisation cannot pair a screen again at the moment, so this screen would stay without content."
- **Editors and Viewers:** "If nobody copied it on purpose, tell an Owner or Admin."

**To correct before these words go back to Michael** (found 2026-12-26). Editors may revoke and pair too (`screen.pair`), so they need the first two sentences, and the e-mail's "an Owner or Admin" is too narrow. And in an active organisation, at or over its limit too, a new player can be paired for the same screen without revoking first, which stops the old player and needs no free licence (section 7.6 of `docs/security/operations-and-release-checklist.md`): "contact TINNOX before revoking" is needed only in try-out and while locked. Decide then too whether the activity log shows the rows recorded before step 2.

This is a role- and state-dependent sentence, which section 5 of `AGENTS.md` asks a reviewer to check. It is covered by the dialog and page scans, with a Viewer case and one case per state. Parked screens, built first, may change what "in use" means; the notice follows whatever the summary says.

### 6.6 Tests

**Step 1.**

- **Domain, unit and property tests** of the rule:
  - alternating runs reach the threshold;
  - restarts, crash loops and late reports never do;
  - "none" counts as a run;
  - a new registration starts afresh;
  - the window and the 24-hour episode;
  - 16 runs, and groups of 17 and 32 in a strict turn;
  - a copy at 15 s beside a player restarting every 30 s, and one at 60 s beside a player restarting every 15 s;
  - a copy returns after seven other runs and not after eight.
- **API, integration**, on a private database (never the shared `tinnox_test`):
  - two runs sending in turn open an episode within the threshold;
  - reports ignored as stale count, as two Linux copies send them after a restart;
  - a restart opens none;
  - a revoked registration's report writes nothing;
  - a re-pairing clears the state;
  - versions 1 and 2 still answer as before;
  - a report in the new version gets the version 2 reply with `emergency`;
  - a report naming the screen's holding id still counts its run;
  - the new version's 400 for a missing or malformed `run`.
- **The job, integration:**
  - one claim and one `org.licence_copies_seen` row per episode, with or without a mailer;
  - one staff e-mail per address once mail is configured;
  - a new episode after 24 hours, also when the clock was set back;
  - nothing for a revoked registration;
  - the activity route leaves `org.licence_copies_seen` out of the customer's activity log.
- **The staff tool:** `licence-list` prints the episodes of the named organisation only, an episode of the last 30 days whose screen has been paired again included, an older one only while it is still seen, a line for "none", and last seen only for the episode still on the screen's record.
- **End to end:** the test T7 has always named, "two contexts with one token". Two browser contexts run with one copied player storage, and the job's audit row appears.
- **Mutations** (`docs/security/mutations.json`):
  - the rule ignores returns;
  - ignored reports do not count;
  - a new registration keeps the old state;
  - the job claims an episode twice;
  - the job needs a mailer;
  - the activity log shows the step 1 row.

**Step 2.**

- **Integration:**
  - one claim, one `org.licence_copy_alert` row and one e-mail per licence contact, once per episode;
  - nothing for an episode last seen more than 24 hours ago;
  - the advice by licence state: active with a licence free, at the limit, over it, locked, try-out;
  - no licence contact.
- **Portal, component and accessibility:** the notice for each role and state.
- **Mutation:** the advice ignores the licence state.

### 6.7 Build slices

**Step 1** (fourth in the build order, after the e-mail phase):

1. **Contracts and domain**: the new heartbeat version and the rule. No behaviour change.
2. **Migration 0038 and the heartbeat**:
   - the columns and the writes, ignored reports included;
   - the version tests that become "2 or later";
   - the run counted after the holding-id check.
3. **The job**:
   - `copy_episodes`, its loop in `apps/api/src/main.ts` that needs no mailer, and its lock;
   - `org.licence_copies_seen`, left out of the customer's activity log;
   - the staff e-mail;
   - the log line;
   - the episodes in `licence-list`.
4. **The player**: the run and the new version. A `player-web` release, then a device release.
5. **Registers for step 1**:
   - the protocol document (section 8 of `docs/player-protocol-v1.md`);
   - T7 and T23;
   - control part B26.9;
   - RES-137 narrowed to its step 1 text;
   - RES-114 widened;
   - the release note of migration 0038, applied while the API is stopped (`docs/security/operations-and-release-checklist.md`);
   - the mutations of section 6.6;
   - the acceptance and end-to-end tests.

The API (slices 1 to 3) ships before any player that sends the new version (slice 4).

**The pilot.** Step 1 runs at the pilot's sites. The returns of every registration are logged (one line for each, up to the tenth of a window; section 7.6 of the operations checklist says how to read them), and the episodes are read with staff. Step 2 starts only on Michael's word that the threshold held.

**Step 2:**

6. **The customer claim**, `org.licence_copy_alert`, the texts by state, the status field, the portal notice, and `org.licence_copies_seen` shown in the activity log, with the release note to reload open portal tabs (grouped with other releases, shared decision 13). RES-137 then takes its step 2 text.

## 7. What it still does not catch: RES-137 narrowed

Proposed text of RES-137 after step 1 (item 16):

> A copied player uses no second licence. A copy is detected when both copies run a release that sends a run id, or one does and the other runs an older release, and both report at the same time (docs/licence-copied-players-design.md section 6). Each episode is recorded with an audit row and shown to TINNOX staff: in licence-list and in the API's log, and by e-mail to LICENCE_STAFF_EMAILS once the mail provider review passes (RES-114, shared decision 16). The customer sees nothing until step 2: no e-mail, no notice, and the row is left out of the activity log. Not detected:
> - a changed player (one that sends no heartbeat, or a new run with every report);
> - a browser extension or filtering proxy that blocks the heartbeats;
> - a copy that is offline;
> - two copies that both run a release older than the run id;
> - a copy that runs only while the original is off;
> - copies that return too seldom: copies are seen only when all players of one registration together make ten returns within ten minutes, a return being a player start that reports again after another one has reported. A return may go uncounted when eight other starts report between two reports of a copy, once 16 are remembered. A copy that is the only one to return is missed when it reports less often than about every 66 seconds.
>
> A detected copy keeps working until a person revokes the player. Binding the credential to the device would close the gap of a changed player on the Linux device (the Raspberry Pi's one-time-programmable key with secure boot, or a TPM, phase 4 of docs/linux-player-build-plan.md). The browser player cannot be bound.

After step 2, the sentence on the customer becomes: "The organisation's licence contacts are e-mailed once per episode, and the screen's page shows a notice; both advise revoking only when the organisation can pair the screen again."

## 8. What needs Michael's yes

**APPROVED by Michael, 2026-12-18.** He was asked: "Approve copied players' open items as recommended (step 1 now, step 2 after the pilot)?" He answered: "Approve all". With the shared decisions recorded below, every item of this section is decided as recommended. Three conditions come with it:

- **Item 2.** The version is 3. DEC-40, DEC-46 and `docs/player-protocol-v1.md` are reworded, in words he approves, when the single pass over the decision register reaches them.
- **Item 13.** The staff e-mail and the step 1 activity-log words are approved. Step 2's words (the customer e-mail, the portal notice and the activity-log line it shows) come back to him before step 2 is built.
- **Item 20.** Later work is recorded, with board cards only on his word.

The build order is parked screens, trials, the e-mail phase, then step 1 of this design. Step 2 is built after the pilot, on his word.

Each item has a recommendation. Items 6 to 9 are step 1's own; items 11 to 14 are step 2's.

**Shared decisions.** On 2026-12-18 Michael approved all sixteen shared decisions of the later licence phases, each as the cross-design decision sheet recommends: first 1, 2, 3, 11, 12, 13 and 15, then the other nine, each time with "Approve all". Seven of them touch this design:

- 6: licence e-mails, copy alerts included, go to the confirmed licence contacts;
- 7: `LICENCE_STAFF_EMAILS` is the one TINNOX staff list for every licence matter, copy alerts included;
- 11: licence audit names take `org.licence_*`;
- 12: one pass over the decision register, in build order;
- 13: releases that change what the portal reads are grouped, with one reload note each;
- 15: every new residual is reviewed on 2027-03-12;
- 16: one approval of the mail provider switches on production mail for notices, holds and copy alerts, and until then copy alerts show only in the staff `licence-list`.

They settle items 10, 12, 17 and 19, and parts of items 7, 8, 9, 14 and 16, marked **DECIDED** below. Shared decisions 1 to 5, 8, 9, 10 and 14 do not touch it.

| # | Item | Recommended | The other way |
|---|---|---|---|
| 1 | **The approach**: option B, two runs taking turns (sections 3.2 and 5), built in two steps: step 1 records copies and shows them to staff; step 2 tells the customer | Yes | C1 (rotate the token: stops changed copies, risks unpairing real screens); A4 as a sign (no protocol change, weaker); nothing (keep RES-137 as it is) |
| 2 | **Protocol amendment**: a new heartbeat version, version 2 plus `run`, reply unchanged, fallback to 2 then 1; every version test that means "can carry an emergency message" reads "2 or later"; the run is counted only after every check that can refuse the report, the e-mail phase's holding id included; an ignored report records its run (section 6.1) | Yes, as version 3. DEC-40 (the telemetry), DEC-46 (the LED output report, CMS-85) and `docs/player-protocol-v1.md:454` then say "a later heartbeat version", in words Michael approves. A later version carries `run` either way | Version 4, leaving 3 reserved and the decisions unchanged. The later version 3 must then carry `run` too, or devices that send it lose detection |
| 3 | **Migration 0038** (0031 when approved; the next free number on the day): eight columns on `display_delivery` (section 6.3), checks that NULL cannot pass, and one partial index, with a `-- Locks:` line and a `db/upgrade-tests.json` entry. No new table, no grant (`tinnox_app` already holds table-wide `INSERT`, `SELECT` and `UPDATE` on it), no `sec.*` function, no trigger. `copies_alerted_for` stays unused until step 2 | Yes | Step 2's column in a migration of its own |
| 4 | **The numbers**: 10 returns in 10 minutes; up to 16 runs remembered, and beyond that the ninth newest dropped (**changed** by Michael, 2026-12-24; it was the oldest); an episode ends after 24 hours without copies seen. The pilot logs returns before step 2 | Yes | Other numbers |
| 5 | **The audit rule stays as it is.** The heartbeat keeps its statement "none: telemetry", and the detection is recorded by the job of item 6 | Yes | Change the rule so a route may state actions and also a reason for runs that write none: `packages/db/src/change.ts:327-343`, the statement types and `OTHER_ROUTE_AUDIT` in `apps/api/src/route-audit.ts`, their tests (`apps/api/src/route-audit.test.ts`, the change's tests, `tests/integration/audit-failure.test.ts`) and a mutation. Then the heartbeat writes the row in the same transaction as the detection |
| 6 | **A new job, `copy_episodes`** (section 6.4): a `JOB_AUDIT` row, a loop in `apps/api/src/main.ts` that runs with or without a mail server, a new session lock name `copy_episodes`, and `sec.display_alert_orgs` called by one more job, the third (its register entry names it). The job's file is on two lint lists, `JOB_CHANGE_FILES` and `UNSCOPED_HELPER_FILES`, accepted by Michael on 2026-12-26 with a check that a listed file imports only the cross-organisation helpers its reason names | Yes | One loop for both jobs, which would change when the display alerts loop runs |
| 7 | **Two new audit actions**: `org.licence_copies_seen` (step 1, by the job; detail: the staff count) and `org.licence_copy_alert` (step 2, by the display alerts job; detail: the recipient count), with their contract types, statements, activity-log words and audit-failure cases. The names are **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 11: `org.licence_*`). The actions themselves still need his yes | Yes | |
| 8 | **Step 1's row in the customer's activity log.** Until the mail provider review passes, it is left out: copy alerts show only in the staff `licence-list`, **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 16). Still open: keep it out until step 2, with a filter on the activity route (`apps/api/src/routes/audit.ts`), then show it in words that accuse nobody | Yes | Show it from the review on, before step 2 |
| 9 | **Staff see copies before mail runs.** `licence-list` prints the organisation's episodes recorded or still seen in the last 30 days (**changed** by Michael, 2026-12-27, "Take all eight"; it was the episodes of the last 30 days), read inside the named organisation: **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 16); from the audit rows, with last seen only for the episode still on the screen's record: **DECIDED** by Michael, 2026-12-24. Still open: the API logs one warning per episode with the organisation and display ids, the one view across organisations | Yes | No log line: `licence-list` only |
| 10 | **The staff address list**: `LICENCE_STAFF_EMAILS`, the one TINNOX staff list for every licence matter. This design adds no setting of its own, and `PLAYER_COPY_ALERT_EMAILS` is not added. **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 7) | **DECIDED** | |
| 11 | **Step 2 waits for the pilot**: built only after Michael says the threshold held | Yes | Build it now behind a runtime setting that starts off (a new name in `RUNTIME_ENV_NAMES`) |
| 12 | **Step 2's recipients**: the organisation's confirmed licence contacts, not the screen alert addresses. **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 6) | **DECIDED** | |
| 13 | **The words**: the staff e-mail; the customer e-mail and the portal notice, whose advice depends on licence state (revoke and pair again only when active with a licence free, otherwise contact TINNOX first); the activity-log lines of both actions (sections 6.4 and 6.5) | Approve the drafts, or change them | |
| 14 | **The status contract**: `copies` in `DeliveryStatusView` (step 2), also the item of the screens list's status; a release note to reload open portal tabs, grouped with other releases. The grouping, one reload note for each group, is **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 13). The field itself still needs his yes | Yes | No portal notice: e-mail only |
| 15 | **On detection**: no automatic revocation, no licence counted; staff contact the customer. Counting a copy against the licence (`sec.screens_in_use`) is decided later, with real cases | Yes | Count it now (a `sec.*` change) |
| 16 | **RES-137 narrowed** to the text of section 7 after step 1 (its last limit reworded by Michael, 2026-12-24, "Accept all nine"), and again after step 2; owner Michael. The review date, 2027-03-12, is **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 15). The text still needs his yes | Yes | Retire it (not honest: section 7's gaps stay) |
| 17 | **RES-114 widened** to name the copy e-mails: without a mail server none is sent. One approval turns on production mail for notices, holds and copy alerts together, and until then copy alerts show only in `licence-list`. Step 1's record commits without mail. **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 16) | **DECIDED** | |
| 18 | **Control and threats**: control part B26.9 (copies detected and recorded) with tagged tests and mutations; T7 and T23 updated; the T7 test "two contexts with one token" run at last | Yes | A part of B6 instead |
| 19 | **A decision-register row**, for Michael's words, drafted in one pass over the register in build order. The single pass is **DECIDED** by Michael, 2026-12-18 ("Approve all", shared decision 12). Nobody edits `docs/decisions-2026-11.md` without his ask | **DECIDED** | |
| 20 | **Later work, recorded not built**: <ul><li>D3b (the Pi's board key with secure boot) or D4 (a TPM board), in one design with the Linux plan's phase 4 (encryption at rest) and CMS-64;</li><li>C1, or a durable C2, if changed copies are found;</li><li>A4 (overlapping play records) as a sign in the same episode, if copies that block only the heartbeat are found.</li></ul> | Yes. Board cards only on Michael's words | Build C1 now |
| 21 | **AGENTS.md**: no change | Agree | |

## 9. Not researched, or not confirmed

- **Read through a summary, not word for word.** RFC 9700 section 4.14.2, RFC 10017 section 8.6 and WebAuthn Level 3 section 6.3.3: a second reader opened each page again, and the summary it got gave the wording cited. Web Crypto section 6.2 and RFC 10017 section 5.1.2 were read word for word. The pages of Raspberry Pi, Infineon, the TCG, AWS, Microsoft, Android and the signage vendors in sections 3.4 and 3.6 were read once, through a fetch tool that summarises, and not checked by a second reader.
- **Searched for and not found** on a vendor's or standards body's page:
  - a grace period, or how to survive a lost reply, for token rotation (RFC 6749, RFC 9700, RFC 10017);
  - Device Bound Session Credentials on Linux, or for a credential in a header;
  - a signage vendor's page on detecting two players on one identity at once, and what Xibo does when two players share a hardware key;
  - whether `rpi-otp-private-key` accepts a chosen key, and any Raspberry Pi statement about cloned cards.
- **Not read.** OWASP's pages, Intune's own pages, the tpm2-software documentation, and pages that could not be fetched.
- **Not measured: unverified pending runtime.** Nothing was built or run for the text of 2026-12-18. Every number in section 6.3 but the cost of the write is derived from the code, not measured: the spacing of two real copies' reports, the returns per minute, whether a request of a page that stopped reaches the server after the next page's first report, and the load of many screens at once. So is the claim that NTP keeps clocks to tens of milliseconds, which is general knowledge, not measured on the device's `timesyncd`. The pilot should log returns before the threshold is trusted (item 4). Also not checked: how PostgreSQL re-checks the claim's `EXISTS` against a revocation that commits during it.
- **Not designed here.** A player that shows a notice when a copy is found; counting a copy against the licence (item 13); how the e-mail phase (another branch) sends mail, which may change the sender of these alerts.
