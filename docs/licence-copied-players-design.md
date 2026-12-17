# Copied players: detection design

Date: 2026-12-17. Branch: `claude/licence-copied-players-635ddc`. Board: none yet (the work that residual RES-137 and section 3.6 of `docs/licence-phase-1-build-spec.md` leave for later). Status: **PROPOSED**. Nothing is built. Section 8 lists what Michael must approve before anything is.

**How to read this.** Section 0 is the whole thing in plain words. Section 1 is the problem, and section 2 is what the code does today. Section 3 compares the ways to detect or stop a copy. Section 4 compares what to do when one is found. Section 5 is the recommendation, and section 6 is its design, for the engineers and the reviewer. Section 7 is what it still does not catch. Section 8 lists what needs Michael's yes, and section 9 what was not researched.

**How to read the evidence.** A path such as `apps/api/src/routes/player.ts:720` is a file and line at commit `24e2171` (`origin/main` on 17 December 2026). A web address is a vendor's or a standards body's own page, read on 17 December 2026. "Unverified pending runtime" marks something read in the code and not yet run.

## 0. Summary

1. **A copy of a paired player works.** A player's credential is a random token in its storage. Copy the storage (a Chrome profile, or a Linux device's card) and the copy shows the same screen's content on a second screen. The licence counts registrations, so the copy uses no second licence (RES-137).
2. **Nothing notices today.** A copy's reports are either accepted in turn with the original's, or ignored, and neither leaves a trace. A player's sequence number is its own clock time, so two browser copies take turns and both are accepted. On the Linux device the number can run up to an hour ahead of the clock after a restart, so the other copy's reports are ignored for up to an hour, and an ignored report stores nothing. The only sign is a warning in the log when play records of one screen overlap.
3. **Recommended: each run of the player gets a random id, and the server watches for two runs that take turns.** A run is one start of the player page. The id is drawn at start and kept only in memory, so a copied profile or card does not carry it. A restart gives a new run, and the old one never comes back. A copy is a second run that keeps coming back. One new field in the heartbeat, and a few new columns in an existing table. No new table, no grant and no `sec.*` function.
4. **On detection: tell people, do not cut anyone off.** E-mail the organisation's alert addresses and TINNOX staff once, show a notice on the screen's page in the portal, and write an audit row. Revoking stays a person's act. Automatic revocation would also stop the real screen, and could do so at a site nobody visits.
5. **What it cannot catch.** A player someone has changed, or whose reports someone blocks (with a browser extension, say). Copies where both run software older than the release that sends the id. A copy that only runs while the original is off. Catching a changed player needs the credential bound to the device. The browser player cannot have that; the Raspberry Pi could, with its one-time-programmable key and secure boot. That belongs with the Linux plan's phase 4, not here.
6. **Rejected for now.** Rotating the credential on every heartbeat would also stop a changed copy that never reports. But a player whose storage lost its newest token (a power cut, a restored backup) would wipe itself and show a pairing code. It also needs a `sec.*` change, a change to the guard that keeps a credential fixed, and either an exemption from auditing or thousands of audit rows per screen per day.
7. **RES-137 narrows, it does not go.** After the build it says what is detected and what is not (section 7).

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
| Customer alerts: confirmed `alert_recipient` addresses, claimed and audited in the display alerts job about once a minute, mailed after the commit | `apps/api/src/alerts.ts:94-155`, `:204-311` | The copy alert can reuse the job, the claim pattern and the recipients |
| Staff alerts: `PLAYER_UPDATE_ALERT_EMAILS`, the player update alert | `apps/api/src/config.ts:228`; `apps/api/src/alerts.ts:322-406` | The pattern for a TINNOX staff list |
| The alert job runs only with a mail server, and production refuses one until `REVIEWED_SMTP_HOSTS` lists it | RES-114; `docs/linux-player-update-design.md:674` | Until then a copy alert would not run in production (section 7) |
| Revoking is "Revoke player", for Owners and Admins (`screen.pair`) | `apps/api/src/auth/permissions.ts:166-170`; `packages/domain/src/permissions.ts:41-45` | The action the alert points to |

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
- Three or more copies: the same, as long as the server remembers more runs than there are copies (16, section 6.3).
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
| E-mail the organisation's confirmed alert addresses | A customer who did not copy the player learns of it; the e-mail says what to do | A customer who copied on purpose ignores it; needs mail in production (RES-114) | **Yes** |
| E-mail TINNOX staff | Licences are TINNOX's business; staff can contact the customer; it reaches staff for every organisation, which no staff command can list today | Staff work; staff addresses are configuration | **Yes** |
| A notice on the screen's page in the portal | Visible without mail; stays while copies run | A portal change, and a role-dependent sentence | **Yes** |
| An audit row | The record of each episode, read by Owners and Admins in the activity log, with or without mail | Two more actions: one at detection, one for the e-mail | **Yes** (D3) |
| Revoke automatically | Stops every copy at once | Also stops the real screen, which shows a pairing code, perhaps at a site nobody visits. The customer must pair again, and may copy again. A false alarm costs a dark screen | **No**. A person revokes |
| Count a detected copy as a screen in use | A copy then uses a licence, for new claims | A change to `sec.screens_in_use`, and it does not stop publishing to an organisation over its limit (RES-138) | **Not now**. Decide with real cases |
| Refuse the copy | Stops it | Only C1 or D can do this | Not with B |

## 5. Recommendation

1. **Build option B**: a run id in the heartbeat, and the server counts returns (section 6).
2. **On detection**: one e-mail per episode to the organisation's confirmed alert addresses and to TINNOX staff, one audit row, and a notice on the screen's page. No automatic revocation, and no automatic licence charge.
3. **Keep A4**, the play record overlap, as the log line it is. Build no A1, A2 or A3.
4. **Do not build C or D now.** Record D3b and D4 for the Linux plan's phase 4, beside encryption at rest (RES-104) and the hardware roots (CMS-64): it is the one measure that stops a changed copy of a Linux device. Revisit C1 only if changed copies are found.
5. **Narrow RES-137** to what B does not see (section 7), with the same owner and review date.

Why B. It catches every copy made by copying, which is all a customer needs to do to save a licence, on both players and on any network. Its false alarms need events that do not happen in practice. It needs one heartbeat field, a few columns on a table the heartbeat already writes, and no new table, grant, lock name or `sec.*` function. It never refuses a report and never touches the credential, so it cannot unpair a real screen.

## 6. Design of option B

### 6.1 The protocol

- **The field.** `run`: a UUID, the id the page drew when it started. Required in the new version.
- **The version.** A new heartbeat version: version 2 plus `run`. DEC-40 says "the Linux player's telemetry becomes heartbeat version 3", and that work is deferred (`docs/linux-player-build-plan.md` section "Phase 4"). Two ways (item 2 of section 8): number this version 3, and give the telemetry the next free number when it is designed, which changes one clause of DEC-40; or number this version 4 and leave 3 to the telemetry, with no change to DEC-40.
- **The reply** is the version 2 reply, unchanged. The new version carries `emergency` as version 2 does, and `reported_schema_version` stores it with no migration (0020 made it a bound, not a list). Two places test for version 2 exactly and must test for 2 or more: `apps/api/src/routes/player.ts:798` and `claimedEmergencyId` (`packages/domain/src/delivery-state.ts:128-131`). Otherwise a report in the new version would get the version 1 reply, with no `emergency`, which the player refuses.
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
| `copies_alerted_for` | `timestamptz` | The `copies_first_seen_at` of the episode the alert job claimed (section 6.4) |

With checks that NULL cannot pass (written `IS TRUE`, or on `NOT NULL` columns), or the catalogue test asks for entries in `packages/db/test/catalogue/null-passing-checks.ts` (CX-02): the two arrays of equal length, at most 16; `run_returns` `NOT NULL DEFAULT 0`, 0 or more. One partial index, on `(org_id)` where `copies_first_seen_at` is set, so the alert job's claim reads only displays with an episode (`display_delivery` has no index on `org_id` today).

**The rule**, a pure function in `packages/domain` (beside `reduceHeartbeat`), run on every report that passed the credential, the display check, the publication check and the schema, accepted or ignored as stale:

1. A report of a registration other than `reporting_registration_id` (a new pairing) starts afresh: every run column is cleared, and so are the three `copies_*` columns.
2. Entries of `recent_runs` older than 10 minutes are dropped.
3. The report's run is X (`null` for a report without one). The previous report's run is the first entry of `recent_runs`.
4. **A return**: X differs from the previous run, and X is in `recent_runs`. Then, if `run_returns_since` is more than 10 minutes ago or empty, the window restarts (`run_returns = 1`, `run_returns_since = now`); otherwise `run_returns` goes up by one.
5. X moves to the front of `recent_runs`, with its time in `recent_runs_at` set to now, and the oldest entry beyond 16 is dropped.
6. **Copies seen**: `run_returns` reaches 10 within its window. A new episode starts (`copies_first_seen_at = now`) if `copies_first_seen_at` is empty, or the previous `copies_last_seen_at` is more than 24 hours old. Then `copies_last_seen_at = now`. The report that starts an episode also writes one audit row (below).
7. "Now" is the API's clock at receipt, as `last_heartbeat_at` is. No player time takes part.

**The numbers, checked.**

- Two copies at 15 s each: nearly every report is a return, so 10 returns take about 75 to 90 seconds. A copy backing off to one report a minute still gives about 2 returns a minute: about 5 minutes.
- A restart gives no return, or a few when requests of the old run reach the server after the new run's first report. The browser player has one heartbeat in flight at a time and gives up on it after 15 s, but the server can still receive it later, and after a timeout more than one can be on its way. Ten returns in ten minutes would need several restarts in ten minutes, each followed by late requests of the page that stopped. A Linux trial of a release with the run, rolled back to one without, gives one or two (none, then X, then none).
- A crash loop (one start every 30 s on the device, `docs/linux-player-build-plan.md` section 14) gives new runs only: 0 returns.
- Three copies, or up to 16, all return. More than 16 copies of one registration that report in a strict cycle would never return; section 7 says so.

**Writes.**

- An accepted report: the existing `UPDATE` (`apps/api/src/routes/player.ts:844-869`) also writes the run columns, under the same condition that the registration is still active.
- An ignored report: one new `UPDATE` of the run columns only, under the same condition. Today such a report writes nothing.
- Audit: the heartbeat stays telemetry (D3), except for the report that starts an episode. That change writes one `display.copies_seen` row (actor the player's registration, object the display, detail the return count), so a copy is on record without mail. The heartbeat's statement in `OTHER_ROUTE_AUDIT` (`apps/api/src/route-audit.ts:165`, today `noAudit('telemetry')`) gains that action.
- No log line per report. One `warn` line, with the display, the registration and the count, when an episode starts.

**The status view.** `GET /api/displays/:id/status` gains `copies: { firstSeenAt, lastSeenAt } | null`, set while `copies_last_seen_at` is less than 24 hours old and belongs to the active registration. It is a contract change (`DeliveryStatusViewSchema`, `packages/contracts/src/status.ts:36`). The schema is also the item of `GET /api/displays/status` (`packages/contracts/src/status.ts:80-83`), and the portal checks responses against it strictly (`apps/portal/src/api/endpoints.ts`, `apps/portal/src/api/client.ts`). So a portal tab opened before the release shows errors on the screen pages until it is reloaded: a release note, as licence phase 1 had.

### 6.4 The alert

**The claim.** A new step of the display alerts job (`apps/api/src/alerts.ts`), in a change of its own after the update alerts, so its failure costs only itself:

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

One claim per episode, so one e-mail per episode. The claim compares the episode's own time with itself, not with the job's clock, so two servers whose clocks differ cannot claim one episode twice (the offline alert claims by `offline_since` the same way). It claims only an episode seen in the last 24 hours, by the database's clock. So when mail is first turned on in production, episodes recorded before then are not all mailed at once. A revocation that commits while the claim runs can still let one e-mail go, as the offline alert's own shortcut says. The claim takes row locks on `display_delivery`, the first job to do so: heartbeats wait behind its short transaction (5 s at most, then 503). An episode that goes on raises nothing more, and the notice stays in the portal.

**The audit rows.** Two new actions (item 6 of section 8):

- `display.copies_seen`, written by the heartbeat's change that starts an episode (section 6.3). It is on record without mail.
- `display.copy_alert`, written by `changeAsJob` before `COMMIT`, with the claim: actor `system`, object the display, result `success`, detail `{ recipients, staff }` (two counts, no address, no run id).

Each needs:

- its name in `AUDIT_ACTIONS` and a closed detail type (`packages/contracts/src/audit.ts`);
- its statement: the heartbeat's entry in `OTHER_ROUTE_AUDIT`, or `OFF_ROUTE_AUDIT` and `JOB_AUDIT.display_alerts` (`apps/api/src/route-audit.ts:165`, `:181`, `:223`);
- its words in the portal's activity log (`apps/portal/src/lib/activity.ts`);
- a case in `tests/integration/audit-failure.test.ts`.

No migration: the action column's check is a pattern.

**The e-mails**, sent after the commit, at most once, unretried, as the other alerts:

- To each confirmed `alert_recipient` address of the organisation, whatever the screen's own alert settings: those are for "not reporting", and a copy is another matter.
- To each address of a new staff list, `PLAYER_COPY_ALERT_EMAILS` (item 7). With no staff list, the customer's e-mail still goes, and the job logs one error per organisation, as the update alert does.

**Draft: to the organisation.**

```
Subject: Screen player running twice: <screen name>

Screen: <screen name>
Site: <site name>
Organisation: <organisation name>
First seen: <time at the site>

Two copies of this screen's player have been reporting at the same time. They share
one pairing, so the second copy shows this screen's content on another device or
browser without being paired as a screen of its own.

If you meant to add a screen, add it in TINNOX CMS and pair it there: each screen
needs its own pairing, and uses one of your licences.
If nobody copied the player on purpose, an Owner or Admin can open the screen and
choose "Revoke player", then pair the screen again. Revoking stops every copy.

Open the screen: <link>

<the usual footer>
```

**Draft: to TINNOX staff.**

```
Subject: Copied player: display <display id>

Screen: <screen name>
Site: <site name>
Organisation: <organisation name> (<organisation id>)
First seen: <UTC time>

Two runs of this screen's player have been reporting in turn. Both use one
registration, which uses one licence. The reports are the player's own:
nothing on the server confirms what a panel shows.
```

The subject of the staff e-mail names no customer text, as the update alert's does (`apps/api/src/alerts.ts:501-509`).

### 6.5 The portal

On the screen's Overview tab (`apps/portal/src/features/displays/detail/OverviewTab.tsx`), while `copies` is set:

- For Owners and Admins: "Two copies of this screen's player have been reporting at the same time (first seen \<time\>, last seen \<time\>). If nobody copied it on purpose, revoke the player and pair the screen again. Revoking stops every copy."
- For Editors and Viewers: the same first sentence, then "If nobody copied it on purpose, ask an Owner or Admin to revoke the player."

A role-dependent sentence, which section 5 of `AGENTS.md` asks a reviewer to check. Under the dialog and page scans, with a Viewer case.

### 6.6 Tests

- **Domain, unit and property tests** of the rule: alternating runs reach the threshold; restarts, crash loops and one late report never do; "none" counts as a run; a new registration starts afresh; the window and the 24-hour episode; 16 runs.
- **API, integration** (a private database, never the shared `tinnox_test`): two runs sending in turn open an episode within the threshold, with one `display.copies_seen` row; reports ignored as stale count, as two Linux copies after a restart send them; a restart opens none; a revoked registration's report writes nothing; a re-pairing clears the state; versions 1 and 2 still answer as before; a report in the new version gets the version 2 reply with `emergency`; the new version's 400 for a missing or malformed `run`.
- **Alert, integration**: one claim, one audit row, one e-mail per address and per staff address, once per episode; a new episode after 24 hours; nothing for an episode last seen more than 24 hours ago; nothing for a revoked registration; no staff list.
- **Portal, component and accessibility**: the notice for each role.
- **End to end**: the test T7 has always named, "two contexts with one token": two browser contexts with one copied player storage, and the alert e-mail in the test mailer.
- **Mutations** (`docs/security/mutations.json`): the rule ignores returns; ignored reports do not count; a new registration keeps the old state; the claim ignores the episode.

### 6.7 Build slices

1. **Contracts and domain**: the new heartbeat version, the rule, the status field. No behaviour change.
2. **Migration and API**: the columns (migration number: the next free one when the slice merges; sibling licence branches may take 0027 first), the writes, `display.copies_seen`, the version tests that become "2 or more", the status view.
3. **The alert**: the claim, the audit action, the staff list, the e-mails.
4. **The portal notice.**
5. **The player**: the run and the new version, a `player-web` release, then a device release.
6. **Registers**: the protocol document (section 8 of `docs/player-protocol-v1.md`), T7 and T23, a control part (item 11), RES-137 narrowed, and the acceptance and end-to-end tests.

The API (slices 1 to 4) ships before any player that sends the new version (slice 5).

## 7. What it still does not catch: RES-137 narrowed

Proposed text of RES-137 after the build (item 10):

> A copied player uses no second licence. A copy is detected when both copies run a release that sends a run id, or one does and the other runs an older release, and both report at the same time (docs/licence-copied-players-design.md section 6). The detection is audited, and the organisation's alert addresses and TINNOX staff are e-mailed once. Not detected: a changed player (one that sends no heartbeat, or a new run with every report); a browser extension or filtering proxy that blocks the heartbeats; a copy that is offline; two copies that both run a release older than the run id; a copy that runs only while the original is off; more than 16 copies of one registration reporting in a strict cycle. A detected copy keeps working until a person revokes the player. Until the alert job runs in production (RES-114), no e-mail goes: a copy shows in the portal, the audit log and the API's log. Binding the credential to the device would close the gap of a changed player on the Linux device (the Raspberry Pi's one-time-programmable key with secure boot, or a TPM, phase 4 of docs/linux-player-build-plan.md); the browser player cannot be bound.

## 8. What needs Michael's yes

Each item has a recommendation. Nothing is built until he answers.

| # | Item | Recommended | The other way |
|---|---|---|---|
| 1 | **The approach**: option B, two runs taking turns (sections 3.2 and 5) | Yes | C1 (rotate the token: stops changed copies, risks unpairing real screens); A4 as an alert (no protocol change, weaker); nothing (keep RES-137 as it is) |
| 2 | **Protocol amendment**: a new heartbeat version, version 2 plus `run`, reply unchanged, fallback to 2 then 1; an ignored report records its run (section 6.1) | Yes, as version 3. Two decided rows already name version 3 for later work: DEC-40 ("the Linux player's telemetry becomes heartbeat version 3") and DEC-46 (the LED output report, CMS-85), and so does `docs/player-protocol-v1.md:454`. All three would then say "a later heartbeat version", in words Michael approves. A later version carries `run` either way | Version 4, leaving 3 reserved and the decisions unchanged. The later version 3 must then carry `run` too, or devices that send it lose detection |
| 3 | **Migration**: seven columns, their checks (none that NULL passes) and one partial index on `display_delivery` (section 6.3), with a `-- Locks:` line and a `db/upgrade-tests.json` entry. No new table, no grant (`tinnox_app` already holds table-wide `INSERT`, `SELECT` and `UPDATE` on it), no `sec.*` function, no trigger | Yes | A table of its own, which needs grants |
| 4 | **The numbers**: 10 returns in 10 minutes; up to 16 runs remembered; an episode ends after 24 hours without copies seen | Yes, to be tuned from what the pilot shows | Other numbers |
| 5 | **On detection** (section 4): e-mail the organisation's confirmed alert addresses, whatever the screen's alert settings, and TINNOX staff; a portal notice; no automatic revocation; no licence counted | Yes | Staff only; or revoke automatically (not recommended) |
| 6 | **Two new audit actions** (section 6.4): `display.copies_seen`, written by the heartbeat that starts an episode (detail: the return count), and `display.copy_alert`, written by the display alerts job (system; detail: the two recipient counts). With their contract types, statements, activity-log words and audit-failure cases. The heartbeat's statement changes from "telemetry, no audit" to "telemetry, and this one action" | Yes | `display.copy_alert` alone: then nothing is on record until mail runs in production (RES-114) |
| 7 | **New runtime setting** `PLAYER_COPY_ALERT_EMAILS`, a name in `RUNTIME_ENV_NAMES`, for the staff addresses | Yes, a list of its own, which may hold the same addresses as `PLAYER_UPDATE_ALERT_EMAILS` | Reuse `PLAYER_UPDATE_ALERT_EMAILS` |
| 8 | **The words**: the two e-mails (section 6.4), the portal notice (section 6.5), and the activity-log lines of the two new actions, including whether a customer's Owners and Admins see that TINNOX staff were told | Approve the drafts, or change them. Show the staff count: there is nothing to hide | Show only the customer's own count |
| 9 | **The status contract**: `copies` in `DeliveryStatusView`, which is also the item of the screens list's status; a release note to reload open portal tabs | Yes | No portal notice: e-mail only |
| 10 | **RES-137 narrowed** to the text of section 7, owner Michael, review date kept (2027-03-12) | Yes | Retire it (not honest: section 7's gaps stay) |
| 11 | **Control and threats**: a new part of control B26 (B26.6, copies detected and reported) with tagged tests and mutations; T7 and T23 updated; the T7 test "two contexts with one token" run at last | Yes | A part of B6 instead |
| 12 | **A decision-register row** for this design: an agent drafts it in a separate file, Michael approves the words, nobody edits `docs/decisions-2026-11.md` without his ask | Draft it in the last slice | No row: the design document is enough |
| 13 | **What a detected copy means commercially**: staff contact the customer; counting a copy against the licence (`sec.screens_in_use`) is decided later, with real cases | Yes | Count it now (a `sec.*` change) |
| 14 | **Later work, recorded not built**: D3b (the Pi's board key with secure boot) or D4 (a TPM board), in one design with the Linux plan's phase 4 (encryption at rest) and CMS-64; C1, or a durable C2, if changed copies are found; A4 (overlapping play records) as a sign in the same episode, if copies that block only the heartbeat are found | Yes. Board cards only on Michael's words | Build C1 now |
| 15 | **RES-114 widened** to name the copy alert: without a mail server nothing is claimed or mailed for it. The detection's own audit row (item 6) still commits | Yes | |
| 16 | **AGENTS.md**: no change | Agree | |

## 9. Not researched, or not confirmed

- **Read through a summary, not word for word.** RFC 9700 section 4.14.2, RFC 10017 section 8.6 and WebAuthn Level 3 section 6.3.3: a second reader opened each page again, and the summary it got gave the wording cited. Web Crypto section 6.2 and RFC 10017 section 5.1.2 were read word for word. The pages of Raspberry Pi, Infineon, the TCG, AWS, Microsoft, Android and the signage vendors in sections 3.4 and 3.6 were read once, through a fetch tool that summarises, and not checked by a second reader.
- **Searched for and not found** on a vendor's or standards body's page:
  - a grace period, or how to survive a lost reply, for token rotation (RFC 6749, RFC 9700, RFC 10017);
  - Device Bound Session Credentials on Linux, or for a credential in a header;
  - a signage vendor's page on detecting two players on one identity at once, and what Xibo does when two players share a hardware key;
  - whether `rpi-otp-private-key` accepts a chosen key, and any Raspberry Pi statement about cloned cards.
- **Not read.** OWASP's pages, Intune's own pages, the tpm2-software documentation, and pages that could not be fetched.
- **Not measured: unverified pending runtime.** Nothing was built or run for this document. Every number in section 6.3 is derived from the code, not measured: the spacing of two real copies' reports, the returns per minute, whether a request of a page that stopped reaches the server after the next page's first report, and what the extra write costs. So is the claim that NTP keeps clocks to tens of milliseconds, which is general knowledge, not measured on the device's `timesyncd`. The pilot should log returns before the threshold is trusted (item 4). Also not checked: whether the end-to-end test can copy one player's IndexedDB into a second browser context, and how PostgreSQL re-checks the claim's `EXISTS` against a revocation that commits during it.
- **Not designed here.** A player that shows a notice when a copy is found; counting a copy against the licence (item 13); how the e-mail phase (another branch) sends mail, which may change the sender of these alerts.
