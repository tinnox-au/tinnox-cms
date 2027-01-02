# Linux player: updates without a visit (design for step 15)

Status: **DECIDED** (DEC-39 of `docs/decisions-2026-11.md`): Michael took every recommendation of section 1 on 4 December 2026 (board card CMS-55: "accept recommendations"), with two refinements recorded in DEC-39: U1's key service is AWS KMS with plain Ed25519 (`ECC_NIST_EDWARDS25519`, `ED25519_SHA_512`, `MessageType: RAW`), so the launcher accepts Ed25519 only and the P-256 question of section 3.3 is closed; and until three YubiKey 5 keys are bought, the pilot's root is one offline development key file, which a build check refuses in a field image. The build is step 15 of the plan (board card CMS-59). Written on tree `ef1bc70` (`feat/linux-player-watchdog-clock`), with step 12 (the watchdog ladder) and step 16 (the clock) as built. Plan: `docs/linux-player-build-plan.md`, step 15. Acceptance tests: UPD-02, UPD-03 and UPD-04 of `docs/acceptance-tests.md`.

## 0. Summary

- A **release** is one signed set of files: the device bundle and the supervisor together.
- The **launcher** is a small fixed program in the image. It picks the release to run and takes a bad one back.
- A **trial** is the first run of a new release, before it is confirmed.
- **Unverified** marks a statement nobody ran or read in a primary source; section 12 lists them. Paths that do not exist yet are proposals; the server side of section 9 is built, and section 14 says how.

**The design in one paragraph.** A release is a directory of files with one signed manifest. The supervisor downloads a new release in the background, checks its signature and every hash, and puts it beside the running one on `/data`. Inside the update window it asks the launcher to try it. The launcher, which is in the image and never updates, checks the release again, starts it and waits for a verdict. Four alive reports from the new bundle, in a healthy state, confirm it. A clear failure brings the previous release back within two minutes. Nothing is replaced in place: a start runs one whole, checked release directory, or another one.

**What the plan's row does not say.**

1. A device flashed without the launcher cannot be updated by this design. When the launcher enters the image is decision U9.
2. The supervisor makes outbound requests for the first time. Until now it only listened on loopback. (Since board card CMS-63 a third fixed program in the image, the fetcher, makes them for it, and the supervisor is back to loopback: section 15.)
3. The row's done-when cannot be met inside this step: the alert of UPD-03 and all of UPD-01 and UPD-05 are server work (U7, U10), built afterwards and passing on a laptop (section 14), and UPD-04 and the black time of UPD-02 need the device (U12).

**What two reviews changed.** A confirmed release that crashes at every start is now taken back by the launcher. A trial counts only reports that the new bundle sent. A network drop, a power cut or a fault of the device itself no longer marks a release bad. Key rotation and the choice of release no longer hang on an unsigned file on the file host. The registration is kept safe from a trial that drops it.

**Without the SD card.** Pieces 1 to 11 of section 11 are built and verified on a laptop. The card is needed only for the image (piece 12) and the hardware runs (piece 13).

## 1. Decisions for Michael

All twelve are decided as recommended (DEC-39, 4 December 2026). The table is kept as it was put to Michael. Ruled since, beside U9: the repair-mode dead end is fixed in a new image, before the first unattended site (Michael, 1 January 2027; board card CMS-296). Ruled with the fix the same day (CMS-301): (1) the fix is four changes to the frozen files: the state level of a trial that could not be written still counts, the start after lost marks is done again when it was cut, a release's own healthy verdict never marks that release bad, and a current release the marks call bad gives its place to the one before it (section 13). (2) In the case of lost marks described in section 2 a release no trial confirmed may run as the current one. This covers marks that name no confirmed release, and marks whose confirmed releases are all bad. A good confirmed release that only fails to read never leads to it. (3) `LAUNCHER_PROTOCOL` stays 1. This holds only because every device that carries the old launcher is reflashed. (4) The release reader's letter case fault (section 3.1) is fixed in the same move of the pins. (5) The fix of CMS-298 goes into the same image. (6) The bench and pilot devices are reflashed as soon as the new image passes on the bench, the bench first, and in any case before the first unattended site (CMS-302). (7) The deeper search of the updater's decisions (`npm run test:updater-search`) runs as a step of the device image workflow before the image is built (job "Supervisor and release tool on the image's Node"). (8) What stays is accepted as residual RES-181 (section 13.2); the floor is not weakened for it. The fourth change, the second half of (2) and (8) were put to Michael after the others, and answered the same day. Agreed later that day (CMS-311): where (2) starts a release, the next installed one that passes the same checks is named behind it. This goes past the words of (2), as a second release no trial confirmed may then run later, as the fallback. `LAUNCHER_PROTOCOL` stays 1 on the condition of (3), and the worse case is accepted as residual RES-182 (section 13.2).

| # | Question | Options | Recommendation |
|---|---|---|---|
| U1 | Who holds the release signing key, and where does signing happen? | (a) A GitHub Actions environment secret; each signing run needs Michael's approval. (b) Michael signs by hand, key on a hardware token. (c) A key in a cloud key service that never leaves it (cost not estimated) | **(a) now, (c) before the first site nobody visits.** (a) needs nothing new and can be undone: the roots rotate the release key with no visit. The factory release in the image stays unsigned and is trusted by its place on the read-only root, so step 13's workflow holds no key. Answering "never (c)" lets the launcher drop P-256 |
| U2 | Who holds the root keys? They are in the image and cannot change without flashing | (a) One root, Michael's, offline. (b) Two roots, either one enough. (c) Three roots, any two needed | **(c).** With (a) a lost key ends rotation. With (b) a leak of either key, the stored backup included, lets its holder lock the fleet out. (c) survives one loss and one leak; the price is two tokens at hand a few times in the product's life |
| U3 | Is the supervisor updated together with the bundle? | (a) One release holds both. (b) The bundle only. (c) Each with its own version | **(a).** They share strict schemas, so (c) needs a table of which pairs work, and (b) leaves a supervisor fault, the updater's own included, to a visit |
| U4 | Where are the release files hosted, and may they be public? | (a) Release files of the GitHub repository. (b) A TINNOX bucket behind a TINNOX hostname (cost not estimated). (c) Through the API, with the device token | **(b).** A hostname TINNOX owns can be moved; an address at GitHub written into devices cannot. Public files mean each environment's API origin is public in the bundle, as the browser player's bundle already makes it. Whether the repository is public is not assumed here |
| U5 | May the download run outside the window? | (a) Yes; only the switch waits. (b) No | **(a).** UPD-02 asks for it, and the release is ready when the window opens |
| U6 | Do the test site and production have separate release keys? | (a) Yes; each key record names the environments it may sign for. (b) One key; the `environment` field alone separates them | **(a).** A test release then cannot install on a production device even when a build sets the wrong environment |
| U7 | When is the server side built: channels, pinning and the rollback alert? UPD-01, UPD-05 and the alert of UPD-03 cannot pass without it | (a) A step of its own right after this one. (b) With heartbeat version 2 in phase 4 | **(a).** Until then no display can be pinned and a rollback raises no alert |
| U8 | When is a release marked bad for good on a device? | (a) After one clear failure (a failed verdict, or the new supervisor exits or hangs), once the restored release has shown the device itself is healthy. Network drops, power cuts and device faults only defer, ten times at most. (b) After three clear failures on three nights | **(a).** A clear failure is up to two minutes of a broken screen; repeating it helps nobody, and the mark no longer comes from causes outside the release |
| U9 | The launcher must be in the image before a device can be updated. Hold field flashing, or reflash? | (a) Steps 11 and 13 grow: no device is flashed for a site until the launcher, the trust files and the layout of section 2 are in the image. (b) Step 11 stays as planned; supervised pilot devices (L6) are flashed now and flashed again once, by hand | **(b) for the supervised pilot, (a) for any site nobody visits.** Step 11 and T4 then do not wait for this design. A reflash loses the pairing, which a supervised site can redo |
| U10 | How does a device learn which release to run? | (a) A new route in player protocol version 1, `GET /player/update`, answered per display with the device token. DEC-36 deferred changes to the player contract; this adds a route and changes none. (b) One static pointer file per channel on the file host until heartbeat version 2 | **(a) before any unattended site.** With (b) whoever can write the bucket picks the release for the whole fleet and can hold back a key rotation, and the updater has no time it can trust (section 5.3). (b) is fit for the bench only, as a residual with an owner and a date |
| U11 | Does the launcher run as the supervisor's user? | (a) Yes, with the closures of section 2 and a recorded residual: a taken-over supervisor can change what runs until the next restart and can choose among signed releases. (b) A user of its own that owns the releases; the launcher then needs the right to start a process as another user | **(a).** The launcher is the one part that can never be fixed without a visit, so it stays as small as it can be. (b) comes back with the phase 4 image |
| U12 | The row says "UPD-02, UPD-03 and UPD-04 pass". Accept an amended done-when? | (a) This step is done when the "this step" column of section 10 passes on a laptop; the hardware column closes with T4's card, the server column with U7. (b) Keep the row; the step stays open until all three | **(a).** Otherwise the step is closed on simulated tests while the row claims more, or stays open for months |

## 2. What an update is, and where it lives

**One unit (U3).** A release holds `bundle/` (the device build of `apps/player-web`) and `supervisor/`, built to plain JavaScript that imports only its own files and `node:` modules. A build check refuses any other import, and `supervisor/package.json` is in the manifest, so Node looks nowhere outside the release (**unverified**: today the supervisor runs its TypeScript source).

| Path | What | Who writes |
|---|---|---|
| `/opt/tinnox/launcher/`, `/opt/tinnox/trust/`, `/opt/tinnox/image-features` | The launcher (one file, `node:` modules only), the root public keys and the first key set; and, from board card CMS-82 on, the list of image features this image has, one name a line (section 17). Read-only root | The image |
| `/opt/tinnox/fetcher/` | The fetcher (one file, `node:` modules only): the updater's requests to the network (section 15). Read-only root | The image |
| `/opt/tinnox/factory/` | The release the image was built with, in the same shape as any other; unsigned (U1) | The image |
| `/data/releases/<sequence>-<hash12>/` | One installed release: `release.json`, `bundle/`, `supervisor/`. Files 0444, never changed after the rename | The supervisor, once |
| `/data/releases/.staging-<random>/`, `.trash-<random>/` | A release being put together; a directory on its way out | The supervisor; the launcher |
| `/data/update/selection.json` | Current, previous and trial release, each release's counts, the last result, the stored-state level | The launcher only |
| `/data/update/marks.json` | The confirmed releases, the bad releases, the floor and the state level (section 13). Values only grow, unless the storage loses them: read as the highest floor and level and the union of the lists over both generations of the file. What a trial that could not be written had raised stays raised (section 13) | The launcher only |
| `/data/update/request.json`, `verdict.json` | Two one-way notes from the supervisor to the launcher | The supervisor |
| `/data/update/keyset.json`, `download/<manifestHash>/` | The newest key set; the files of one download | The supervisor |
| `/data/player/` | The supervisor's data directory as built: `state/`, `media/`, `watchdog/`, `log/` | The supervisor |

- The data directory is `/data/player`, not `/data`: `main.ts` refuses a bundle directory inside the data directory. Step 11 must set it so.
- At most three releases stay on `/data` (current, previous, one waiting), each at most 64 MiB. With a download and a staging tree that is 256 MiB at most. Step 11 raises `TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES` by that much, so update files never use the room kept for the state file.
- `selection.json` and `marks.json` use the state file's format and write: two lines with a checksum, a previous generation, a synced rename.

**What never updates.** Node, the systemd units, the launcher, the fetcher and the two addresses it asks (section 15), the list of image features (section 17), the root public keys, the factory release, the product name. They change only with a new image (phase 4).

**How the running release is chosen.** The supervisor's unit starts the launcher; the launcher starts the supervisor as its child, with an environment that holds only the named `TINNOX_` settings. At each start the launcher:

1. reads the selection and the marks, and logs `data_mount_unsafe` when `/proc/self/mounts` shows `/data` without ext4, `data=ordered` and barriers (it still starts);
2. removes the two notes, and records a trial left in the selection as cut off (section 7.2);
3. checks the current release whole: the signature and the key's limits (section 3.3), then every file. The tree is walked with `lstat`; only directories and regular files pass; each file is opened with `O_NOFOLLOW`; its size and SHA-256 must match; no file may be unlisted; the directory's name must match its own manifest;
4. starts it. If it fails the check, the launcher writes the selection with that release marked `damaged`, renames its tree to `.trash-*` and tries the previous release, then the factory release. A candidate whose `state.reads` lacks the level the selection records is skipped. The factory release is checked for damage only and runs whatever the result: there is nothing after it.

- **Repair.** A damaged current release stays the target: the running supervisor fetches it again by sequence and hash. If only the factory release is left and it cannot read the stored level, it starts in repair mode: it does not open the state store, shows a holding page, fetches the damaged release from the file host (no token is needed, U4) and exits. Without this a factory release too old for the state shows the pairing screen on a paired device.
- **A release that keeps ending.** The launcher asks `GET /local/health` every 10 s; no answer for 60 s is a hang, and the child is killed. Three ends in a row, each within 10 minutes of its start, with no request and no stop signal, demote the current release: the previous one runs, then the factory release, and nothing is marked bad. A demoted release is tried again as a trial at the next window; a second demotion marks it bad. This is the only rollback after confirmation.
- **If both generations of the selection are lost,** the launcher runs the highest release named confirmed in the marks that passes the check. If the marks are gone too, it starts the highest sequence that passes the check as a trial judged on rules 1 and 2 of section 7.1, with the factory release behind it; where the factory release cannot read what that release writes, the release runs as the current one instead, not as a trial. If the marks are there but name no confirmed release that is not bad, and the factory release could only show repair mode, the marks were lost once already: the start after it was cut short, or the selection was lost again. Then the highest installed release that passes the check, is not bad, is not below the floor of the marks or the key set and can read the stored level runs as the current one, not as a trial, which would have nothing to go back to. No trial has confirmed it (ruled on 1 January 2027). In both cases where a release no trial confirmed runs as the current one, the next installed release that passes the same checks is named as the previous one, so a release that never works gives way to it (agreed on 1 January 2027, CMS-311). It may be one that no trial confirmed either. Its floor check knows only the floors that are left: with the marks lost that is the key set's alone, so it can be below the floor the lost marks held. It is the only one named: if it does not work either, it keeps being started, and a third release on the disk is not tried, nor the first one again (RES-182, section 13.2). If none passes, the factory release runs in repair mode and no selection is written, so the next start looks again. A factory release whose manifest cannot be read counts here as one that cannot read the level, and it would run in repair mode at that start anyway. This holds after one failed read too: the check cannot tell that from a manifest broken for good, and a device with a broken one would never look at the installed releases again. Marks that name a confirmed release that is not bad never lead here, not even while that release cannot be read.
- **The unit** (step 11): `Restart=always`, a `RestartSec` of a few seconds, `StartLimitIntervalSec=0`, started before the kiosk, and a second path that starts the factory supervisor when the launcher cannot run at all (**unverified**).
- A trial starts only when a running supervisor asks, or in the lost-marks case above.

**Why the supervisor can be replaced safely.** The new supervisor is not its own judge of last resort. The launcher watches the child, holds a fixed limit of 120 s on a trial, and is the only writer of the selection and the marks.

**What the launcher does not protect against (U11).** It runs as the supervisor's user. A supervisor that was taken over can rewrite a release's files after the start check (they are served from the disk until the next start, which notices), can write the selection and choose among signed releases, and can delete the marks to lower the floor. It cannot make unsigned code start at boot. That attacker already holds the device token (RES-104). This is residual RES-106 (section 13.2).

## 3. The manifest and the keys

### 3.1 Fields

```json
{ "format": "tinnox-player-release", "formatVersion": 1, "critical": [],
  "product": "player-device-linux", "environment": "https://api.example.test",
  "sequence": 12, "version": "0.5.0", "issuedAt": "2026-12-10T03:00:00Z",
  "minSequence": 9, "state": { "reads": [1], "writes": 1 },
  "requires": { "node": "24.23", "launcher": 1 }, "totalBytes": 1456789,
  "files": [ { "path": "bundle/index.html", "bytes": 1042, "sha256": "…" } ] }
```

| Field | Rule on the device |
|---|---|
| `product`, `environment` | Must equal the image's product and the device's environment (step 14), and be among those the signing key may sign for. The environment is the API origin written into the bundle at build time |
| `sequence` | A whole number, higher for every later release. Must lie in the signing key's range. It orders releases; `version` is for people |
| `minSequence` | Releases below it are withdrawn. At most the release's own `sequence` |
| `state` | The stored-state level this release writes, and the levels it reads (section 7.3) |
| `requires` | The lowest Node version and the launcher protocol. A release the image cannot run is refused |
| `critical` | Names of fields a reader must understand. An unknown name there refuses the release; any other unknown field is ignored |
| `files`, `totalBytes` | Every file: relative paths under `bundle/` or `supervisor/`, each segment matching `FILE_SEGMENT` of `bundle.ts`, no duplicates, at most 200 files and 64 MiB. Among them `supervisor/main.js` and `supervisor/package.json`, in exactly these letters (an image from before CMS-301 also takes them in other letter cases, and then cannot start the release). `totalBytes` must equal the sum |

`issuedAt` is for people and is never compared with a clock. A `formatVersion` other than 1 is refused. The trial's time limit is fixed in the launcher, not a field: the release under test does not set its own limit. **One optional field is not in the example or the table: `"imageFeatures": ["fetcher-1"]`**, the image features the release needs (section 17, board card CMS-82). Absent or empty, the release needs none. The frozen reader, and so every launcher, drops it as an unknown field. Only the supervisor that runs reads it, from the verified bytes of line 2, and skips a release whose need its image lacks. It is never a key of `requires` and never named in `critical`: either makes every launcher in the field refuse the release as damaged and move it to the trash.

### 3.2 The signed bytes

There is no canonical form. The device never writes the manifest again; it checks the bytes it was given.

- `release.json` is two lines, each ended by one line feed, and nothing after the second. Line 1 is the envelope, at most 4 KiB, read with a strict schema: `{"format":"tinnox-player-release-envelope","version":1,"bytes":<n>,"signatures":[{"keyId":"…","sig":"<base64>"}]}`. Line 2 is the manifest, exactly `bytes` long and at most 256 KiB.
- **The signed message is the ASCII text `tinnox-player-release-v1`, a line feed, then the bytes of line 2.** A key set uses the prefix `tinnox-player-keyset-v1`, so one is never taken for the other.
- **Verify first, parse second.** Only the envelope is read before a signature over line 2 has passed.
- **The manifest hash** is the SHA-256 of line 2. A release signed again after a rotation keeps its hash, so the bad list still matches it.
- **Signatures:** four at most, no key identifier twice, unknown identifiers skipped. To install, one must verify under an active key. To start, an active or retired key will do. A revoked key never counts.
- **Duplicate keys** in the JSON are refused by the signing tool, and a CI test reads every published manifest for them. The device's `JSON.parse` keeps the last one and cannot notice.
- **The pointer and a directory's name are hints.** Every decision (the floor, the bad list, the key's limits, the state levels) is made on the fields of a verified line 2. That holds for a field the frozen reader drops too: `imageFeatures` (section 17) is not in the manifest object that reader returns, so the supervisor's own reader takes the bytes of `release.json`, frames them again, requires the SHA-256 of line 2 to equal the manifest hash that was verified, and only then parses line 2 for the field. It never reads the field from bytes whose hash it has not compared.

### 3.3 Algorithm, keys and rotation

- **Algorithm: Ed25519**, with `crypto.verify(null, message, key, signature)`: 64-byte signatures, 32-byte keys, nothing to choose. The key's record names its algorithm; a signature never does. The launcher accepts Ed25519 only: the key service chosen under U1 (AWS KMS, DEC-39) signs plain Ed25519, so no P-256 is carried.
- **Key identifier:** the first 16 hex characters of the SHA-256 of the raw public key.

| Key | Signs | Private half | On the device |
|---|---|---|---|
| Root (U2) | Key sets only | Offline; used a few times in the product's life | Public halves in the image |
| Release (one active, one spare) | Releases | Where signing happens (U1) | Listed in the key set |

- **A key set** is a signed two-line file like a release: at most 64 KiB and 16 keys. It holds a version, a `minSequence` (a floor the roots can raise without a release), the roots it revokes, and the key records. Each record has the key, its algorithm, its status (`active`, `retired` or `revoked`), the range of sequences it may sign, and the products and environments it may sign for (U6).
- **Which set the device uses:** the highest version signed by enough roots (U2), from the image or `/data/update/keyset.json`. A new set must be at most 64 versions above the one held; a device further behind steps through the published sets.
- **Rotation.** The pointer from the API (U10) names the lowest key set version the device must hold. A device below it fetches the set from the file host and installs nothing until it has it. So the file host alone cannot hold a rotation back; it can only stop updates.
- **Retired and revoked.** A retired key installs nothing new, but a release it signed still starts: a rotation must not take the running release away. A revoked key (one that leaked) is refused at install and at start, and the launcher falls back. **So a key is retired first, and revoked only when every screen reports a release whose first published `release.json` was signed by a key the new set keeps, active or retired.** Shipping that release is not enough: until a device has confirmed it, the device holds the old one. Nor is signing the old release again. On a device whose image is from before CMS-298, a copy refused as revoked keeps its directory, so repair mode cannot stage the new one over it, and that device needs a visit. A device whose image has CMS-298 repairs itself in repair mode: it fetches the release signed again and puts it in the place of the refused copy (section 5.1, step 3). It does so only after the restart that refused the copy, with a holding page until the download is done, and only if an active key whose range covers the release signed it. So the rule stays the same for every image. No device replaces a copy that still starts. A key left out of a new set is refused at start like a revoked one, so the same rule holds for it. Its remedy is another one, and needs no visit: a next set that lists the key again as retired, which a device in repair mode fetches by itself while the file host serves the release as first published. A copy whose key is not in the set held is never replaced while its `release.json` frames and its manifest line is intact, as that set may be the image's, held only until the lost one is fetched again. The order for staff is in `infra/player-image/trust/README.md`.
- **Ranges bound a leaked key.** A release key cannot sign a sequence, or raise the floor, past the end of its range. The next key's range starts above it.
- **How the public keys reach the device.** In the image, committed in git as public keys under `infra/player-image/trust/`. The development build trusts a development root only; a build check refuses a field image that lists it.

## 4. Threats

| Threat | Answer | What remains |
|---|---|---|
| Forged or altered package | The signature covers the manifest; the manifest names every file's size and SHA-256. Checked at download, on the staged tree and at every start | A leaked key (below) |
| Compromised or spoofed file host | It is not trusted. Addresses are built from the device's configured base. Every redirect is refused (`redirect: 'manual'`), for the pointer, the key set and the files. The release and the key set version are named by the API (U10) | It can withhold. To a device in repair mode after lost files whose older key set does not list the key of its copy of the release it needs, it can serve an older genuine signature of that release, which moves the device to the release last demoted (RES-182): no new release is gained and no integrity is lost, but the effect can outlast the host. Under U10 (b) it also chooses among signed releases above the floor and can hold back a rotation |
| Replay of an old release | The floor is the highest of the key set's `minSequence` and the `minSequence` of every confirmed release. The device newly installs nothing below it, and starts nothing below it as a trial. Moving down above the floor is pinning (UPD-05) | Older signed releases above the floor stay installable by whoever names the target |
| Withheld updates | The device reports its release in every heartbeat (section 7.4) | Noticed by the server, not the device |
| A mix of two versions | A release directory gets its name by one rename of a whole, checked tree. A supervisor serves only its own `bundle/`. Between the new supervisor's start and the browser restart the old page still runs: `/local/` answers 503 to it, and its reports are not counted (section 7.1) | The old page shows its last content for some seconds |
| Signed for another product or environment | Both are inside the signed bytes and must be among those the key may sign for (U6) | The channel is not in the package: every signed release is one TINNOX was willing to run in the field |
| Leaked release key | The roots sign a key set that revokes it; the API tells devices to fetch it | A device the attacker reaches first, with the pointer under their control too, runs their code within the key's range |
| Leaked or lost root | Under U2 (c) one leak or one loss is survived, and a key set can revoke a root | Two leaked roots: a new image, by hand |
| Wrong device clock | No check uses the device clock, and there is no expiry field. The window uses the API's time (section 5.3) | TLS needs a clock inside the certificate's dates. Step 16 keeps a floor for the page's clock, not for the system clock; step 4's time sync is not built (**unverified**) |
| Full data partition | Free space is checked before a download; update files have their own 256 MiB. Every file is written beside its target and renamed. A selection write that fails after a healthy trial is tried again every 10 s; the child keeps running and nothing is marked | With no space for the selection no trial starts |
| Hostile page, or any local process | The updater has no route that takes input. `GET /local/update/status` is read-only and behind `guard.ts`. Reports must name the release that sent them (section 7.1) | Any local process that sends the local header can report as the page (R6-3), so it can make a trial pass or fail (RES-112). It cannot choose what is installed |
| Supervisor output to the network | The pointer is at most 16 KiB and parsed strictly. The device token goes only to the API origin, never on a request to the file host. On an image with the fetcher (section 15) the supervisor sends no packet but on loopback: it asks the fetcher, which asks only the image's API origin and file host | New outbound surface: threat T18 of `docs/security/threat-model.md` |

## 5. Download

### 5.1 Steps

1. **Check.** Two minutes after start, then every 60 minutes, give or take 10. While a release waits: also when the window opens and every 15 minutes inside it. Fetch the pointer (section 9).
2. **Manifest.** Fetch `release.json` into memory and verify it. A bad signature ends here: `update_rejected`, nothing installed, reported (UPD-03, first case).
3. **Decide,** on the verified fields. Refused: a release marked bad, below the floor, outside its key's limits, with `requires` not met, with state levels that do not fit (section 7.3), or with too little free space. An ordinary install, never a repair, is also refused when the release needs an image feature this image lacks (`image_feature`, section 17). The intact current release is nothing to do; a damaged one is a repair. A target whose directory exists and passes the check is already staged; one that fails the check by its own damage is renamed to `.trash-*` first, and one that fails it for another reason is kept (section 13). **Two kinds of kept copy give way,** those that no key set could ever make start (one exception is below), each only once the same release has passed the whole check in its staging tree: the held copy then goes to `.trash-*` just before that tree takes the name (section 6, D7). The first, since CMS-298, is a copy whose key is revoked, which gives way to the same release signed again. Repair mode could not install the release signed again before this, and had nothing else to start. It needs an image whose factory release has the change, since repair mode runs the factory release. A copy that the key set refuses too never takes the name, nor does any copy take it from the release that runs. A copy that still starts keeps its old signature, also under a key that is only retired. The exception: a release signed with two keys at once, under a key set that revokes one and does not list the other. Its copy gives way as revoked, though a later set that lists the other key would make it whole again. **The second, since CMS-312, is a copy whose `release.json` is damaged or gone,** so that no key set makes it this release. That is every refusal of reading and framing the file by the rules of section 3.2, except a read error. It is also a file that frames and that no key verifies, when its manifest line does not hash to the name of its directory. The launcher never starts such a copy, and before this the device could not install that release again. For these, whether the copy can ever pass depends on the file and the directory's name alone. **One more proof needs the key set held:** a changed signature, with the manifest line intact. The copy gives way when the set lists every key identifier of the envelope with a key this code can check (Ed25519, whatever its status and limits), and none of the signatures verifies. That is still final: a key identifier is the hash of its key, so every later set that lists it lists the same key, and the same bytes fail again. None of this is a server's answer. Kept as before: a copy with any file that could not be read now (its `release.json` or a file it lists), something that is not a directory under the name, and a copy with its manifest line intact and a key identifier that the set does not list, or lists with a key this code cannot check. So a changed byte in a key identifier is not repaired: the copy cannot be told from a good one under a key that a later set lists. In each of these cases a later release still installs, as it has another name, while a release runs that asks the channel. Repair mode does not ask: it fetches only the repair target, releases this device confirmed before and, after lost files, the release last demoted (section 13). **So repair mode, and nothing else, replaces a third kind of kept copy, since CMS-319:** its target's, where a file of it, its `release.json` or its directory cannot be read, or something that is not a directory has its name, still at the third failed try (about 15 minutes), and once every confirmed release gave way too (section 13.1). The order is the one above: the old copy keeps the name until the new one has passed the whole check, and only then goes to `.trash-*`. A copy that reads is never replaced for this, whatever refuses it: a file host that serves an older genuine signature could otherwise cost a device that lost its key set the good copy. A device in repair mode whose every release it may fetch is held in a copy that is kept, or is not on the file host, waits for a visit (RES-183, section 13.2). Outside repair mode the release that runs does the replacing, so that release must have the change; in repair mode the image's factory release must.
4. **Files.** One at a time, into `download/<manifestHash>/<sha256>.part`. The file is synced every 4 MiB and the synced length written beside it; after a restart it is cut back to that length and continued with `Range`. The body is cut off at the declared size. At full length the file is hashed: a match is synced and renamed to `<sha256>`; a mismatch is deleted (UPD-03, truncation). A part whose bytes give a read error is deleted too, with its recorded length, and the attempt fails as the device's own error, not the host's (CMS-319).
5. **Stage.** Section 6.

### 5.2 Bounds and retries

| Bound | Value |
|---|---|
| Rate | 512 KiB/s at most, so media downloads keep the line |
| Stall | No byte for 60 s ends the request |
| Retry after any failure | 5 minutes, doubling to 6 hours; finished files are kept |
| Hash failures for one manifest | After 3, wait the full 6 hours. A mismatch on a file that was continued after a restart is not counted: that is the card, not the host |

### 5.3 The window, and which clock

- **The window gates the switch, not the download** (U5). Default 02:00 to 05:00 local, from the device's configuration (step 14). A site that is powered off at night sets another window.
- **No time zone, no switch.** With no time zone configured, or one `Intl` does not know, the device never switches and says so in its status and its log. It does not fall back to UTC, which is midday in Australia.
- **The time is the API's.** The supervisor takes `Date` from its own pointer answer from the API (not cached: `Cache-Control: no-store`, no `Age`) and carries it on its monotonic clock. That is the server whose time the page's clock follows (step 16), so the page and the updater agree. It is not the file host's `Date`: a cache in front of a static host can send a time that is hours old.
- **Trusted, not estimated.** Step 16 stores a floor and an offset so that the page has an estimated clock before the first server answer. An estimate is enough to play a schedule; it is not enough to switch. With no pointer answer in this run of the supervisor there is no trial. A device with no network cannot fetch an update either.
- **Spacing.** The next attempt comes no sooner than 20 hours after the last, on that time. If the time reads earlier than the last attempt, the 20 hours start again from now, so the device is never stuck. The totals are held by counts (section 7.2), not by a clock. Section 13.4 gives one shorter wait, 30 minutes, after a release's first deferral, when a power cut or a stop of the launcher caused it; the 20 hours hold in every other case.
- Under U10 (b) there is no API answer and no trusted time: one more reason for (a).

## 6. Install and swap

Every write uses the state file's pattern: write a new file, sync it, rename it, sync the directory. The update code reaches the file system through one small set of functions, so a test can record every operation (section 10).

**Stage (the supervisor, in the background).**

| # | Operation |
|---|---|
| D1 | Each file: append to `<sha256>.part`; at full length hash it, `fsync`, rename to `<sha256>`, `fsync` the directory |
| D2 | `mkdir releases/.staging-<random>` and its directories |
| D3 | Hard-link each finished file to its path in the staging tree; mode 0444 |
| D4 | Write `release.json` there: new file, `fsync` |
| D5 | `fsync` every directory of the tree, deepest first |
| D6 | Check the staging tree from the disk with the launcher's own function |
| D7 | `rename` the staging tree to `releases/<sequence>-<hash12>`; `fsync` `releases/`. Then remove the download directory. The name is free since the decide step, or a copy that gives way holds it (its key is revoked, or its `release.json` is damaged or gone; in repair mode also the repair target's copy that cannot be read, or something that is not a directory; section 5.1, step 3): that copy is renamed to `.trash-*` just before, with nothing in between, and deleted after the `fsync`. If the second rename fails, the old copy gets its name back. A power cut between the two leaves the name free and the old copy in the trash (RES-183) |

**Switch (in the window).**

| # | Who | Operation |
|---|---|---|
| S1 | Supervisor | Hard-link the state file to `state.json.before-trial`. Write `request.json`: the release, whether a registration is stored and its identifier, whether an active publication is stored, the page's last alive state, the records it could not read. Close the state store, exit |
| S2 | Launcher | Read the request. Check the release whole, its counts, the bad list, the floor and the state levels. Write the selection with the trial. Remove the request |
| S3 | Launcher | Start the new supervisor. It restarts the browser before its watchdog starts, and answers `/local/` (all but the health route) with 503 until that restart has settled |
| S4 | New supervisor | Write `verdict.json`: confirmed, failed or inconclusive (section 7) |
| S5 | Launcher | Confirmed: write the marks (the release, the floor), then the selection: current becomes previous, the new release current. Otherwise: write the selection with the result |
| S6 | Launcher | Not confirmed: stop the child (`SIGTERM`, `SIGKILL` after 10 s) and start the current release, which restarts the browser, puts a lost registration back and is judged in its turn (section 7.2). Only then is a release marked bad, in the marks first |

A directory leaves `releases/` in two moves: a rename to `.trash-<random>` once the selection no longer names it and the child has started, then a delete in the background. The launcher deletes any `.trash-*` at start, so a half-deleted tree never sits under a final name.

**A power cut between any two steps (UPD-04).**

| Cut during | On the disk | The next start runs | Counted |
|---|---|---|---|
| D1 to D6 | Partial files, perhaps a staging tree | The current release. The staging tree is removed; finished files are kept and the download goes on | No |
| D7 | The release under its final name, or not. Where a copy that gives way held the name: that copy, the new one, or, for a cut between the two renames, nothing | The current release. A release that passes the check is waiting; one that does not is removed. After repair mode: the new copy if it holds the name, otherwise the factory release, which fetches it again | No |
| S1 | A request, or none | The current release. The launcher drops any request it finds at start | No |
| S2 | The old selection or the new | The current release. A trial in the new selection is recorded as cut off | Only with the new selection |
| S3, S4 | A trial in the selection | The current release, which puts a lost registration back. The trial comes again at the next window (sooner when the cut is the release's first deferral: 30 minutes, section 13.4) | A deferral |
| S5 | The marks and the selection, each old or new | Old selection: as S3, even when the marks already say confirmed. New: the new release | As recorded |
| S6 | The selection names the current release | The current release | As recorded |

**Why it is never half-installed.** Two things, and the second does not depend on the first. A release directory appears under its final name only by one rename of a synced tree. And the launcher checks every file against the signed manifest at every start, so a tree the storage did not keep whole is noticed and another release runs. The check reads a few megabytes; its time on the card is **unverified**.

## 7. Health and rollback

### 7.1 What "reports alive" means

The release builder writes the release's sequence into the bundle, and the page sends it in every alive report. The supervisor knows its own sequence from the launcher. A report with another sequence is answered 409 and reaches neither the trial nor the watchdog. So a counted report comes from this release's bundle, and the 503 of step S3 means it was loaded after the restart the supervisor ordered. This adds one field, and a reason for `idle`, to the strict `AliveRequestSchema`.

A trial is **confirmed** when all three hold within 100 s of the supervisor's start:

1. **The state.** The supervisor read, with its own schemas, every record the old supervisor could read. If the request says a registration was stored, it reads a registration with the same identifier. It exits at once otherwise. This comes from the supervisor's own store, whatever the page reports.
2. **The reports.** Four counted reports in a row were healthy (30 s), by the table below.
3. **The network.** The API answered one pointer request of its own with a pointer, and the release's own file host served its `release.json`, so the release can still reach the next one (as amended in section 13.1).

| What the old supervisor recorded | Healthy states for the new page |
|---|---|
| Paired, the page was `playing` | `playing`. `idle` only with the reason "nothing is due now" and the active record unchanged in the store |
| Paired, the page was `idle` | `idle`, `playing` |
| Paired, the page was `faulted` or silent for 30 s | `playing`, `idle`; `faulted` only after `faulted` |
| Not paired | `unpaired`, `pairing`, `idle`, `playing` |
| A revoked registration | `revoked`, `unpaired`, `pairing` |

- **A paired device must stay paired.** `unpaired` and `pairing` on a paired device fail the trial. So does a registration that disappears or changes during it.
- **`revoked` on a paired device** never confirms the trial (as amended in section 13.1): with a pointer it fails it, and with a 401, or at the end of the window, it is inconclusive. A real revocation loses nothing: the old release meets it at its next sync.
- **The registration is put back.** A supervisor started after a trial that was not confirmed compares its registration with `state.json.before-trial`. If it is gone or changed, it writes the old record back, then removes the copy. Only the registration: the old publication's media may be gone. A token the server did revoke is refused anyway.
- `booting`, `standby` and `resetting` are never healthy. A page on a fatal screen sends one `booting` and then nothing, so it fails.

### 7.2 How a trial ends

| Ending | Seen by | Result |
|---|---|---|
| Confirmed | Verdict | The release is current; the one before it is kept as previous |
| 100 s pass without rule 1 or 2, or the browser restart fails | Verdict `failed` | Rolled back. **Bad** once the restored release passes rules 1 and 2 in its own 100 s; otherwise `environment`, a deferral |
| The new supervisor exits, or gives no verdict in 120 s (the launcher's fixed limit) | The launcher, as its parent | The same |
| Only rule 3 is missing (the network dropped) | Verdict `inconclusive` | Rolled back; a deferral |
| Power cut | The next start finds the trial and no stop signal | A deferral |
| The launcher was stopped in a trial (`SIGTERM`: the unit stopped or restarted, or an orderly shutdown. The release on trial can order one, and so can a person's script, a UPS or a site's power schedule: sections 13 and 13.4) | The launcher | A deferral, however many: a stop never marks the release bad (as amended in section 13) |

- **Bad is for good on that device** (U8). The sequence and manifest hash go into the marks and the directory is removed. The fix is a new release with a new sequence.
- **A deferral** costs one night (30 minutes for a release's first one, when it was a power cut or a stop: section 13.4). After ten the release rests until the pointer names another target.
- **UPD-03's two minutes.** A clear failure is known at 100 s, a hang at 120 s; the old supervisor starts within seconds and restarts the browser.
- **After confirmation** the only automatic rollback is the launcher's demotion of a release whose supervisor keeps ending (section 2). A confirmed release whose page misbehaves later is the ladder's to handle, and TINNOX pins the display back (U7).

### 7.3 Stored state: the rule that keeps a rollback safe

The danger: the new release writes something the old one cannot read. The old supervisor reads such a record as absent, and for the registration that is a pairing screen on a paired device.

- **The level covers every byte the supervisor keeps:** the records of `state.json` (the `clock` record of step 16 among them), the layout of `media/`, `watchdog/ladder.json` (step 12), and its own files under `/data/update`.
- **The rule.** A release may write only what the release it replaces can read. A change of format takes two releases: the first learns to read the new form and still writes the old; the second writes it. **The levels so far:** level 1: the formats of every release before 0.8.0. Level 2 (CMS-18, 16 December 2026): the active and the staging record may hold a manifest of version 6, with web items. Release 0.8.0 reads levels 1 and 2 and writes 1; release 0.9.0 writes 2. So 0.9.0 is offered only to a device that has run 0.8.0, a channel goes back from it to 0.8.0 and to nothing older, and on a device that has started 0.9.0 a factory release from an image built before 0.8.0 starts only in repair mode (`docs/portal-v2/stage-c-web-pages.md` 9.4, "Built later: the second release"). Level 3 (CMS-117 and CMS-142, wayfinding step 3.3, 22 December 2026): the active and the staging record may hold a manifest of version 7, and a media store may hold a map's public document as `<sha256>.json`. Release 0.10.0, the first of level 3, reads levels 1 to 3 and writes 2; release 0.11.0 writes 3 (`docs/wayfinding-plan.md` section 14.22 lists what it changes). So 0.11.0 is offered only to a device that has run 0.10.0, a channel goes back from it to 0.10.0 and to nothing older, and on a device that has started 0.11.0 a factory release from an image built before 0.10.0 starts only in repair mode. Releases are cut by Michael.
- **Held on the device.** The supervisor, and again the launcher, compare the two manifests: the new `state.writes` must be in the current release's `state.reads`, and the other way round. Otherwise the target is refused (`state_incompatible`) and the server must offer the release in between first. The launcher records the level of the release it last ran, and uses it for every fallback (section 2).
- **Held in CI.** A test pins a fingerprint of every stored-record schema, the state file's format version, the media store's layout constants and the ladder file's encoding to the level number. A change without a new level fails.

### 7.4 The watchdog, the log and the report, as built in step 12

| Case | What happens |
|---|---|
| The ladder inside a trial | The watchdog gives the browser 120 s from its own start (`START_GRACE_MS`), longer than the trial. It acts only when a page reported and then fell silent for 60 s, and that browser restart comes too late to change the verdict. Three browser restarts cannot fit, so the ladder as built cannot restart the device in a trial. A release may change its own ladder; the `SIGTERM` row of section 7.2 covers that |
| The restart the updater orders | `main.ts` starts the watchdog last. The supervisor runs the same `commandAction` before that, so the restart is not in the ladder's count and the start grace covers it. `watchdog.ts` does not change |
| After a switch or a rollback | Each run starts with no browser restarts counted (`ladderStart`). The armed flag is on the disk and stays as it was |
| The bound on device restarts | Unchanged. The updater never restarts the device. A switch ends the supervisor's run, so the hour of reports that re-arms the ladder starts again |
| A page of another release left alive (the browser restart failed) | Its reports are answered 409 and do not reach the watchdog, which restarts the browser after the grace. A supervisor that restarts alone keeps its page: the sequence is the same |
| The persistent log | Update events go to `update.log` beside `watchdog.log`, through the same `EventLog` (it needs a file name option), with the same rule: codes and numbers, never a token or a path. The launcher writes to the journal and the selection; the supervisor copies the last result into the log at its start |

**The report.** The heartbeat's `player.version` becomes `player-device/<version> r<sequence>`, followed after a result by one code and a sequence: `f13` (failed, rolled back), `i13` (cut off), `e13` (a device fault), `d13` (demoted), `x13` (rejected). A sixth letter is not a launcher result: `n13` says the supervisor skipped release 13 because the image lacks a feature it needs, and it takes the place of a launcher result while the skip stands (17.7). The API takes any string of at most 40 characters there (`packages/contracts/src/player.ts`). The page reads it from `GET /local/update/status` and sends it in every heartbeat until the next result, so it needs no acknowledgement and does not depend on the page's error buffer. The alert is built (U7), see 14.4, as OFF-08's alert already is.

## 8. UPD-02: under 30 s of black, and when

- **Download and staging** run while the page plays. They touch no file a running release reads.
- **The switch** happens in the window, at the first moment its conditions hold: a release is waiting, a pointer answer arrived in the last 15 minutes, 20 hours have passed since the last attempt (or the 30 minutes that section 13.4 gives after a release's first deferral, when it was a cut-off or stopped trial). UPD-02 accepts "between playlist items or within the window"; this design uses the window.

| Phase | Screen | Estimate (**unverified** on the Pi) |
|---|---|---|
| Old supervisor exits, new one starts (S1 to S3) | The old page keeps playing from memory; its `/local/` calls fail | 2 to 7 s, not black |
| Browser restart | Black | 3 to 10 s (round 1: 3 s; step 3 allows 10 s) |
| New page starts and shows its first item | Black, then content | A few seconds |

- A failed trial costs more: up to 120 s of a broken page, then one more browser restart. That is inside the window by design.
- The nightly browser restart that step 11 built is at 03:30, inside the default window; the schedule holds a switch around it (section 13.1).

## 9. What the server side must provide (built after this step: section 14)

| Need | Interface | Status |
|---|---|---|
| Files | A static `https` host with `Range`: `<base>/<product>/<sequence>/release.json`, `<base>/<product>/<sequence>/<sha256>` for each file, `<base>/<product>/keyset-<version>` | U4 |
| The pointer | One small JSON answer: `{"product", "target": {"sequence", "manifestSha256"} or null, "keysetVersion"}`. Not signed: it names a signed release. From the API, per display, with the device token and `Cache-Control: no-store` | Built (U10): 14.3 |
| Channels and pinning (UPD-01, UPD-05) | The server decides which release a display gets. The device knows no channel | Built (U7): 14.1, 14.2 |
| Seeing the result | The version string of section 7.4. A proper field and the alert belong to U7 or a later heartbeat version, which carries `run` | Built (U7): 14.4; a field of its own waits for that version |

A device with no token, unpaired or revoked, gets no pointer under U10 (a) and so no update until it is paired. That the API answers a request with no `Origin` header (the supervisor is not a browser) is now shown by a test (14.3). Section 14 says how the server provides the last three rows.

## 10. Tests, and what passes where

| Criterion | This step, on a laptop | Waits for the card | Server work (built; section 14) |
|---|---|---|---|
| UPD-02: background download, switch in the window | Yes: the device build in headless Chromium against real launcher and supervisor processes and a fake host | The black time; the real time zone | |
| UPD-03: bad signature, truncation | Yes | | |
| UPD-03: crash on start, restored within 2 minutes, reported | Yes, with shortened limits; the report is the version string | The real 100 s with Chromium on the Pi | The alert (U7): passes on a laptop, 14.4 |
| UPD-04: never half-installed | Simulated only (below) | The power cuts | |
| UPD-04: state reported | Yes: `i<sequence>` in the version string | | |
| UPD-01, UPD-05, UPD-06 | UPD-06 by the level test of section 7.3 | | UPD-01, UPD-05 (U7, U10): pass on a laptop, 14.3 |

- **Unit:** a changed byte in the manifest or the signature; a wrong, retired or revoked key; a key outside its range, product or environment; a second line end; a critical field; a link or a pipe in the tree.
- **Process tests** with a real launcher and real supervisors, limits shortened by configuration: a bundle that never reports; the pairing screen on a paired device; a page that revokes itself; a supervisor that exits at start, one that listens and then hangs, one that exits at minute 5 of every run; a browser restart that never happens; a network that drops in the trial.
- **The selection logic** is a pure function from the selection, the marks, the request, the verdict and the child's ending to the next files and the release to run: one table test per row of sections 2, 6 and 7.2.
- **Crash consistency.** `SIGKILL` leaves the page cache whole, so it cannot show a missing `fsync`. A test build records every file operation of D1 to S6 and, at each cut point, rebuilds the disk from what was synced only, also with unsynced renames dropped; the launcher's choice must then be a whole old or new release. Kill tests as `state-file.kill.test.ts` stay (200 in CI, 1,000 by hand).
- **On hardware, later:** a debug build that stops at step N, with the power pulled at each N, not at three coarse moments.

Not simulated: power, the card, systemd, the Pi's speed.

## 11. Build breakdown

| # | Piece | Where (proposed) | Care | Build | Card |
|---|---|---|---|---|---|
| 1 | Release format: envelope, verify first then parse, key sets and roots, key limits, the whole-tree check. `node:` modules only | `apps/player-supervisor/src/update/release.ts` | **Hardest.** Frozen in the launcher | Fable, high | No |
| 2 | Selection, marks and the pure selection logic | `…/update/selection.ts` | **Hardest.** Frozen too | Fable, high | No |
| 3 | The launcher process: choose, check, start and watch the child, the notes, the limits, demotion, repair mode | `apps/player-supervisor/src/launcher/` | **Hardest.** Small on purpose; a lint rule holds its imports to pieces 1 and 2 | Fable, high | No |
| 4 | Signing tool and release builder: the self-contained supervisor build and its import check, the manifest, a signature from a key given at run time. Tests make their keys as they run; no key in git | `scripts/` | Ordinary; the format's only writer | Opus | No |
| 5 | Staging D1 to D7, the file-operation layer and the crash-consistency tests | `…/update/stage.ts` | Hard: copies the state file's discipline | Fable | No |
| 6 | Download: pointer, `Range`, checkpoints, bounds, retries, the fake host | `…/update/download.ts` | Ordinary, many edge cases | Opus | No |
| 7 | The schedule: the window, the trusted time, the conditions, the request | `…/update/schedule.ts` | Ordinary | Opus | No |
| 8 | The trial: the sequence on reports, the 503 gate, the health rules, the verdict, the registration copy | `…/update/trial.ts` | Hard: the rules that save a visit | Fable | No |
| 9 | Status route, the alive fields, the version string | `apps/player-supervisor`, `packages/player-state`, `apps/player-web` | Ordinary | Opus | No |
| 10 | The state-level fingerprint test | `packages/player-state` | Small | Sonnet | No |
| 11 | Documents: the supervisor README, the plan's section 7, a threat in the threat model, the control matrix, residuals for the limits named here | `docs/` | Ordinary | Opus | No |
| 12 | The image: the launcher unit, the trust files, the factory release, `/data/player`, the mount options | `infra/player-image/`, with steps 11 and 13 (U9) | Wiring | Sonnet | Yes |
| 13 | Hardware runs: the black time, the power cuts at each step | The Pi | Hands-on | Sonnet collects the logs | Yes |

- **Order:** 1, 2, 3, then 4 and 5, then 6 and 7 side by side, then 8, 9, 10, 11.
- **Reviews** go to a fresh agent on Opus. Pieces 1 to 3 get a second one on Fable before anything is built on them, with one question above all: what in here can never be fixed without a visit?
- **Before any of it:** U1 to U3, U6 and U11 shape pieces 1 to 3. The other answers can come while those are built.

**Left out, on purpose.** The operating system and Node (phase 4). Encryption (RES-104). Delta updates. The server side (U7, U10). Switching at an item boundary. A rollback after confirmation for anything but a supervisor that keeps ending.

## 12. What this design relies on, and what is unverified

**Read for this page:** the plan, UPD-01 to UPD-07 and OFF-06 and OFF-08 of the acceptance tests, the supervisor as built with steps 12 and 16 (its README, `main.ts`, `alive.ts`, `watchdog.ts`, `restart-command.ts`, `event-log.ts`), `packages/player-state` (the alive route), the top of `apps/player-web/src/core/clock.ts`, DEC-36 and RES-104. **Run** on a laptop (Node 23.10, macOS): Ed25519 and P-256 signing and verifying with `node:crypto`, a link refused by `O_NOFOLLOW`, `JSON.parse` on duplicate keys; for the draft, `fs.statfs`, a directory rename and a directory sync. **Not run:** nothing here was built; nothing ran on a Pi, on Linux, under systemd or on Node 22.18. Steps 2 to 4, 11, 13 and 14 do not exist yet.

| Relies on | Status |
|---|---|
| `/data` is ext4 with `data=ordered`, barriers on and no long `commit=`: a rename is atomic, and a synced file under a synced directory survives a power cut | A dependency on step 2. The storage must honour the flush; only T4 and the UPD-04 hardware runs show it |
| Every start checks the release whole | Makes the row above a second line of defence, not the only one |
| The unit settings of section 2, and systemd stopping the whole control group | **Unverified**; step 11 is not built |
| The launcher stays running as the supervisor's parent | One more idle Node process. Its memory on the Pi is **unverified** |
| The image's Node on the Pi (24.23 since CMS-73, 13.1): `node:crypto` as above, `fs.statfs`, `fetch` with `Range` and `redirect: 'manual'`, `Intl` with time zones | Run in part on Node 23.10 on macOS when this was written; since 8 December 2026 the supervisor's tests, the fake file host's `Range` and redirects included, run on Node 24.23 on arm64 Linux (the player image workflow), and every image build runs the factory release on it. Not on a Pi |
| The supervisor builds to plain JavaScript with no outside import | **Unverified** |
| The API's pointer answer carries a `Date` that no cache rewrote | The route sends Node's own `Date`, no `Age` and `no-store` (`apps/api/test/player-update.integration.test.ts`, "answers with the headers the device takes its trusted time from, also with no Origin header (14.3)"). Behind a CDN or load balancer: **unverified** |
| A static host serves `Range`; a cloud key service offers Ed25519 | The test file host serves `Range` (206 checked, CMS-69). AWS KMS offers plain Ed25519 in all Regions by its announcement of 7 November 2025, for a message of at most 4096 bytes (section 16.2); in Sydney, the production key was created on 9 December 2026 (16.6). Its signature passes the device's own check, run on a Mac on 26 December 2026 (16.6); on a device: **unverified** until the first published release |
| Step 14 gives the device its environment, time zone and update settings | **Unverified**; not built. The API origin is written into the bundle, so each environment needs its own release |
| The old page keeps playing while its `/local/` calls fail for some seconds | It did not: an item that could not be read counted as failed, and a short playlist went `faulted` (cleared screen, `error` heartbeat, 30 s before a retry). Playback now keeps the item on screen while the supervisor is away (`PlaybackTimings.storeAwayMs`, 60 s); `device-update.process.test.ts` shows it on a laptop. The time on the Pi is **unverified** |
| 100 s is enough for a healthy trial on the Pi, and the black time is under 30 s | Holds on the bench Pi 5 (piece 13, 7 December 2026, test image with the pilot's keys and the test file host): two healthy trials confirmed in 43 s; the browser was stopped and the new page read its first media 2.1 s later (journal times; it reported `playing` at its next 10 s mark) |
| A final write of the clock before the supervisor's own restarts | Not built (the supervisor README, "The clock"): after a switch the page's stored floor can be up to 15 minutes old. The updater's own time does not use it |

## 13. Amendments from the review of pieces 1 to 3 (4 December 2026)

Two reviews of the frozen code found states a device could reach and not leave. The rule now: no state leaves a device without a release it will start, and no fault of the device marks a good release bad or deletes it. These change the text above; the code and its tests follow them.

- **The level never goes down** (7.3). The level is the highest `state.writes` of any release started, not that of the release last run: a release may read records a later one wrote and not rewrite them, so a fallback must not let the factory release open them. `marks.json` carries the same level, merged as a maximum, so a lost selection keeps it.
- **A stop only defers** (7.2, last row). `SIGTERM` in a trial is a deferral and never marks the release bad: a UPS or a site's power schedule stops a device too, and the ten deferrals before a rest bound a release that restarts itself. The launcher also waits 2 s after a trial child's end before it decides, so a stop signal that reaches the child first is still seen as a stop.
- **The roots may lengthen the trial's limits** (3.1, 7.2). A key set may carry `limits` (the healthy window, the verdict limit, the hang time), each at least the design's value and at most five times it. The limits in section 7 are unverified on the Pi, and a frozen limit that is too short would fail every trial on every device. The release on trial still never sets its own.
- **Only damage is trashed** (section 2, step 4). A release is moved to `.trash-*` only when a signature verified and then its files or its signed manifest were wrong. A read that failed, a key the key set held does not know, this image's product, environment or Node: the release is skipped and kept, and the selection is not changed for it. **Corrected on 1 January 2027 for repair mode (CMS-319):** there, the copy of the repair target that still cannot be read after three tries gives way to a verified copy of the same release, if no confirmed release comes first. Michael was asked whether repair mode should, after repeated failed reads, move the unreadable folder aside and fetch that release again onto fresh blocks, which "changes a rule in the design: an unreadable release is kept today", and answered "yes to all three" (it was one of three questions). As built, the new copy is fetched and checked first and the old one moved aside last, so a read that passes later is not lost to a file host that fails. (A power cut between the two renames can still lose it; RES-183.) An ordinary install still keeps such a copy: the next release has another name, and repair mode has no other name to go to. A revoked release is refused at start but kept until a confirmed release replaces it; its manifest still judges the request for its replacement, so a device that still runs it can move to that release. A device that restarts before the replacement is confirmed no longer has it to run: it falls back to the previous release, then the factory release, and where the factory release cannot read the recorded level it stays on the holding page, on an image with CMS-298 until it has fetched that release signed again (section 5.1, step 3: a kept copy that gives way). That is why every screen must report the replacement before the key is revoked (3.3). A release whose `release.json` is damaged or gone is skipped and kept as well, as no signature verified, and gives way to a verified copy of the same release (CMS-312; section 5.1, step 3).
- **No dead end in repair mode** (section 2, "Repair" and "A release that keeps ending"). A demotion whose next start would be repair mode is held: the release goes on being started, with the backoff, as one that shows content beats a holding page. A demoted release stays named in the selection (`demoted`) as the target of a repair; in repair mode a request for it, or for any confirmed release, is judged on the recorded level only and starts it as current. After a lost selection and lost marks, a release whose state the factory release could not read runs as current, not as a trial, with the next installed release that passes the same checks behind it (CMS-311; what that costs is RES-182, section 13.2). **Four ways into that dead end were left** and are closed in the image that carries CMS-301; a launcher of an earlier image still has them (found by the search of CMS-296, `decision-search.test.ts`). (a) A write failed at the start of the trial that raises the level, and the launcher went back to the marks it held before. The file could hold the higher level all the same, so the launcher gave up the last release that could read it. Now the launcher keeps the trial's marks, and writes them with its next decision if they were not written. Where it held no selection (the trial was the one of a start after lost files), the marks alone hold the level, so a decision on a child's end, a request included, goes by the higher level of the two, as a start and the supervisor do. (b) All four files were lost, and the start after that was cut between its two writes: marks with no confirmed release, for which no installed release was looked at. Section 2 has the start that closes it. One such device still waits for a visit (RES-181, section 13.2). (c) The selection on the disk was older than the marks, and the release that ran in the place of a bad one was itself the release whose failed trial waited for a verdict (`pending`). Its own healthy verdict marked it bad. Now that verdict settles the wait as a deferral (`environment`). (d) The power went between the marks that call the current release bad and the selection without it, and then the release that ran in its place was damaged. The selection still named the bad one as current, so the other was not the current release, and repair mode refused it as below the floor that the bad one had raised. Now a start with a current release that the marks call bad puts the one before it in its place, as the decision that was cut had it.
- **The launcher never exits for a fault of the device** (section 2, "The unit"). A read that fails is unreadable; removals and syncs are best effort; an event that still cannot be carried out with no child running starts the factory release with nothing written and no judge, and the normal start is tried again with a backoff. A failed launcher with `Restart=always` never reaches the unit's failed state, so the second path of section 2 could not have caught it. Starts are spaced by a backoff from 2 s to 60 s, and stopping a child gives up 10 s after `SIGKILL`.
- **An end that is not the release's doing never marks it bad** (section 2, "A release that keeps ending"; 7.2). The launcher tells four ends of a child apart: it exited with a code; a signal the launcher did not send killed it (the kernel's out-of-memory kill); no process could be started for it at all; it hung and the launcher killed it. Only an exit code is the release's own doing. All four count toward the three ends that demote, so the screen gets the release before it. But a demotion whose ends hold even one that was not an exit is a device-fault demotion: it does not count toward the second demotion that marks bad, however often it happens. The release stays named as `demoted` and is tried again as a trial at the next window, like any demoted release. Only demotions made of exits alone can lead to a bad mark. The selection records it in three places: `ends` holds, beside the count of ends in a row, how many of them were not exits (`faults`); each release's counts hold `demotions` (made of exits alone; the second marks bad) and `deviceDemotions` (never marks bad), neither ever reset; and the last result of a device-fault demotion is `demoted` with the reason `device_fault`. In a trial, a child that could not be started at all is a deferral (`environment`), since nothing of the release ran. A trial child that exits, is killed or hangs is still a clear failure (7.2), and the restored release's own verdict still says whether it was the device, unless the restored release is that same release (above). Before this, a hang was counted like an exit, so a card that stalled could mark a confirmed release bad.

### 13.1 Amendments from the build of pieces 4 to 10 and their reviews (5 December 2026)

Four more reviews (pieces 4 and 5, 6 and 7, 8, then 9, 10 and the fixes of 8), and a last one of the whole build, changed these. As above, they change the text before section 13; sections 7.1 and 8 now point here where they changed.

- **The file host's address is inside the signed release** (sections 2 and 9; on an image with the fetcher it must also be the image's own, section 15). The launcher's environment for its child is frozen in the image, so no new setting can reach a supervisor on a device that exists. The release builder takes `--file-host <base>` and writes `supervisor/release-config.json`, which is listed, hashed and signed like every other file; the supervisor reads it beside its `main.js`. A release is built for one API origin and one file host. The builder refuses an `http` or loopback file host unless the API origin is loopback too, and a file host on a port other than 443 or the API origin's, which the image's firewall would not let the supervisor reach (`infra/player-image/README.md` 16.5). A supervisor with no such file (one run from its source) downloads nothing; its judge still runs.
- **Rule 3 also needs the release's own file host** (7.1). A release built with a wrong file host would be confirmed and could then never fetch another one. So rule 3 asks, beside the API's answer, for `<file host>/<product>/<sequence>/release.json` to hold the manifest (line 2) of the `release.json` on the disk. Line 2 only, not the whole file: a release signed again for a key rotation (3.2, 3.3) keeps its manifest and gets a new line 1, and a device that staged it before and trials it after would otherwise fail it and mark a good release bad. At the end of the window, with rules 1 and 2 held and the API answered, a definite answer that the host does not hold this release (another manifest, 404, 410) fails the trial as `file_host`. Anything short of that (no answer, a stall, a 5xx, a 429, a 403, which a bucket policy or a CDN outage gives for every object) is `inconclusive`: a deferral.
- **Rule 3's API half counts a pointer only** (7.1). Every trial judged on all three rules exists because the release before it got a pointer, so the route exists, and a 404 or a failure inside the trial is no answer. A device that was revoked before the trial holds no token (a revoke removes it), so its supervisor has nothing to ask the API with: there the API's half holds without a request, and by a 401 should a revoked row still hold a token. On a paired device a 401 or a missing token is no answer, and a `revoked` report never confirms: after a pointer it fails the trial, the page's own fault; with a 401, or at the end of the window, it is `inconclusive`, because a token path the new release broke for the page and the supervisor alike looks the same as a real revocation. The page's revoke keeps `state.json.before-trial`, so the restored release puts the registration back; a token the server did revoke is refused again at its next request.
- **The copy survives a revoke, not a pairing or a reset** (7.1). A new registration the server issued during a trial, or a person's local reset, removes `state.json.before-trial`, so neither is undone by a failed trial (shortcut SH-65 for the reset). A put-back that is cut off keeps the copy until it has committed.
- **The schedule holds a switch around 03:30** (5.3, 8). Step 11's image restarts the browser at 03:30 every night, inside the default window, and knows nothing of a trial. The schedule holds (`nightly_restart`) from the longest possible trial (the verdict limit at five times, 600 s) and a 2-minute margin before 03:30 until 03:31 local time, on the API's time. The 03:30 is a copy of the image's timer, and `schedule.test.ts` reads the timer file and holds the two equal.
- **Two files of the schedule** (5.3, 7.3). The window is read at every check from `/data/update/window.json`: plain JSON of at most 256 bytes, exactly `{"version":1,"start":"HH:MM","end":"HH:MM"}`, local times, at least 30 minutes, an `end` before `start` crossing midnight. With no file the window is 02:00 to 05:00; any other content holds every switch (`window_invalid`). Step 14's setup writes it from its key `TINNOX_UPDATE_WINDOW` and removes it without one (piece 12, `infra/player-image/README.md` 19.5). The last attempt's API time is `/data/update/attempt.json`, in the state file's two-line form, written before the request: the supervisor exits at every attempt, and the 20 hours must survive that. Both files are under the level of section 7.3; `update-last.json` (the last result already copied into `update.log`) is not, since nothing decides on it.
- **UTC counts as no zone** (5.3). `Intl` names every alias of UTC `UTC`, and that is what an image with no zone reports, so a site that really runs on UTC never switches (SH-67). Step 14's setup refuses a UTC zone under any of its names (piece 12, `infra/player-image/README.md` 19.5).
- **A 404 from the pointer route** clears the release that waits, and its `Date` is still the trusted time (SH-66): it is the API's own answer under the same `no-store` and no-`Age` rule, and with nothing waiting it cannot cause a switch.
- **The page learns its release from its own document** (7.1). The builder writes `<meta name="tinnox-release" content="<sequence>">` into `bundle/index.html`, and the page reads it with no request. A file the page fetched could be answered by another release's supervisor after a switch, and a passing failure of the fetch would leave a healthy page with no sequence.
- **Bounds on the downloads** (5.2). Every request has a total deadline, about 60 s plus its bytes at 16 KiB/s, beside the 60 s stall limit. Failures are kept per manifest hash across jobs (the last 8), so a pointer that flips between two targets waits instead of fetching each again. A release already under its final name that passes the check needs nothing of the file host. Before the space check, a staged release that neither generation of the selection names, and that is not the target or the running release, is removed.
- **Node 24.23** (3.1, 12). Until 8 December 2026 the image ran Debian 13's Node 20.19.2 and releases required 20.19. CMS-56 decided Node 24 LTS, the official arm64 build pinned by checksum (DEC-41), and CMS-73 built it: the image runs Node 24.23.0, the builder writes `requires.node` 24.23, refuses a `--node` below it, and checks every `node:` import of the supervisor and the launcher against Node 24.23's built-ins (`infra/player-image/README.md` 17.1). A release built for 20.19 still runs on a Node 24 image; a Node 20 image rejects a release built for 24.23 (`requires_unmet`, reported as `x<sequence>`) and keeps its own; the README's 17.1 says what that means for the pilot's cards.
- **The media reserve** (2). Update files still come out of the media reserve; piece 12 raises `TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES` by 256 MiB, as section 2 says, to 1280 MiB in the image's unit. The downloader also leaves at least journald's 256 MiB and room for four state files free.
- **Repair mode moves on and tries again** (section 2, "Repair"; section 13). It tries the repair target, then every confirmed release of the marks, highest first; a release the launcher refused at the last request goes after the others. After lost files the marks may not name the release last demoted (CMS-311). It may be the only good one on the disk, or one that never works, so it comes last, where no new copy can take the target's place. **A target that cannot be read is fetched again before that (CMS-319):** if its third failure was for the unreadable copy, and every confirmed release gave way too, it gets three more tries that may replace that copy (`update_repair_replacing`; section 5.1, step 3). The confirmed releases come first because one may be whole on the disk, where it needs neither the file host nor those tries. The price: the device then comes back on the older confirmed release, not on the target. That release keeps the target's copy, as an ordinary install replaces none that cannot be read, so the device stays on it until the read passes or the next release is published. That is as it was before CMS-319. The release last demoted is tried only when those end for a cause that no answer of the file host ends: the copy reads and is never replaced (outcome `unreadable`), or the device itself refused the new one at every try (`not_replaced`: no space, a write or a rename that failed, a file that the card changed or cannot read after its download was checked). A file host that fails passes, and a demoted release that never works would then hold the screen for good, so for the host the device waits. A card that changes bytes as they are written looks the same as such a host, as the download then fails its hash, so the device waits there too. Any other candidate that cannot be read opens nothing and is not replaced, as the target may still come from the host; replacing those as well closed no further dead end in any walk of the search. Moving on costs nothing here (no trial fails, no release is marked bad, and the list is read again later), so a release gives way to the next on a refusal, a rejection, any status but 200 for its `release.json` (a 404, and also a 403 from a bucket that does not hold it, a 410, a 5xx: the trial's rule that a 403 says nothing does not carry over), and after three failures of any kind. Every hold is tried again 6 hours later with the list read anew (`update_repair_held` with `retryInMs`): no candidate, every candidate given way, a request that could not be written. Only a release with no file host is held for good.
- **Repair mode finds a key set nothing names** (3.3; section 2, "Repair"). The factory release in repair mode has no token and asks the API nothing, so no pointer tells it a key set version. When a release is rejected for its key, it asks the file host for `keyset-<held + 1>`, accepts it as any fetched key set (signed by the image's roots, newer, keeping every revocation), writes it, and goes on until the host has no next one, at most 64 sets a probe; then it tries the release once more. So a device whose `/data/update/keyset.json` was lost after a rotation repairs itself. A key set is trusted for its root signatures, not for who served it: the file host can at most hand over a valid newer set early.
- **Key set versions have no gaps** (3.3). `player-release keyset` refuses a version that is not the held one plus 1. A device that is behind asks the file host for version numbers it computes from the one it holds (up to 64 ahead through the pointer, one at a time in repair mode), so a number left out would be a file some device asks for and never gets.
- **The order after a judged start** (7.2, 7.4). The downloader and the schedule start once this supervisor's own verdict is written; in a trial, only on a written `confirmed`. A restored release whose verdict could not be written starts neither in that run. In a judged run the watchdog's start grace is the larger of 120 s and the healthy window plus 20 s, so a key set that lengthens the trial does not let the ladder act inside it; that grace also follows every browser restart the ladder asks for in that run.
- **A test mode for the laptop test** (10). When the launcher runs under its test limits it says so to its child (`TINNOX_UPDATE_TEST_LIMITS=1`), and the schedule's first check then comes 10 s after the start instead of 2 minutes, the checks inside the window come every 5 s instead of 15 minutes, and the window is read in `Australia/Brisbane`. The launcher takes test limits only from an image whose roots hold a development root: since 20 December 2026 a test image only, as a field build refuses one. The supervisor reads the launcher's word and nothing else: it does not compare a time it was handed with its own copy of a design value, which a later release may hold differently from the launcher on the card.
- **The baseline is the supervisor's own format** (7.1). The launcher carries any JSON object from the request to the trial and checks nothing in it. The supervisor writes it through one strict reader and reads it with the same (`src/update/baseline.ts`). A trial on all three rules whose baseline cannot be read is `inconclusive` at once: rule 1 could not be judged against anything.
- **What the downloader says** (5.2, 7.4). Each attempt's outcome is one typed value: the log line is made from it, and the schedule and repair mode act on it, never on the log line. Every reason is one of a closed list for its step; a request that got no answer also carries the network stack's short code (`cause`: `ENOTFOUND`, `ECONNREFUSED`, `CERT_HAS_EXPIRED`), on `update_pointer_failed` and `update_failed`, so a name that does not resolve, a certificate and a refused connection read differently. A 404 from the pointer route, a pointer with no target, or a newer key set version between two jobs for the same release is not counted against it. An error in the updater's own background work (a job, a wake of the schedule, its start) is logged and does not end the supervisor.
- **The pointer's answer never grows** (9). Its schema is `PlayerUpdatePointerSchema` of `@tinnox/contracts`. Every installed release reads it strictly, so a field added to the answer would make every device in the field refuse the pointer; a new fact gets a new path.
- **The status route** answers 503 (`selection_unreadable`) when the selection cannot be read, so the page keeps its version string instead of dropping the result's letter.

### 13.2 Limits left open

Each is a residual of `docs/security/controls.json`, with Michael as its owner and a date to review it; the threat is T18 of `docs/security/threat-model.md`.

- **RES-106, U11 as built.** The launcher runs as the supervisor's user. A supervisor that was taken over can rewrite a release's files after the start check (the next start notices), swap a directory of a release for a link between the check's `lstat` and its open of that directory, write the selection and so choose among the signed releases on the disk, lower the floor by deleting both generations of the marks, and write an older valid key set back to `/data/update/keyset.json`. It can also delete or rewrite the supervisor's record of the last attempt (`update/attempt.json`) and the launcher's counts of deferrals in the selection, so no wait between attempts and no count of ten deferrals binds it (named by section 13.4 on 11 December 2026 and accepted by Michael on that day). It cannot make unsigned code start at boot.
- **RES-107, the import check's aliased `Function`.** The builder's check (`scripts/player-release/tree.ts`) refuses `Function` called by its own name or as a property, but not under another name (`const F = Function; new F(...)`), because zod's compiled parsers in today's supervisor do exactly that; nor a property named at run time, nor `spawn(process.execPath, ...)`.
- **RES-109, the factory release is trusted by its place.** It is unsigned on the read-only root (U1) and checked for damage only, so whoever can write the card's root partition can put any code there, and root can change it in the RAM overlay until the next boot.
- **The development root on pilot images, ended 20 December 2026.** Until hardware root keys existed the pilot's images trusted one offline development root key file, so one stolen file could sign key sets for every pilot device. The image build refused it in a field image unless built with the switch `tinnox.trust_development_root: y` (piece 12), so the pilot's images were to be field builds with that switch. Accepted for the pilot only (5 December 2026, a call Michael delegated: `infra/player-image/README.md` 19.10), until the hardware roots of U2 replaced the development root (board card CMS-64). They did on 19 December 2026; on 20 December the one device that trusted it was reflashed, its key file was destroyed and the switch was removed (18.7), and the residual left the register.
- **Test limits on an image with a development root, ended 20 December 2026.** On such an image the launcher takes `TINNOX_LAUNCHER_TEST_LIMITS` from its unit and tells its child so (`TINNOX_UPDATE_TEST_LIMITS=1`), which also turns on the schedule's test mode (above), with the zone forced to `Australia/Brisbane`; every image build refuses the variable in the unit and anywhere systemd could hand it on (piece 12, `infra/player-image/README.md` 19.7). Accepted for the pilot (5 December 2026), whose field images held the development root, so only the unit on the read-only root gated it there. Since 20 December a field build refuses any development root (18.7), so on a field image the launcher's own gate refuses the test limits too; a test image, which may hold one, already gives its SSH key sudo without a password. The residual left the register.
- **RES-112, reports for a trial are not authenticated.** Any local process that sends the local header can report as the page (R6-3, RES-105): it can make a release whose page is broken pass rule 2 of its trial (rules 1 and 3 still come from the supervisor itself), or a good release fail and be marked bad. It cannot choose what is installed.
- **RES-113, the supervisor's network on an image without the fetcher.** On the pilot's images (step 15, built before board card CMS-63) the updater must reach the API and the file host itself, so the unit does not drop packets to and from addresses other than loopback. A supervisor that binds every address is kept off the network only by the firewall's input chain, which fails open; outbound, the firewall's output chain limits the supervisor's user to loopback, port 53 and TCP 443 or the API's port, so a supervisor taken over still reaches any host there. Accepted for the pilot only (5 December 2026, a call Michael delegated: `infra/player-image/README.md` 19.10). **Closed for every image built from board card CMS-63 on** (section 15): the fetcher makes the requests and the supervisor's unit drops every packet that is not loopback again. A pilot device keeps this residual until it is flashed with such an image.
- **RES-120, what the fetcher leaves** (section 15.6). The fetcher's reach is held by its own code and its unit's two addresses: the firewall lets its user send to any host on port 53 and TCP 443 or the API's port, and fails open, so a fault in the fetcher that a taken-over supervisor could use through the socket would reach those. A taken-over supervisor still talks to the API as the device, whose token it holds (RES-104), and to the file host, as often as it likes (the fetcher has no rate limit: a cost on a metered link); it can keep the fetcher's eight places busy, but only while it runs; and it still serves the page the kiosk browser runs, whose own requests no filter of the supervisor's or the fetcher's limits, so through the browser it still reaches any host. The two addresses, the fetcher's protocol and the image's certificate store change only with a new image. Not accepted by anyone yet: for Michael (`infra/player-image/README.md` 19.11).
- **RES-126, the cap of the short wait after a storage fault** (section 13.4, "What the cap bounds"). If the power is cut during the trial that came from the 30-minute wait and that cut also leaves `selection.json` unreadable at the launcher's start, or the storage loses the write of the trial's start, the launcher starts from the generation before it, records no second cut, and the release gets a third trial about an hour after its first. Each further fast trial needs another such fault, and the release on trial cannot cause one short of RES-106. Accepted by Michael on 11 December 2026 (finding CRS-01a of `docs/reviews/2026-12-11-cms-83-retry-spacing/`).
- **RES-181, a good release below the floor after two storage faults** (section 2, "If both generations of the selection are lost"; board card CMS-301). One storage fault costs the marks a confirmed release, and another costs both generations of the selection. Every confirmed release the marks still name is bad, and it had raised the floor, so the only good release on the disk can be one below the floor. The device does not start it: a floor the marks still hold does not give way after lost files, as a replaced release could then run again. (Where the marks are lost with their floor, RES-182 applies.) Repair mode has nothing it may fetch, so the device shows the holding page and waits for a visit. One storage fault alone does not lead there, nor does a release that leaves the floor where it was. The deeper search holds this dead end by name (`npm run test:updater-search`). With a power cut as a third fault the search also finds the same state with the bad release still on the disk, and one other dead end: the marks have lost the release that was running, the trial that raises the level was cut after its marks, and the selection then falls back to a generation from before that release was confirmed. That selection reads, so the start for lost files does not apply, and it names no release to fetch. Neither is closed. Accepted by Michael on 1 January 2027.
- **RES-182, the release behind an untried one** (section 2, "If both generations of the selection are lost"; board card CMS-311). After the selection and marks files are lost, a release no trial confirmed runs as the current one, with the next installed release that passes the same checks behind it. The same start is made when the selection is lost and the marks name no confirmed release that is not bad.
  - *When.* Only where the factory release cannot read what the newest release writes (or, where marks are left, the level they hold). Where it can, lost files lead to a trial of the newest release, with the factory release behind it. Today's source reads levels 1 to 3 and writes 3 (`state-level.ts`), so an image whose factory release is built from it comes here only once a release writes level 4. Which factory release goes into the image is not verified.
  - *The worse case.* Staff moved the channel back to a lower release, and the device downloaded it. Then the files were lost. The newest release runs, as it should. It then hangs three times in a row (a card that stalls for a while is enough; three early exits do the same), or its files are damaged or gone, or its key is revoked while the lower release's is not. The device goes to the lower release. If that one never works, the device goes on starting it for good, although a good release is on the disk or on the file host. Without the rule the newest release would go on being started, and one that is damaged, gone or under a revoked key would be fetched again in repair mode.
  - *What gets the device out.* The lower release's own supervisor, if it runs long enough: the channel must name another release, and the supervisor must get to its check (two minutes after its start), download that release if it is not on the disk, and ask for it inside the update window. That release then runs as a trial. Otherwise a visit: the card is flashed again. If the files are lost once more, the newest release is started again, but nobody can cause that from outside.
  - *What does not.* A restart. A move of the channel or a new release, while the lower release ends before it can ask. A revoked key: a device gets a new key set only from a supervisor's check or from repair mode, and a release that ends before its check reaches neither, so the revocation never arrives. The lower release is never marked bad for this, as its demotion is held.
  - *Repair mode and the demoted release.* The lower release now runs in the place of the newest one, and then it cannot be started either. Repair mode fetches the lower one again, also over a copy that cannot be read (CMS-319). It goes on to the newest one only where no new copy can take the lower one's place: the copy there reads and is never replaced, or the card refused the new one three times. This costs four things, as the device cannot tell a release that never works from a good one that only hung:
    - *A newest release that never works holds the screen again.* Where the card refuses the new copy, for as long as the read of the old one fails: once it passes, the lower one takes the screen back when the newest one ends again, if that is its third end in a row or a later one. Until a visit in three cases. One: the lower one had been damaged and fetched again just before the read failed, and the card then refuses a new copy. Two: the lower one cannot be checked for its key, which no later read changes, and a newest release that ends at once reaches neither the supervisor's check nor repair mode, where a new key set would come from. That takes a device in repair mode after lost files with an older key set (`keyset.json` lost after a rotation, for example) that does not list the key of the copy on the disk, a lower release that TINNOX signed twice, and a file host that serves the older genuine signature, by a key that set lists. Three: one byte of a key id in the lower one's `release.json` changed on the card: no later read or key set ends it, and it needs no older key set and no hostile file host.
    - *A good newest release that only hung waits for the file host.* The device shows the holding page, though a good release is on the disk, while the lower one is damaged, gone, or not readable while the host does not serve its `release.json`. It tries again every 6 hours.
    - *New with CMS-319, accepted by Michael on 2 January 2027 (option A): a lower release that never works is fetched again and holds the screen.* The newest one is good and failed once too often, the lower one runs in its place, never works, and then cannot be read. Before CMS-319 repair mode went on to the good newest one. Now it replaces the lower one's copy and starts it, for good. That is what it already did, and does, when the lower one is damaged or gone. The search holds it by name; in the walks where the lower release never works, 144 states (two releases; `main` reaches 3,150, this rule 2,994) and 624 states (three; 1,391,493 and 1,384,044) have no way back that had one before.
    - *New with CMS-319, accepted by Michael on 2 January 2027 (option A): the wait for the file host covers one case more.* The lower one cannot be read, and the host serves its `release.json` and not its other files. Before CMS-319 repair mode went on to the newest one after about 15 minutes. Now the holding page stays, with a new try every 6 hours, until the host serves the files or the read passes. The card can cause the same with a host that serves everything: if it changes bytes as they are written, each download fails its hash, which counts as the host's failure.
    - *New with CMS-319, accepted by Michael on 2 January 2027 (option A): the newest one comes later where the card refuses the new copy.* The lower one gets three more tries first, so the newest one is asked for after about 30 minutes, not 15, and later still when the host is slow. If the host fails one of those three tries, the newest one is not asked for in that round, and the next round is 6 hours later. Where a confirmed release comes, nothing is later than before.
  - *The floor.* With the marks lost only the key set's floor is known, so the release behind can be below the floor the lost marks held. A floor the marks still hold is never lowered, and a device with its files intact goes below its floor in the same way on an ordinary rollback.

  The search holds the worse case by name (`decision-search.test.ts`, the titles with RES-182). Accepted by Michael in four answers. On 1 January 2027: the rule with its worse case, and then the costs of repair mode. On 2 January 2027: a newest release that is gone or under a revoked key as ways into the worse case, with a revocation that never reaches a release that ends before its check; the newest one on the screen until its next third end in a row after the read passes; and the third case until a visit. On 2 January 2027 also: the three costs marked above as new with CMS-319, which are cases 1 to 3 of pull request 540 (option A, "choose A").

- **RES-183, a held copy that never starts and is kept** (section 5.1, step 3; board cards CMS-312 and CMS-319). A device does not fetch a release again while the copy it holds of it is one of three kinds: a copy with a file that never reads again (any file of the held copy, its `release.json` or one that it lists); a copy with a key id in its `release.json` changed into another valid one, which cannot be told from a good copy under a key that a later set lists; and something that is not a directory, in the place of the release's directory. **Since CMS-319 repair mode replaces the first and the third kind for its target** (section 13.1), on an image whose factory release has that change. This is what stays.
  - *Where the factory release can read the stored state,* as with today's levels, it runs as any release does and asks the channel. All three kinds are kept, and the device recovers when the next release is published, as that has another name.
  - *Where it cannot,* the screen shows the holding page until a visit in these cases, each with every other release that repair mode may fetch held in the same way or not on the file host:
    - the repair target's copy has a changed key id. A new release, a moved channel, a new key set and a restart were each run, and none helps;
    - the repair target's copy cannot be read, and the card refuses the new copy each time: no space for it, or a write or a rename that fails;
    - the same with an image from before CMS-319, as only the image changes the factory release.
  - *It waits, with no visit,* while the copy of the repair target cannot be read and the file host does not serve that release, or the card changes the bytes of each download as it writes them (the two look the same to the device). It tries again every 6 hours, and the old copy stays where it is, so a read that passes ends it too.
  - *New with CMS-319, accepted by Michael on 2 January 2027 (option A): what replacing a copy that cannot be read can lose,* a copy whose read would have passed later. Two cases. One: the power goes between the two renames of D7. The name is then free and the old copy is in the trash, which the launcher deletes at its start; the downloads are kept, and the device needs the file host for `release.json`. Two, a narrow one: a `release.json` that cannot be read for 15 minutes, on a device that lost its key set, with a release that TINNOX signed twice and a file host that serves the older signature. If the key of that signature is revoked later, the new copy is refused at start, where the old one would have started.
  - *New with CMS-319, accepted by Michael on 2 January 2027 (option A): a copy that goes bad again after each install* is fetched about every 15 to 20 minutes, up to 64 MiB each time, as every start of repair mode counts its tries from zero and the 6 hours never apply. A damaged copy does the same, also before CMS-319; new is that one that cannot be read does it too. By reading, not run.
  - *The one way out of the cases above without a visit.* An older confirmed release that is on the file host and not on the disk: repair mode fetches it. (Where the selection names a release last demoted that no mark confirms, as after lost files, repair mode goes on to that one. What that costs is RES-182.)
  - *Not one of the three kinds:* a copy whose `release.json` is gone, empty, cut short or changed in a signature (with its key in the key set held). Repair mode fetches that release again, and as the repair target it does not open the way to the release last demoted (RES-182), which it did with the repair rule of CMS-311 alone.
  - *The one exception, not practical.* A copy with a listed file that never reads gives way once a key set revokes its key and the release is signed again, as the key is judged before that file is read.
  - *Two stuck states with a whole release on the disk,* both on a device whose factory release cannot read the stored state. Release 12 fails its trial while 11, the confirmed one, is held in a copy that is kept: repair mode tries only 11, though 12 is whole. And after lost files 11 was fetched again and not tried yet, while 12 is held in such a copy: repair mode tries only 12, and nothing names 11, though it is whole. Where the copy cannot be read, CMS-319 closes both as long as the file host serves the target and the card takes it. A walk of the same faults with a factory release that reads the state found no dead end (run once on 1 January 2027, not kept as a test).
  - *What bounds it.* A fault of the card that stays, in every release repair mode may still fetch (one fault is enough where only one is left), and a factory release that cannot read the stored state. No unsigned release and none marked bad runs because of it. How often a card fails in these ways is not verified, and nothing of this ran on a Pi.

  Tests: in `repair.test.ts`, "repair mode: every release it may fetch is held in a damaged copy" holds each kind, what does not help, the way out and the exception, and "the demoted one is not asked for" holds the repair target with a damaged `release.json`. In `trial.process.test.ts`, with the real factory release, "the holding page stays, with a later release offered and after a restart" and "the same damage with state the factory release reads" hold the two outcomes. In `decision-search.test.ts`, "a directory that stays unreadable" holds the two stuck states by name. Accepted by Michael on 1 January 2027, without the three costs marked above as new with CMS-319 (two ways to lose a copy, and the repeated download). He accepted those on 2 January 2027, as cases 4 to 6 of pull request 540 (option A, "choose A").

### 13.3 Amendment of 8 December 2026: a release staged after the check

Seen on the bench Pi on 7 December 2026 (release 3 running, release 4 downloaded, the supervisor restarted): the first check logged `update_target`, then `update_switch_held` with `nothing_waiting`, then `update_staged` with `already: true`, all within 70 ms, and the switch then waited for the next check inside the window, up to 15 minutes later. The check hands the pointer to the downloader and decides the switch at once, while the downloader is still finding out that the release is already under its final name.

- **The switch is decided when a release is staged, not only after a check** (5.1 step 1, 8). The downloader tells the schedule of every staged release, and the schedule decides then on what the last check brought: the same rules, the same pointer answer if it is still fresh (15 minutes), no new request. If a decision is under way at that moment it is made once more when it ends. A release staged outside the window, or with a pointer answer that is no longer fresh, waits for the wake the schedule places, as before. So a download that ends inside the window also switches at once, which is what section 8 says: the first moment the conditions hold.
- Tests: `apps/player-supervisor/src/update/schedule.test.ts` ("a release staged inside the window is switched to at once", "staged while the check is still deciding", "a pointer answer that is no longer fresh") and `apps/player-supervisor/src/updater.staged.test.ts`, which replays the bench's sequence through the real downloader and schedule; each fails on the code before the change.

### 13.4 Amendment of 11 December 2026: a shorter wait after a first cut-off or stopped trial (CMS-83)

**Status: decided and built; not yet run on a device.** Michael took the seven choices marked "for Michael" below (A to G) on 11 December 2026, each as recommended; the decision is DEC-48 of `docs/decisions-2026-11.md`. The rule is built in `apps/player-supervisor/src/update/schedule.ts`, the one file of code that changes: `RETRY_SPACING_MS`, `attemptSpacing` and the `waitMs` of `decideSwitch` (task 83-2). The bench run is 83-7. Sections 5.3, 6, 7.2 and 8 point here as decided. Two agents reviewed the branch on 11 December 2026 (`docs/reviews/2026-12-11-cms-83-retry-spacing/`); the round found the limit under "What the cap bounds", which Michael accepted on 11 December 2026 as residual RES-126 of `docs/security/controls.json`; the number may change at merge if another pull request takes it first.

Seen on the bench Pi on 10 December 2026: release 5's trial was cut 30 s in by `infra/player-image/pi-checks.sh`, whose checks 4 and 5 stop the unit and kill the launcher (since pull request 156 it skips them while an update is under way). The launcher counted a deferral, as it should. The release was whole and still staged. The schedule then held it for 20 hours, because the attempt is written before the request and every attempt waits the same (5.3). A power cut in a trial costs the same: a night, for a trial that judged nothing.

**The rule.**

- The spacing step of the switch (5.3, 8) reads one more fact: the launcher's selection, which the schedule already reads for the resting rule. The wait since the last attempt is the **short wait, 30 minutes**, when all four of these hold, and 20 hours in every other case:
  1. the selection was read from its current file (`selection.json`), and it names no trial and no release waiting on a restored release's verdict;
  2. its last result is `cut_off` or `stopped`;
  3. that result's sequence is the waiting release's;
  4. the waiting release's own count of deferrals, found by its sequence and manifest hash, is exactly 1.

| The selection, as the supervisor reads it | The waiting release's deferrals | The wait since the last attempt |
|---|---|---|
| Neither generation could be read | Not known | 20 hours |
| The current file could not be read, and the generation before it (`selection.json.previous`) could | Any under 10 | 20 hours |
| Read from the current file, as in every row below. It names a trial, or a release waiting on a restored release's verdict | Any | 20 hours |
| No last result | Any | 20 hours |
| The last result is `confirmed`, `failed`, `inconclusive`, `environment`, `demoted` or `rejected` | Any | 20 hours |
| `cut_off` or `stopped`, of another sequence than the waiting release's | Any | 20 hours |
| `cut_off` or `stopped`, of the waiting release's sequence | 0 | 20 hours |
| The same | **1** | **30 minutes** |
| The same | 2 to 9 | 20 hours |
| Any, from either generation | 10 or more | No switch: `resting`, decided before the spacing |

| `attempt.json` | What the spacing step does (unchanged but for the length of the wait) |
|---|---|
| Absent | Switches: there is no attempt to wait from |
| Unreadable, or its time is later than the API's time now | Holds (`attempt_reset`) and writes the time now. The wait runs again from that time, and its length is the one the first table gives at each later check |
| A time less than the wait ago | Holds (`spacing`) |
| A time the wait ago, or longer | Switches: the time is written, then the request (S1) |

- **The order does not change.** The zone, the window file, nothing waiting, `resting`, no trusted time, a pointer answer that is not fresh, outside the window and the nightly restart are each decided before the spacing, as built. The short wait shortens none of them: a retry that falls due outside the window, or inside the hold around 03:30 (03:18 to 03:31), waits for the window or the end of the hold. The times are the API's, as for every other part of the switch.
- **When the retry comes.** At the first check at or after the short wait, so up to 15 minutes later (the checks inside the window). After a cut at 02:00 in the default window the release is asked for again at about 02:33. If the window closes first, the retry is the next night's attempt, as today. The smallest window a device may have is 30 minutes, and no retry fits in that one.
- **Why each condition.**
  - Condition 1, "names no trial". A selection that names a trial does not say how that trial ended. A supervisor that decides a switch can read one in three ways. The current file could not be read and the generation before it is the trial's start (`readSelection`). Or the launcher could not write a trial's end and went on, with the write owed to its next event. Or the supervisor is the trial itself: it starts its schedule once its own `confirmed` is written, before the launcher has recorded it (13.1).
  - Condition 1, "from its current file". When `selection.json` cannot be read, `readSelection` gives the generation before it, and the schedule takes that one for the resting rule, as it did before this amendment. It gives no short wait. The two faults of the paragraph above can come together: the launcher owes the end of the trial that started from the short wait, so the current file is still that trial's start, and the supervisor's read of that file fails. The generation before it is then the one from before the trial: the first cut, a count of 1, no trial named. That is the bold row, and it would give the short wait a second time, and again at each short wait while both faults last. The property test of 83-3 found this on the rule's first form, which took the selection from either generation; the rule was corrected the same day. It is in line with the first row: what the supervisor could not read from the current file gives 20 hours.
  - The second half of condition 1, a release waiting on a restored release's verdict, is refused by condition 2 already with the launcher as frozen: it names such a release only in the write that sets the last result to `failed`, and that result stays until the write that clears the name. The check is kept so that the rule does not rest on that.
  - Conditions 2 and 3. The last result holds a sequence only, not the manifest. A `cut_off` of another release, or a result that says something about the release (`failed`), the network (`inconclusive`) or the device (`environment`), is not a reason to hurry.
  - Condition 4 is the cap, and it also closes what condition 3 leaves open: two manifests under one sequence. When the launcher starts a trial it sets every other release's deferrals to 0 (7.2: the pointer moved), and only a release's own trial gives it a deferral, with its own last result. So a count of exactly 1 beside a `cut_off` or `stopped` of the same sequence means that this release's one deferral is that cut. A count of 0 means another manifest was cut, or the count was lost: 20 hours.
  - "Exactly 1" and not "under 2": a count the supervisor cannot find reads as 0 (`countsOf`), and 0 must mean the long wait.
- **For Michael (A, B, C).** Which endings get the short wait (recommended: `cut_off` and `stopped` only), how long it is (recommended: 30 minutes) and the cap (recommended: once per release, by the count of exactly 1). **Decided 11 December 2026: each as recommended.**

**Why the cap is a count and not a cause.**

- The launcher records how a trial ended, not why. `cut_off` is a trial found in the selection at the launcher's start: a power cut, a crash or a `SIGKILL` of the launcher, or a restart whose stop never reached it. `stopped` is a `SIGTERM` to the launcher in a trial: the unit stopped or restarted, an orderly shutdown. Either can also hide a trial that had already failed: a stop that comes after the trial child's end and before the launcher has decided on it (it waits `trialExitGraceMs`, 2 s, for such a signal) is recorded as `stopped`, and a failed trial whose end the launcher could not write, with the power cut before the owed write landed, is found at the next start as `cut_off`. Both paths are older than this rule, which is what makes them shorten a wait; the count bounds them as it bounds every cut: one retry at the short wait, then 20 hours (finding CRS-16 of `docs/reviews/2026-12-11-cms-83-retry-spacing/`).
- The release on trial can cause each of these. It can order a device restart: the watchdog's restart-device command is the supervisor's to run, and a release may change its own ladder (7.4). That is `stopped`. The launcher runs as the supervisor's user (RES-106), so the release can also send it `SIGTERM` (`stopped`) or `SIGKILL` (`cut_off`). It cannot fire the hardware watchdog itself, which only systemd feeds (`infra/player-image/README.md` 16.3); whether it could starve the board until that watchdog resets it is **unverified**.
- So evidence of a restart proves nothing about who caused it. A boot time later than the last attempt (`/proc/uptime`) is true after a power cut and after a release that restarted the device. It is false for the bench case that started this card, where a person's script stopped the unit and the board never restarted. **For Michael (D):** recommended not to read it. **Decided 11 December 2026: not read.**
- What a release cannot do without writing the launcher's files is lower its own count. The launcher is the only writer of the selection, and the count goes up at every deferral. It reads 0 again in five cases, and 0 is the long wait in each:
  - the release is confirmed: it is current and waits no more;
  - the launcher starts a trial of another release (7.2: the pointer moved);
  - the release is marked bad: its counts are dropped, and it is never asked for again;
  - its entry does not fit the selection's list of counts, which holds 16 releases and keeps the highest sequences. A release stays on that list for a stop until it is confirmed, and for a demotion for good, so this needs 16 releases sorted above the waiting one that were each stopped in a trial and not confirmed since, or demoted. A release whose entry does not fit when its deferral is counted is not counted at all: no short wait, and, as today, no rest;
  - both generations of the selection are lost.
- A count that starts again from 0 starts the ten deferrals again, as today, and with them the one short wait: after the release's next trial that is cut. The bound below holds through that, since it is on the time between trials.

**What the cap bounds.**

- A request made at the short wait needs the count at exactly 1 in the selection's current file. No trial starts without the write of its start (section 6: S2 comes before S3), so from the start of a trial that came from such a request the current file is that start or a later write, never an earlier one, **while the launcher's own start reads the current file** (the limit at the end of this list); the generation before it can be earlier, which is why it gives no short wait (condition 1). The launcher's record of the start names the trial (condition 1) until its end is written, and the end is confirmed (the release is current and waits no more), a clear failure (bad for good, or `environment` and a count of 2) or a deferral (a count of 2). A request for any other release finds a last result of another sequence, or that release's count at 0. So, under that condition, **after a trial that started from a request made at the short wait, the next request waits 20 hours, whichever release it names**, and any 20 hours hold at most two trial starts where they held one.
- **The bound is on trials that start, not on requests.** A request made at the short wait that starts no trial leaves the bold row as it was, and the request is made again a short wait later ("A request that leaves no result", below). No two requests are ever closer than the short wait.
- **A release that ends every one of its trials by a cut or a stop** still gets ten trials and then rests (7.2). Today that is one a night for ten nights. With this rule it is two on the first night and one on each of the next eight: nine nights. No trial is added; one is brought forward.
- **In seconds.** A trial shows the release's page for at most the verdict limit, 120 s (600 s at the most a key set may set, section 13), and then costs the restart the release caused. The worst first night goes from one such trial to two. The total before the rest stays ten trials: 20 minutes of a broken page at the design's limit, inside the window.
- **A pointer moved every night between releases that each cut their trials** gives two trials a night, where it gave one. The rest never comes in that case, with or without this rule, because a new target ends every other release's rest (7.2). Moving the pointer is TINNOX staff's act (14.2).
- **Known limit: a launcher that starts from the generation before the current file (RES-126, accepted).** Found by the review of 11 December 2026 (CRS-01 of `docs/reviews/2026-12-11-cms-83-retry-spacing/`), after Michael decided A to G. He accepted it on 11 December 2026 as a residual (section 13.2).
  - `readSelection` is the launcher's read too (`src/launcher/launcher.ts`, `begin`). When `selection.json` cannot be read at the launcher's start (a torn file, a bad block, a read error that passes), it takes `selection.json.previous`. After a trial that started from the short wait and was cut by the power, that generation is the first cut: a count of 1 and no trial. The launcher finds no trial in it, so it records no second cut, holds the bold row and writes nothing.
  - The supervisor then reads the generation before the current file: 20 hours (condition 1). But the launcher's next write of anything, for example an end of the current release's supervisor that it counts, puts what it holds back as the current file. That file is the bold row, and the next check at or after the short wait asks again: a third trial, about an hour after the first.
  - Storage that loses the synced write of the trial's start in a power cut gives the same with no read fault: the current file is the first cut again (section 12: what a flush keeps depends on the storage).
  - The count stays at 1, so each further fault of this kind gives one more trial at the short wait, and the two bounds above do not hold through it. The ten deferrals lose the same cut today, with or without this rule: the count is the launcher's, and a launcher that starts from an older generation has forgotten what the newer one held.
  - It takes a storage fault at a power cut inside a trial. The release on trial cannot cause one without writing the launcher's files (RES-106): an orderly restart syncs, and a signal loses nothing. Whether the bench Pi's card can tear or lose a synced `selection.json` at a power cut is **unverified pending runtime**.
  - No check of the generation before the current file closes it. After a read error that passes, the launcher's next write makes the trial's start the generation before. After a torn file both generations hold the first cut, which is also what they hold on a device where nothing went wrong, after any second write.
  - What would close it is a record of the supervisor's own that the short wait was used: the second field in `attempt.json` that E names below, or a small file of its own. Neither is built: E was decided against the second field, and a new file is a change of this design (it "adds no file" today). Michael chose on 11 December 2026 to accept this as a limit of the rule, beside "both generations of the selection are lost", and not to have the record built.
  - Held by an example test, which shows the third trial with the launcher's real `decide`: "known limit" in `schedule.retry.test.ts`. The property's model leaves the case out and says so.

**What the cap does not bound: a release that means to loop.**

- The wait is counted from a file the supervisor's user owns. With no `attempt.json` the next check switches at once (`readLastAttempt` reads an absent file as no attempt, and `decideSwitch` then has nothing to wait from). A release on trial that deletes the file before it cuts its own trial is asked for again at the restored release's first check, two minutes after its start, whatever the wait is. One that also rewrites the selection (RES-106) resets its own count and never rests.
- That is so today, under the 20 hours. Such a release is signed with the release key, or is a supervisor that was taken over: threat T18 and residual RES-106. The 20 hours, the short wait and the ten deferrals bound accidents and honest faults, not a release that means harm.
- This amendment reads two files, the selection and `attempt.json`, that RES-106 already gives to such a supervisor. It adds no file, no route and no writer. So it opens nothing beyond RES-106. RES-106's text names the selection, the marks and the key set, not `attempt.json`: the documents task (83-5) added those words to its reason, and Michael, whose residual it is, accepted the wider wording on 11 December 2026.

**A request that leaves no result (for Michael, E).**

- The attempt is written before the request, and the rule cannot see whether the last attempt came to anything: `attempt.json` holds one time. An attempt with no result leaves the selection as it was, so the wait after it is the one the selection already gave.
- **In every row of the first table but the bold one, that wait is 20 hours**, as today. The first attempt at a release that is lost between S1 and S2 (section 6: the launcher drops a request it finds at its start) still costs the night. It cannot be told from an old attempt without a second field in `attempt.json`, and that file is under the state level (13.1): a new format takes two releases. Recommended: keep the 20 hours. **Decided 11 December 2026: as recommended.** With it Michael accepts the next point: in the bold row a request with no result is made again every 30 minutes.
- **In the bold row** the request is made again at each short wait until a trial starts, which is why the bound above counts trials that start. Four things leave no result: a power cut, or a stop of the launcher, between S1 and S2; a request the launcher cannot read (`request_unreadable`); a trial whose selection the launcher could not write, so the current release starts instead; and a request the supervisor could not write, after which it goes on running. A request the launcher refuses is not one of them: it leaves `rejected`, and so the 20 hours.
- None of them starts a trial, so nothing of the waiting release runs and it cannot cause them. Each costs at most one restart of the current release's supervisor: no browser restart, as nothing is judged, and the page keeps its item on screen while the supervisor is away (section 12). At most one per short wait while the window is open: six in the default window, where today there is one a night.
- **The short wait must stay well above the launcher's demotion window, 10 minutes, frozen in the image.** A request the launcher cannot read is an end of the supervisor, and three ends each within 10 minutes of the start demote the current release (section 2). A supervisor that asks again has run for the short wait less a restart, so at 30 minutes its end clears the count (`ends_cleared`). A wait under 10 minutes would let a request that keeps failing demote a confirmed release. One case is outside that: a device that was off for longer than the short wait asks at its supervisor's first check, two minutes after the start, and a request the launcher cannot read then counts one end. That end demotes nothing by itself, and the next request comes a short wait later, from a supervisor that has run past the 10 minutes.
- The same second field in `attempt.json` would also use the short wait up at the request, not at the trial's end, and close this. Not proposed now.

**Where the rule runs.**

- The schedule that decides is the one of the release that runs as current: a supervisor on trial starts no schedule before its own `confirmed` (13.1). So a device has the short wait only once a release that carries it has been confirmed there, under the 20-hour rule.
- A device rolled back or demoted to an older release, and the factory release of every image built before this, wait 20 hours after every attempt. A fleet with both kinds is safe in both directions: the old rule is the stricter one, and the two read the same `attempt.json`.

**A trial on a dark screen (CMS-81; for Michael, F).**

- Updates switch between 02:00 and 05:00 by default, when many screens are off. CMS-81 decides how such a trial ends. If it ends `inconclusive`, this rule gives it 20 hours, like every other `inconclusive`. Recommended. **Decided 11 December 2026: `inconclusive` keeps the 20 hours.** A screen that is dark at 02:00 is dark at 02:30, so a retry at the short wait would meet the same screen and spend the second deferral in the same night.
- What that means for CMS-81: each dark night is then one deferral, and **the release rests after ten dark nights** until the pointer names another target. The ten and the rest are the launcher's, frozen in the image; no release changes them, and no spacing rule lifts a rest. So `inconclusive` cannot be the lasting answer for a screen that is off every night. A dark screen has to keep reporting, so that its trial is confirmed, or the switch has to wait for a lit screen before any attempt is written. That choice is CMS-81's.
- The alternative here: give `inconclusive` the short wait too. It is as safe as the other two, under the same cap: the release on trial writes that verdict itself and gains nothing a stop does not give it. It would help when the network dropped for a minute in the trial, and it does nothing for a dark screen.

**The test mode does not change (for Michael, G).**

- `TEST_SCHEDULE` (`src/updater.ts`, 13.1) shortens the first check and the checks inside the window, and nothing else: "the 20 hours between attempts ... hold as on a device". The short wait holds as on a device too. Recommended: no test value for either. **Decided 11 December 2026: as recommended; `TEST_SCHEDULE` is as it was.** A test value would reverse that recorded choice, would give one more thing to whoever can turn the test mode on, and would let the laptop test pass on a wait no device uses.
- The laptop test moves the API's time instead, which is the time the rule reads. The fake API of `device-update.process.test.ts` sets the pointer's `Date` (02:30 in Brisbane at the file's start, moving with the real clock) and tells displays apart by their device token. It gets an offset per display, added to that display's `Date` only, since the file's cases run at once on one API. The supervisor asks for the pointer every 5 s in the test mode and takes the newest answer's time, so it sees a time moved forward within seconds. Forward only: a time earlier than the last attempt is `attempt_reset`. The supervisor's own clock is not reachable from the test (it is another process); the unit tests inject theirs.

**Codes.**

- The hold stays `spacing`, in the status route and in `update_switch_held`. No new hold reason: `SCHEDULE_STATES` of `packages/player-state/src/update-route.ts` is a strict list that the page reads, and `pi-checks.sh` reads `schedule.state` for `switching` and for four codes that mean no switch can come, `spacing` not among them. `LAST_RESULTS`, the heartbeat's letters (7.4) and the launcher's events (`trial_cut_off`, `trial_stopped`, `release_deferred` with its count) do not change.
- One number is added to the log line of a `spacing` hold: `waitMs`, the wait that applies (1800000 or 72000000), so `update.log` shows which one a device is under. It is in the log only, not in the status route. The log takes codes and numbers; nothing parses that line strictly.
  - `decideSwitch` works the wait out from the selection (`attemptSpacing`) at every decision that reaches the spacing step, and returns it with a `spacing` hold and with a switch.
  - Today the schedule writes `update_switch_held` only when its state changes. The line for `spacing` is also written when the state stays `spacing` and the wait is not the one the last line gave (a selection that could not be read at one check and could at the next). Every other state logs as today.
  - When the request could not be written (`update_request_failed`), the schedule goes to `spacing` with no hold decision. The line then carries the wait of the decision that made the request: nothing was written to the selection, so it is the wait the next check finds.
  - An `attempt_reset` hold carries no `waitMs`; the `spacing` line of the next check does.

**Not changed.** No frozen file (`selection.ts`, `selection-files.ts`, `notes.ts`, the launcher) and so no image; `attempt.json` keeps its format and the state level stays 1 (7.3); the status route's lists; `TEST_SCHEDULE`. The guard of pull request 156 in `pi-checks.sh` stays: a cut trial still costs a deferral, and a second cut costs the 20 hours.

**Sentences the rule makes wrong.** Each said that every attempt, or a cut trial, costs 20 hours. The three rows of 83-2 were changed with the code on 11 December 2026; each other row is changed by the task it names.

| Where | What it says | Changed by |
|---|---|---|
| `apps/player-supervisor/src/update/schedule.ts`, the header's last condition and the sentence after the list; the comments on `SwitchDecision` and in `#trySwitch` | 20 hours after every attempt, however the trial ended | 83-2, done |
| `apps/player-supervisor/src/update/trial-request.ts`, the comment on `requestTrial` | After a request that could not be written, "the next one waits its 20 hours" | 83-2, done |
| `apps/player-supervisor/src/updater.ts`, the comment on `TEST_SCHEDULE` | "the 20 hours between attempts" hold as on a device: true still, and the short wait is added to it | 83-2, done |
| `apps/player-supervisor/src/update/device-update.process.test.ts`, the header's UPD-04 line and the comment before UPD-04's last check | "the night's attempt is spent (no second trial)" | 83-4, done |
| `infra/player-image/pi-checks.sh`, the header on checks 4 and 5 | A trial cut by a stop or a kill "holds the release for 20 hours" | 83-5, done |
| `infra/player-image/README.md` 19, the paragraph on `pi-checks.sh` | The same | 83-5, done |
| `apps/player-supervisor/README.md`, the row of `update/attempt.json` | "so the next waits 20 hours" | 83-5, done |
| Sections 5.3, 6 (S3, S4), 7.2 and 8 of this document | Point here as "proposed" | 83-5, done |
| `docs/security/controls.json`, RES-106's reason | Does not name `attempt.json` or the counts | 83-5, done; accepted by Michael, 11 December 2026 |

**Tests.**

- **Unit**, `schedule.retry.test.ts` (the earlier cases of `schedule.test.ts` only gained `waitMs` and the selection's source), on `decideSwitch`, one case for each row of the two tables: `cut_off` and `stopped` with a count of 1 hold one millisecond before 30 minutes and switch at 30; a count of 0, 2 and 9 holds 20 hours and 10 is `resting`; each other result with a count of 1; a last result of another sequence; the count held by another manifest under the waiting release's sequence; no selection; a selection that names a trial; one that names a pending release; the bold row read from the generation before the current file, which holds 20 hours, and ten deferrals read from it, which is `resting`. Each earlier hold (zone, window, resting, pointer, outside the window, the nightly restart) still holds with the bold row's facts and 31 minutes passed. No attempt switches; an unreadable or later attempt resets, and the wait after it is the row's. On `UpdateSchedule`: the request comes at the first check at or after the short wait, and the attempt is on the disk before it; the `spacing` line carries `waitMs`, is written again when the wait changes under an unchanged state, and after a request that could not be written carries the wait of that decision.
- **Property**, with fast-check: the launcher's real `decide` (`selection.ts`) and `decideSwitch` drive one model device through any sequence of steps forward in time, trial endings (every row of 7.2, the cut and the stop among them), requests that leave no result (each of the four kinds), selection writes that fail and pointer moves between releases, two of them under one sequence. The model's supervisor reads the selection's current file, the generation before it or neither at any check, also while the launcher owes a write; the counterexample that corrected condition 1 is kept as an example test beside the property. The model's time never goes back (a step back is `attempt_reset`, a unit case, and only lengthens the wait), its `attempt.json` is never removed, it has fewer than 16 releases, so no count is dropped from the list, and its launcher always starts from the selection's current file: a start from the generation before it is the known limit of "What the cap bounds", shown by an example test beside the property and not part of it. A count that does not fit the list is a unit case with the launcher's real `decide` (a seventeenth release, cut in its trial, is not counted and waits 20 hours). For every sequence:
  - after a trial that started from a request made sooner than 20 hours after the attempt before it, the next request comes 20 hours after that request or later, whichever release it names;
  - any 20 hours hold at most two trial starts;
  - no two requests are closer than the short wait; and when two requests in a row are closer than 20 hours, at most one trial started between them, the first request's own, and it ended `cut_off` or `stopped`;
  - a release that only ever defers rests after exactly ten trials when the pointer does not move;
  - `decideSwitch` never waits less than 20 hours unless the four conditions hold, against an oracle written from the first table, not from the code.
- **Process**, `device-update.process.test.ts` with the real launcher and supervisors (83-4): two cases, each on a device of its own, one for a stop and one for a power cut.
  - The stop. The launcher gets `SIGTERM` in release 13's trial: `trial_stopped`, a count of 1, and release 12, started again, holds on `spacing` with `waitMs` 1800000. The display's API time moves on 30 minutes: `update_requested`, and the trial starts again. A second stop: a count of 2, and `spacing` with `waitMs` 72000000. The time moves on to 03:35: no request in the next 20 s (four checks). It moves to 24 hours after the file's start: a request.
  - The power cut: the same, with `SIGKILL` of the launcher, the supervisors and the page, for `trial_cut_off`.
  - The step "moves on 30 minutes, then a request" fails on the code before the change.
  - **Where a moved time may land.** Inside the window and outside the hold around 03:30 (03:18 to 03:31), or the step tests that hold and not the spacing. The file's API time starts at 02:30, so the first move lands at 03:00 plus the time the case has run, which is before 03:18 while that is under 18 minutes. The case reads the API's time before each move and fails with that reason if the move would land in the hold; it does not wait.
  - **Time.** Each new case has two trials, three starts of the launcher and three moves of the time. A case does not wait for the trial's page as UPD-04 does: the launcher's record of a stop or a cut needs only the trial in the selection (`trial_started`). Measured on a laptop on 11 December 2026 with the file's five cases at once: 60 s to 67 s a case, two thirds of it the schedule's own fixed times. The two cases have the file's 170 s, like the other three (83-4 first gave them 120 s; the review gave them the file's limit, CRS-05). **Their time in CI is not measured: unverified pending runtime.**
  - UPD-04 as it stands should still pass: its API time has not moved 30 minutes when it reads `spacing`, and its matcher reads `reason` only, so `waitMs` beside it changes nothing.
- **On the bench Pi** (83-7, after the review; not run). Release N, which carries the rule, is confirmed first, under the old rule. Then N+1, signed with the development key, with the window set to now. The power is pulled about 30 s into N+1's trial: `trial_cut_off`, `release_deferred` with count 1, `update_switch_held` with `spacing` and `waitMs` 1800000, and a second trial within about 45 minutes. That one is cut too: count 2 and `waitMs` 72000000. The same with a stop of the unit for `trial_stopped`, on a release with a new sequence: a day later, or after `attempt.json` is removed once between the two cases, which the run's record then says. It is never removed inside a case: the wait is what the case tests.

## 14. The server side as built (U7, U10)

Written 6 December 2026 (board card CMS-67). Michael, 5 December 2026: only TINNOX staff choose which release a display runs; clients get no control, no portal page and no route (DEC-39). Nothing on the device, the image or the existing player contract changes: this adds one route to player protocol version 1 and no heartbeat field.

**Built, on a laptop (6 December 2026):** migration `0018_player_updates.sql`, its lookup `playerUpdateTarget` (`packages/db/src/sec.ts`), the route (14.3, `apps/api/src/routes/player.ts`), the staff tool (14.2, `scripts/player-update.ts` and `scripts/lib/player-update.ts`) and the alert (14.4, `apps/api/src/alerts.ts` and `apps/api/src/update-result.ts`), with their tests.

### 14.1 What is stored, and why there

| Table | Holds | Organisation | Who reaches it |
|---|---|---|---|
| `player_release` | A release TINNOX published: `product`, `sequence`, `manifest_sha256` (hex), `keyset_version` (the lowest key set version that lists its signing key). Never changed | None | `tinnox_definer` only: the function reads it, the staff tool inserts |
| `player_channel` | `product`, `name`, `sequence` (the release it offers, or NULL for none) and `keyset_version` (the lowest key set version its displays must hold, default 1) | None | `tinnox_definer` only: the function reads it, the staff tool inserts and moves it |
| `display_update` | One row for a display staff assigned: `display_id`, `org_id`, `product`, `channel`, `pinned_sequence` (NULL for no pin), and the alert's claim `alerted_result`, `alerted_at`; index `display_update_org_idx` on `org_id` | Tenant table, tenant policy | `tinnox_app` reads it and updates the two alert columns; the staff tool writes the rest as `tinnox_migrator` inside the organisation |

Foreign keys hold a channel to a release that exists, an assignment to a channel that exists, and a pin to a release of the same product.

**The options.**

| Option | Verdict |
|---|---|
| (i) Release and channel tables with no organisation, read by one narrow `sec.*` function; a tenant row per display for the assignment | **Taken** |
| (ii) A tenant row per display that holds a copy of its target, kept up to date by the staff tool | Not taken. A channel move becomes a write per display in every organisation, one transaction per organisation, so it can stop half way, and every release leaves a row per display in every customer's audit log. A channel with no display yet has nowhere to live, so a channel table is needed anyway. A display paired later is not the problem: the row belongs to the display, not to its registration |
| (iii) The channel map in the API's configuration | Not taken. A move would be a deploy, with no `audit_event` row |

**What the invariants decide.** Every table has forced row-level security, and a table `tinnox_app` is granted has exactly the tenant policy (`packages/db/src/schema-invariants.ts`). A table with no organisation therefore has no policy and no grant to `tinnox_app`, like `session`; and with no policy its owner reads and writes no row either. So `tinnox_migrator` cannot write `player_release` and `player_channel` as itself: the staff tool writes them under `SET LOCAL ROLE tinnox_definer` (`asDefiner`), with `INSERT` on both and `UPDATE (sequence, keyset_version)` on `player_channel`. No `sec.*` function writes them, so `tinnox_app` cannot.

**The function.** `sec.player_update_target(p_product text, p_channel text, p_pinned_sequence bigint)` returns `(sequence, manifest_sha256, keyset_version)`: no row when there is no such channel, one row otherwise, with a NULL `sequence` when nothing is offered. It reads the two tables above and no organisation's row, so it is not a read across organisations; its register entry is marked `crossOrg` only because its tables have no organisation. It takes what the route read from the display's own `display_update` row under row-level security. A caller that invents its arguments learns more than the route gives it: which release any channel offers and its key set version, and, since the pin is the caller's to choose, the manifest hash and key set version of every recorded release of a product that has a channel. None of it is an organisation's data, and the public file host shows the same once a release's files are there (U4), which is why a release is recorded only after they are (14.2).

**A channel belongs to a display, not to an organisation.** UPD-01 assigns one display, and an organisation-wide setting would be a second place to look. A display with no row is offered nothing (404), so a new display is untouched until staff assign it.

### 14.2 The staff tool

`scripts/player-update.ts`, in the manner of `scripts/provision-member.ts`, with its commands in `scripts/lib/player-update.ts` as provisioning's are in `scripts/lib/provision.ts`: it connects with `connectMigrator`, runs one transaction per command, and runs only on a controlled host (AGENTS.md section 1, "Hosts": in production from a person's CloudShell through the port forward, as `infra/aws/provision.sh` runs provisioning; never on the server). Every command takes `--executed-by <staff id>`: a work handle, never a personal e-mail address. A channel name never names a customer. All actors are `system`.

| Command | Change | Audit action, object, detail |
|---|---|---|
| `release-publish --product --sequence --manifest-sha256 --keyset-version` | Inserts the `player_release` row. A sequence already recorded is refused, saying whether the recorded hash is the one given ("same hash: nothing to do") or not | `player_release.publish`, `player_release` `<product>/<sequence>`, `{ keysetVersion, executedBy }` |
| `channel-move --product --channel (--sequence <n> [--first-channel] \| --none) [--keyset-version <n> [--confirm-keyset-raise]]` | Creates the channel or moves it. If no channel of this product in this environment currently offers the release, confirm with `--first-channel`. The result line records the confirmation only when it was needed. `--none` offers no release and takes no `--first-channel`. The key set version is never lowered: the statement sets `keyset_version = greatest(keyset_version, <new>)`, so it holds without a check before it. Without `--keyset-version` a channel keeps its own, and a new one starts at the product's highest (over its channels and its recorded releases), as it does when a lower one is given. A raise of more than 1 above the higher of the channel's and the product's highest recorded release's is refused without `--confirm-keyset-raise`, because it cannot be taken back. Under the product's advisory lock it reads these, then runs the one statement and prints the old and the new key set version | `player_channel.move`, `player_channel` `<product>/<channel>`, `{ sequence, previousSequence, keysetVersion, previousKeysetVersion, executedBy }` (both previous values null for a new channel) |
| `display-assign --display --product --channel` | Inserts the `display_update` row, or changes its product and channel; a pin stays | `player_update.assign`, `display` id, `{ product, channel, executedBy }` |
| `display-pin --display --sequence` | Sets `pinned_sequence` on an assigned display | `player_update.pin`, `display` id, `{ sequence, executedBy }` |
| `display-unpin --display` | Clears it | `player_update.unpin`, `display` id, `{ executedBy }` |

**Which offers count.** Each environment has its own database. The tool checks the product's channels and holds the product lock through commit. Repeating a channel's current sequence, including to raise its key set version, needs no `--first-channel`. A new offer needs it if no other channel currently offers the release. This includes the first release, a change on the product's only channel and a move back after the last offer was withdrawn. Another channel offering the release shows that someone chose a first channel. It cannot show that a screen ran the release. An offer counts even if the channel has no screens, every screen is pinned elsewhere, the offer is only a minute old or the pilot screens failed the trial and rolled back while the channel still offers it. A trial made only by pinning a bench screen does not count.

**The two commands on data with no organisation** write an audit row with no organisation (`org_id` NULL), which only the database administrator reads: no organisation's state changed. `tinnox_migrator` cannot write such a row itself (the tenant policy refuses it, and `sec.audit_unscoped` is for `tinnox_app`), so these use the one existing way: a single statement under `asDefiner` that makes the change and inserts its audit row (`WITH changed AS (...) INSERT INTO public.audit_event ... FROM changed`), returned as `auditedInSql(result, action)`, as `pending` of `scripts/lib/provision.ts` does (D25): it too runs in `changePreOrg` and enters no organisation. `changePreOrg` refuses the commit when that statement inserted no row. Nothing new is needed in `packages/db`. Each of the two statements is written as one literal and named whole, from its first character to its last, in an entry of `RAW_AUDIT_INSERTS` for `scripts/lib/player-update.ts`.

**The three display commands** are the ordinary pattern of `scripts/lib/provision.ts` (`fulfil`): `changePreOrg`, read the display's `org_id` under `asDefiner` (a display that is not deleted), `enterOrg`, write `display_update` as the migrator, return the event. The row is scoped to the display's organisation. The same definer read takes the display's name and, joined to `public.organization` (on which `tinnox_definer` has held `SELECT` since 0001), its organisation's name, and every result line names both, so a wrong id pasted from another ticket shows. There is no unassign: a display leaves updates by moving to a channel that offers no release, which keeps it answered (14.3).

**The statement each command is held to.** `changePreOrg` takes an `AuditStatement`, not a permit, and a tool cannot write one in place. So the tool has its own table of commands, as `PROVISION_COMMANDS` is, each row with the one action it audits, and a `playerUpdateStatement(command)` that makes the statement from that row with `issueAuditStatement`, as `provisionStatement` does. That is why its file joins `STATEMENT_ISSUERS`.

**Registers the tool joins**: `STATEMENT_ISSUERS`, `PRE_ORG_CHANGE_FILES`, `RAW_AUDIT_INSERTS` and `MIGRATOR_URL_READERS` of `eslint.config.js`; the five actions above and `player_update.alert` in `AUDIT_ACTIONS` and `AuditEventShapes`, each with its case in `tests/integration/audit-failure.test.ts` and its wording in `apps/portal/src/lib/activity.ts`; the new use in the `why` of `tinnox_definer`'s `SELECT` on `display` (`grants.json`); and AGENTS.md section 1 (the hosts, and the new caller of `asDefiner`).

**Release order** (no other runbook holds the signing and publishing steps, so it is here):

1. Sign the release. The signing run prints the manifest's SHA-256.
2. Upload the release's files, `release.json` included, to the file host, and check that they are served.
3. Only then run `npm run player-update -- release-publish`, with `--manifest-sha256` copied from the signing run's output (not retyped from anywhere else).
4. Start with a small channel (`channel-move --sequence <n> --first-channel`). Check that its screens ran the release before moving a wider channel. While the small channel still offers it, omit `--first-channel` on the wider one. **A release that declares an image feature it needs** (section 17, DEC-47) moves to a channel only after a release that holds the skip, and declares no need, is confirmed on every display of that channel: a device on an older release cannot skip, and stages and trials the release as before. The steps are in 17.9.

Later improvement, not built: `release-publish` fetches `release.json` from the file host and compares its hash before recording.

**Limits to know.** A release is recorded only after its files are on the file host: the record's hash is then nothing the host does not already publish (14.1). A release record cannot be changed: a wrong hash only makes devices reject the release (`x`), and the cure is the next sequence. An audit row must not hold a run of 32 or more token characters (`scripts/lib/audit-row-scan.ts`), so no row carries the manifest hash and the tool refuses a product of 32 or more characters (today's is 19). The tool takes sequences of at most 8 digits (99,999,999), though the contract and the device take 15: the heartbeat's version string holds 40 characters, and two longer sequences would not fit beside the version, so the result would never be reported (14.4, RES-117). The tool checks no image feature and stores none, for a release or for a display (17.9).

### 14.3 The pointer: `GET /player/update`

- **Who.** The device token, through `authenticate()` as every credentialed player route: an unknown and a revoked token both get 401. A deleted display's registration is revoked, so it gets 401 too.
- **How.** One `readOrg` on the credential's organisation: `SELECT product, channel, pinned_sequence FROM display_update WHERE display_id = $1 AND org_id = app_org_id()`, then `playerUpdateTarget(tx, ...)` on the same handle (`pinned_sequence` is a `bigint`, which arrives as text). The route takes no id, reads nothing else and writes nothing: its statement is `read_only`. The answer is parsed with `PlayerUpdatePointerSchema` before it is sent.

| Field | From |
|---|---|
| `product` | `display_update.product`, which staff gave at the assignment. The device sends none and refuses a pointer for another product |
| `target.sequence`, `target.manifestSha256` | The `player_release` row the pin names, else the one the channel offers |
| `keysetVersion` | The higher of the channel's `keyset_version` and that release's. With no target, the channel's |

| Answer | When | What the device does |
|---|---|---|
| 404 | The display has no `display_update` row | Offered nothing: it drops a release that waits. Inside a trial a 404 is no answer (13.1) |
| 200, `target` null | Assigned; its channel offers no release and it has no pin | Stays on what it runs and drops a release that waits; still fetches the key set the answer names. This is how a revocation reaches a channel that is held |
| 200, a target | Assigned, with a pin or a channel that offers a release | Section 5 |

- **When a channel moves** one row changes, and every display of the channel that is not pinned gets the new target at its next check. For a rotation or revocation without a new release, run `channel-move --keyset-version <n>` on each channel. Keep its current `--sequence` or use `--none` if it offers nothing. Neither needs `--first-channel`.
- **Headers.** `Cache-Control: no-store` (the `/player` hook sets it), no `Age`, and Node's own `Date`: the device's trusted time (5.3).
- **No `Origin` header.** The supervisor is not a browser and sends none. The CORS block of `routes/player.ts` only decides headers, and the request is answered: `apps/api/test/player-update.integration.test.ts`, "answers with the headers the device takes its trusted time from, also with no Origin header (14.3)", sends a valid token with and without `Origin` and reads 200, `application/json`, `Cache-Control: no-store`, no `Age`, a well-formed `Date`, and an `Access-Control-Allow-Origin` only on the request that had an `Origin`.

### 14.4 The rollback alert

- **Which results.** `f` (failed, rolled back), `d` (demoted), `x` (rejected) and, since board card CMS-82, `n` (skipped: the image lacks a feature the release needs, section 17): each says a release did not run on a display. `n` is the supervisor's own refusal, not a launcher result; 17.7 has its letter, its place in the string, its wording and its migration. Not `i`: the trial was cut off by power, a stop or the network, says nothing about the release, and is tried again, ten times at most. Not `e`: the restored release failed too, which is a fault of the device, not of the update. The schema (`display_update_alerted_shape`) already accepts `e`, and the migration of 17.7 adds `n`; the code raises only `f`, `d`, `x` and `n`.
- **Where it is read.** The newest `heartbeat_log` row of the display's active registration: `payload->'player'->>'version'`. A display's heartbeats are stored at most once in 10 s and kept 24 hours by default, and the page sends the string in every heartbeat. The heartbeat route, its contract and its statement do not change: a heartbeat stays unaudited telemetry.
- **Parsed strictly.** `player-device/<version> r<running> <letter><sequence>`, the letter one of `f`, `d`, `x`, `i`, `e` and `n`, sequences of 1 to 15 digits with no leading zero. Any other string raises nothing. The page leaves the result out when the whole string would pass the heartbeat's 40 characters (`deviceVersion` in `apps/player-web/src/platform/device-platform.ts`): with a five-character version the two sequences have 17 digits between them, and past that, or with a longer version, no result is reported and no alert is raised (RES-117). The staff tool records sequences of at most 8 digits (14.2), so two fit with a version of up to 6 characters. The report is the device's own word: a device can claim any result string, so the alert is evidence from software (RES-118). Only a display with a `display_update` row is read: one that is not assigned is offered nothing and has no result.
- **The claim.** In the `display_alerts` run of `apps/api/src/alerts.ts`, in a `changeAsJob` transaction of the organisation's own that runs after the one of the offline and reporting-again claims, so a failure here (a statement timeout on the heartbeat read, say) rolls back only the update claims; one statement per display with such a result: `UPDATE display_update SET alerted_result = <letter><sequence>, alerted_at = <the run's time> WHERE display_id = ... AND org_id = app_org_id() AND alerted_result IS DISTINCT FROM ... AND (alerted_at IS NULL OR alerted_at <= <the run's time> - interval '1 hour')`. One row updated is the claim. The change returns the event `player_update.alert` (actor `system`, object `display`, detail `{ code, sequence, running, recipients }`), `changeAsJob` writes it before COMMIT, and the e-mail goes out after a commit that is known, at most once, as CMS-15 built it, for each of the two changes on its own. The job's row of `JOB_AUDIT` gains the action.
- **Deduplication.** The page sends the same string until the next result; a string equal to the claim raises nothing. The hour bounds a device, which is not trusted, that alternates two strings. The row is never deleted, so nothing is closed without an audit row. **Limits:** `alerted_result` is never cleared, so a second equal result (`f13`, a confirmed run, then `f13` again) is never raised (RES-115); and a result replaced by another inside the hour is passed over if it is gone when the hour ends (RES-116).
- **Who receives it: TINNOX staff, not the organisation's alert addresses.** Staff own updates, and a customer can do nothing about a failed one. One list of staff addresses in the API's configuration (`PLAYER_UPDATE_ALERT_EMAILS`, a new name of `RUNTIME_ENV_NAMES`); with none, nothing is claimed or audited, and each run logs one error per organisation (`{ orgId, waiting }`, no addresses) while a result waits, so it is raised once the list is set. A failed send is logged at error level and not retried, for staff as for customers, so its claim is spent (the "no retry" shortcut of `alerts.ts`). The subject is `Player update did not take: display <display id>`: the names are the customer's text, and the trigger is a report the device controls, so none is in the subject. The body names the screen, the site and the organisation on labelled lines, the running release and the result, and says that the result is the device's own report; the audit row holds none of the names. Decided: 14.5. **Limit (RES-114):** the `display_alerts` loop runs only when the API has a mailer (`SMTP_HOST`), and production takes only a host that `REVIEWED_SMTP_HOSTS` lists, and none is set yet (`docs/security/operations-and-release-checklist.md`, section 8). So in production today no update alert is claimed or audited at all, as with the offline alert of CMS-15, so until the alert runs in production a pilot site's rollbacks are found by the database administrator's daily read of `heartbeat_log`, and no unattended site goes live before it runs (DEC-39 U10); the alert's claim and the error about an empty list happen only where the loop runs.
- **What only a later heartbeat version, which carries `run`, could do.** Give each result its own time or id, so that a second equal result (`d13` again after a confirmed run) is a new claim, and a result replaced inside the hour is not passed over; report the product; and carry the result in a field of its own instead of a version string.

### 14.5 Not verified, and for Michael

**Not verified.**

- That nothing in front of the API (a CDN, the load balancer) rewrites `Date` or adds `Age` (section 12). The no-`Origin` request is verified by the test of 14.3.
- The staff tool through the port forward to the hosted database.
- The update alert in production: it does not run there until `SMTP_HOST` is set (14.4).
- UPD-01, UPD-05 and the alert of UPD-03 pass on a laptop (`docs/acceptance-tests.md`). Nothing here ran against a device, a real mail server or a CDN.

**Verified on a laptop.** `auditedInSql` under `changePreOrg` with no organisation entered has a precedent that is tested (`pending` of `scripts/lib/provision.ts`, whose rows carry an organisation). A row with no organisation written that way runs in `tests/integration/player-update-tool.test.ts`, "records a release once, with one audit row with no organisation and no manifest hash".

**Decided** (Michael, 6 December 2026: "take all five", on the review of pull request 102):

1. **Who gets the update alert.** TINNOX staff only, at addresses in the API's configuration, as built; with none configured nothing is claimed and an error is logged (14.4), so no alert is lost.
2. **Whether `e` raises an alert too.** No for the pilot, as built; the schema already accepts it, so adding it later is one letter in the alert's list. Revisit after the pilot.
3. **SH-70.** Michael owns it; review by 6 March 2027 (`docs/shortcuts.json`).
4. **Release order.** Accepted as procedure: the "Release order" steps of 14.2.

**Decided.** What a customer sees (Michael, 6 December 2026: "sounds good to me"). TINNOX's update actions stay in the customer's activity log, under their own category `player_update`. It is not an activity category, so only members with `audit.read` (Admins and Owners) see them in the portal, the same audience as provisioning's rows. Before this change they sat under `display`, an activity category, and Viewers and Editors saw them too. It is done now because `audit_event` is append-only and the category is the first part of the action: a later rename would leave old rows under `display`.

## 15. The fetcher (board card CMS-63)

Written and built on 8 December 2026. It closes RES-113 for every image built from here on. **Built and tested on a laptop; nothing of it has run on a Pi, under systemd or through the firewall** (15.8).

### 15.1 Why

Since step 15 the supervisor both serves the kiosk on `127.0.0.1:7421` and makes the updater's HTTPS requests. So piece 12 took the loopback-only packet filter off its unit and put a firewall chain for its user in its place (RES-113): a supervisor taken over, or a release that binds every address, is then held only by a firewall that fails open, and reaches any host on port 443. The supervisor is the part that changes with every release, runs the largest code and holds the device token, so it is the wrong program to hold the device's one way out.

### 15.2 The split

| Program | In | Does | Does not |
|---|---|---|---|
| **The fetcher** (new) | The image, frozen | Listens on a Unix socket. Sends one GET to an address under the image's API origin or under the image's file host, with a token only to the API origin, and hands the status, the headers and the body back as they come | Verify, parse, store or decide anything; follow a redirect; read or write any file but its socket; start a process |
| **The supervisor** | A release | Decides what to ask and when (the pointer, `release.json`, the files, the key sets, the trial's two requests, repair mode's). Applies every rule to the answer: a redirect and a compressed body refused, the stall and the deadline, the size, the hash, the signature. Writes the downloads and stages the release | Send or receive a packet that is not loopback: its unit drops them |
| **The launcher** | The image, frozen | As before: checks a release whole before it starts it, and at every start. Passes the socket's path on to the supervisor | Use the network |

- **The fetcher hands over unverified bytes.** It knows no release format and no key. The supervisor verifies what it gets exactly as it verified what it fetched itself, and the launcher checks every file again at every start. So a fetcher that went wrong can do what a hostile file host could already do: withhold, or send bytes that are refused. It is not a new place where trust is put.
- **Why not verify in the fetcher.** Every check it made would be a check that can never be fixed without a visit, and a wrong one would stop every update on every device. The release format already has two verifiers; a third in frozen code adds a way to fail and no protection.
- **Why not hand the bytes to the launcher.** The launcher starts and judges releases; a download runs for minutes in the background while a release plays. Putting the download behind the launcher would put it, and its many edge cases (section 5), into frozen code.

### 15.3 Decision: the two addresses are the image's

The fetcher must know where it may send a request without taking the supervisor's word for it. Three ways:

| Option | Verdict |
|---|---|
| (a) The API origin and the file host are settings of the fetcher's unit, written by the image build: the recipe's `tinnox.api_origin`, and the file host the factory release was built with | **Taken** |
| (b) The file host is read from a release's signed `supervisor/release-config.json`, which the fetcher verifies itself against the roots and the key set | Not taken. The fetcher would need the release format, the key sets and their rotation rules, in frozen code. A revoked key would then decide whether a running release may still fetch its replacement, the case section 13 took care to keep open |
| (c) The supervisor names the host in each request | Not taken. A supervisor taken over would reach any host on 443 again: RES-113 with one more program in the path |

**What (a) costs.** On an image with the fetcher, a release must be built for the image's file host. A release built for another one cannot fetch from this device at all: the fetcher refuses the address (`destination`), the trial's rule 3 reads that as a definite answer (13.1) and fails the trial as `file_host`, and the release is taken back and marked bad, as any release that could never fetch its successor is. The file host can still move, by DNS: it is a hostname TINNOX owns (U4). It cannot be renamed without a new image. The API origin has had exactly this limit since step 11: the bundle and the launcher's unit carry it. The owner decides whether that is acceptable for the field (`infra/player-image/README.md` 19.11).

### 15.4 The protocol, version 1

It is fixed for the life of an image, so it is as small as the supervisor's needs allow and leaves every judgement to the supervisor. The code is `apps/player-supervisor/src/fetcher/relay.ts`.

**The request**, HTTP/1.1 over the Unix socket:

```
GET /v1/get
tinnox-fetch-url: <the whole address>
authorization: Bearer <token>        only for an address at the API origin
range: bytes=<from>-[<to>]           optional
accept: <printable ASCII>            optional
```

| Rule | Why |
|---|---|
| The address must be in the URL parser's own form | What is checked is then what is asked: an address the parser would rewrite (a host in capitals, a default port, `..`, a backslash, a tab) is refused, never corrected |
| It must start with `<API origin>/` or `<file base>/`, and its path is plain segments: letters, digits, `.`, `_`, `-`, never `.` or `..`, at most 16 | No path can leave the base, and no user, fragment or encoded character can hide another host |
| A query of unreserved characters is allowed, at most 4,096, and the whole address at most 8,192 | The host is what is held, not the path. A later release may need a route or a file the fetcher has never heard of; the pointer's rule (13.1) is that a new fact gets a new path. A host that hands out signed addresses puts a thousand characters and more in the query |
| `authorization` is passed on only when the address is at the API origin; otherwise the whole request is refused | Control B19.6 (the token goes to the API origin only) now also holds in frozen code |
| GET only. Besides the address, the token and `range`, only `accept`, `if-range`, `if-none-match` and `if-modified-since` are passed on, each printable ASCII of at most 256 characters; nothing else is read, and no body | What the supervisor has to tell the API goes through the page, as the update result does (7.4). The three conditions cost nothing today and would need an image to add: a resumed download that must be of the same file, a check that costs nothing when nothing changed |
| One request on one connection. A second request written on the same connection is refused by Node and never reaches the relay; a connection that closes gives its place back whatever became of the answer. The client keeps its sending side open until the answer has ended | Each answer closes its connection anyway. Without this, one write of several requests by a taken-over supervisor took every place until the fetcher's process ended, past the supervisor's own end (`docs/reviews/2026-12-08-cms-63-fetcher/`, review-fable finding 1) |

**The answer.**

| Case | Answer |
|---|---|
| The host answered, with any status | `200`, `tinnox-fetcher-status: <the host's status>`, the host's own headers (but those of one connection, and `Set-Cookie`), the body as it arrives. The host's `Date` is passed on and the fetcher adds none: it is the updater's trusted time (5.3). A redirect is handed back like any other status; nothing is followed |
| The body breaks off, or stops for 120 s | The answer is broken off. It never ends cleanly short. The host's side is not read while the supervisor does not read, so a reader that takes no byte for 120 s loses the request too |
| The host ends the request with no answer (a `101` it was not asked for) | `502`, `network` |
| The host gave no answer | `502`, `tinnox-fetcher-failure: network` or `stall`, and the network stack's short code in `tinnox-fetcher-cause` |
| A request the fetcher does not take | `tinnox-fetcher-failure: request` (400, 404, 405), `destination` (403), `authorization` (403) or `busy` (503: more than 8 requests under way) |
| `GET /v1/about` | `{"format":"tinnox-fetcher","version":1,"apiOrigin":…,"fileBase":…}` |

- **Each address of a host is tried for 5 s** before the next one is (`attemptMs`), not Node's 250 ms: on a site with no IPv6 and a host that publishes IPv6 addresses too, every IPv4 attempt would otherwise be given up after 250 ms and a slow link would never connect (review-fable finding 2). A single address is tried as long as the 120 s allow.
- **The limits are outer bounds.** The supervisor still ends its own request after 60 s without a byte and at its total deadline (5.2, 13.1), and the fetcher ends the host's side when the supervisor goes away. The fetcher's own 120 s only catch a supervisor that never does. There is no limit on a body's size: the fetcher stores nothing, and the supervisor cuts a body off at its declared size.
- **A change is a new path** (`/v2/…`). A release can ask for it and fall back when the answer is 404.
- **The certificate store is the image's Node's.** Every updater request is now checked against the certificate authorities compiled into the image's Node (the official build of CMS-73 does not read `/etc/ssl/certs`; Debian's Node did), which a release cannot change. Both hosts must stay on certificate chains to roots that Node holds, for the life of every image in the field (an operating duty, `infra/player-image/README.md` 19.11).
- **No proxy.** The fetcher connects to its two hosts directly. A site that reaches the internet only through a proxy (board card CMS-76) needs a fetcher that knows of one: a new image, never a release.
- **What the fetcher logs:** its start, its stop, and a refusal by its reason, at most once in ten minutes for each. Never an address, a header, or a line for an ordinary request (the card's writes).

### 15.5 The user, the unit, the socket, the firewall

| | The fetcher | The supervisor (and the launcher) |
|---|---|---|
| User | `tinnox-fetcher`, uid and gid 943, no login, no home. Owns no file | `tinnox-supervisor`, 942, as before |
| Unit | `tinnox-fetcher.service`: `/usr/bin/node /opt/tinnox/fetcher/fetcher.mjs`, three settings (the socket, the API origin, the file host), `Restart=always`, the supervisor's sandbox lines, nothing writable, `SocketBindDeny=any` | `tinnox-supervisor.service`, with `IPAddressDeny=any` and `IPAddressAllow=localhost` back, `RestrictAddressFamilies=AF_UNIX AF_INET`, `SupplementaryGroups=tinnox-fetcher` and the setting `TINNOX_SUPERVISOR_FETCHER_SOCKET` |
| Socket | `/run/tinnox-fetcher/fetcher.sock`, mode 0660, in a directory 0750, both the fetcher's user's and group's | Reaches it through the group, which nobody else is in: not the kiosk user, not any other unit |
| Firewall, output | Port 53 and TCP 443 or the API's port, on any interface; the rest dropped and counted, so nothing to the supervisor's port | Loopback only; the rest dropped and counted (a second layer under the unit's filter) |
| Files on `/data` | None; it reads none | As before |

- **It listens on no port.** A Unix socket is not reachable from the network, needs no bind address to get right and no header check: who may ask is a file mode.
- **Its two addresses** are written into its unit by the image build: the recipe's API origin, which the launcher's unit has too, and the file host read from the factory release's own `release-config.json`. The build refuses an image where they differ from those.

### 15.6 The supervisor's side, and an image without a fetcher

- **One way out, chosen once.** `apps/player-supervisor/src/update/http.ts` stays the one file that calls out. When the unit names a socket (`TINNOX_SUPERVISOR_FETCHER_SOCKET`), `main.ts` routes every request through it for the life of the process; no caller chooses, so none can forget. The rules of sections 4 and 5.2 are applied to the fetcher's answer by the same code as before. A refusal of the fetcher's own is the failure `fetcher`, with its reason as the cause (`FETCHER_DESTINATION`).
- **The launcher passes one more setting on**, `TINNOX_SUPERVISOR_FETCHER_SOCKET` (`src/launcher/config.ts`). It is the one change to a frozen file. No format and no decision of the launcher's changed, so `LAUNCHER_PROTOCOL` stays 1 and a release needs to know nothing about which launcher started it.
- **A pilot image has no fetcher** and sets no socket. A release then asks the network itself, as step 15 built it, under RES-113. One release serves both kinds of image. A release built before this change, started on an image with the fetcher, could not fetch anything (its packets are dropped); the factory release of such an image is always a release that knows the fetcher, and the server offers only later ones.
- **What a supervisor taken over can still do** (RES-120): ask the API as the device, whose token it holds (RES-104), and fetch any file of the file host, as often as it likes; keep the fetcher's eight places busy while it runs, so that no update is fetched until the launcher takes the release back or it is restarted (its places come back when its connections close); and serve the kiosk browser a page whose own requests nothing of the supervisor's or the fetcher's limits, so that through the browser it still reaches any host. Its own process cannot reach or be reached by any other host, and it cannot make the fetcher resolve a name other than the two hosts'. What the fetcher closes is the supervisor's own packets: a listener on every address, and a connection from its process to any host on any port (the local network's other devices above all).

### 15.7 Tests

| What | Where |
|---|---|
| The address rule, the headers passed on, the answer; nothing sent to an address under neither base; no token to the file host; no redirect followed; a broken body never a clean end; the limits; the log (control B19.9) | `apps/player-supervisor/src/fetcher/relay.test.ts`, against real hosts on loopback |
| The process: its socket's mode, a stale socket, its refusals at start, its stop | `apps/player-supervisor/src/fetcher/fetcher.process.test.ts` |
| The supervisor's GET through a real relay: status, headers, the API's `Date`, a range, redirect, encoding, stall, deadline, stop, a broken body, the fetcher's refusals, no fetcher at all; the trial's `not_the_images` | `apps/player-supervisor/src/update/http.fetcher.test.ts` |
| **Every case of the download again through a real relay** (58 cases: the pointer, the key sets, `Range`, truncation, corruption, stalls, retries, the token to the API only) | `apps/player-supervisor/src/update/download.fetcher.test.ts`, which runs `download.test.ts` whole a second time |
| The built `fetcher.mjs` relaying on the image's own Node (20.19.2 in the build container before CMS-73, 24.23.0 since): 3 MiB byte for byte, a range, the token and the API's `Date`, a redirect handed back, a body that breaks off, several requests on one connection | The build guard's smoke run (`fetcher-smoke.mjs relays`, `infra/player-image/README.md` 19.7) |
| The bundle: six modules of Node's and nothing else | `scripts/player-release/image.test.ts` |
| The pin on the fetcher's three files | `apps/player-supervisor/src/launcher/frozen.test.ts` (B19.3) |
| The image: the file, the user, the unit's reviewed lines and two addresses, the socket's group, the packet filter back, the firewall's two chains, and the fetcher started from the image and asked through its socket by the supervisor's user and by the kiosk's | The build guard, the inspection, `ci.sh` and the planted faults of `test-guards.sh` (`infra/player-image/README.md` 19.11) |

### 15.8 Not shown

Nothing ran on a Raspberry Pi. So, unverified until `infra/player-image/pi-checks.sh` passes on the bench (README 19.9, check 7): the fetcher's unit under systemd (its sandbox, its runtime directory, `SocketBindDeny=any` with name lookups); the supervisor's unit reaching the socket through `SupplementaryGroups=` under `ProtectSystem=strict`; that `IPAddressDeny=any` is in force there (step 11 showed it in QEMU; the Pi's kernel was shown to apply the unit's other filters in step 15); the firewall's two chains; a real name lookup and a real TLS handshake from the fetcher; an update fetched end to end through it. No test here uses TLS: the tests' hosts are plain HTTP on loopback, and the https path differs only in the module that opens the connection (`node:https` with Node's defaults, which check the certificate against the system store).

### 15.9 The review round

Two reviewers that built none of it read the change before it was frozen into any image (`docs/reviews/2026-12-08-cms-63-fetcher/`, with the outcome of every finding). Fixed: one write of several requests on one connection took every place of the fetcher for as long as its process ran; each address of a dual-stack host was given 250 ms; a `101` from a host was never answered; the build guard judged the fetcher's unit by a list of refused settings, so a path bound over its program passed, and looked for its group by name only; the query was too short for a signed address and no conditional header was passed on; the supervisor could not tell a missing fetcher from a host that refused; a release staged in the moment a decision ended still waited for the next check; and the built fetcher had never relayed a request on the image's Node. Left for the owner: RES-120 as now worded, a second file host name in the image as a reserve, and the image's certificate store. Recorded here from the same round: a file base with a path holds releases to that path, so a bare origin is the better file base; an address that is both malformed and for another host is refused as a `request`, which the trial reads as no answer, so such a release is deferred each night rather than marked bad.


## 16. The production release key in AWS KMS (board card CMS-68)

Written on 9 December 2026 on `main` at `92e9d3e`. U1 took a key service before the first site nobody visits, and DEC-39 named it: AWS KMS in Sydney, plain Ed25519. This section is what was built for it; when it was written, nothing of it had been created in AWS or run against KMS (since then: 16.6).

### 16.1 What signs what

| Environment | Release key | Signed by | Where (U1, U6) |
|---|---|---|---|
| Test (`app.test.tinnox-one.com.au`) | A key file | A person, by hand: `sign --key-file` | Michael's machine, as before (U6: test only) |
| Production | An Ed25519 key in AWS KMS that never leaves it (`ECC_NIST_EDWARDS25519`) | The job of `.github/workflows/player-release.yml`, after the owner approves it: `sign --kms-key` | KMS in `ap-southeast-2`, through the role of `infra/aws/release-signing.yml` |

The roots are unchanged (U2, board card CMS-64): they sign key sets only and never sit in KMS or a workflow. The production key reaches devices as any release key does, as a record of a key set the roots sign, limited to the product, the production environment and a range of sequences (section 3.3).

### 16.2 The algorithm and its one limit

KMS signs an `ECC_NIST_EDWARDS25519` key with `ED25519_SHA_512` over a `RAW` message, which is plain Ed25519, the one algorithm the frozen launcher accepts (3.3). Its other Ed25519 algorithm, `ED25519_PH_SHA_512` over a `DIGEST`, is Ed25519ph, a different signature the launcher would refuse; the key's policy allows neither it nor a `DIGEST` message, and the tool never asks for it. AWS's `Sign` reference (read 9 December 2026) gives the message a maximum of **4096 bytes** and requires `RAW` with `ED25519_SHA_512`; its announcement of 7 November 2025 says Ed25519 keys are offered in all Regions, which covers Sydney, though no page names Sydney itself. Whether the signature KMS returns is plain RFC 8032 Ed25519 is not stated on the `Sign` page; the tool checks every signature it gets with the key's public half before it writes it, so a different signature is refused, not shipped.

The signed message is the kind's prefix (25 bytes) and line 2 of `release.json`, so **a release's manifest may be at most 4071 bytes**. Release 4 on the test file host lists six files in 1100 bytes, and each file adds about 120 bytes, so about 30 files fit. The device format allows 256 KiB and 200 files (3.2); the bound is the key service's, and the device's limits stay as they are. `build` refuses a manifest past the bound for every environment, since a test release is the same tree, so a bundle that grows too many files fails the image workflow's check before anything is signed. Should the bundle need more files, the remedies are fewer, larger files (the device build is a handful of files today), not Ed25519ph, which would need a new launcher and so a visit to every device. The `imageFeatures` field of section 17 is part of line 2 and counts toward the bound like every other byte; `build` checks the bound on the manifest with the field in it. One name, `fetcher-1`, adds 30 bytes; the three names known on 11 December 2026 together add 72; the format's limit of 16 names of 32 characters adds 578, about what five files take.

### 16.3 The release tool

- `sign <tree> --roots … --keyset … --kms-key <ARN>` (also `TINNOX_RELEASE_KMS_KEY`). The key is named by the ARN of the key or of its alias in `ap-southeast-2`; a bare id, a bare alias and any other Region are refused before KMS is asked. The tool reads the key's public half (`GetPublicKey`) and refuses a key that is not an `ECC_NIST_EDWARDS25519` key for `SIGN_VERIFY` with `ED25519_SHA_512`, or whose key is in another account than the alias. It then asks KMS to sign the message, refuses an answer from another key or algorithm or of another length, and checks the signature with the public key it read. Everything a key file's signature goes through then follows unchanged: the key may not be a root, and the release must verify under the key set devices hold (`scripts/player-release/sign.ts`). Key files and KMS keys can sign one release together (a rotation), at most four, never the same key twice.
- `kms-key --kms-key <ARN>` prints the key's public half and key id for the key set's spec, and signs nothing.
- The tool calls the AWS CLI (version 2), not an SDK, so nothing is added to the lockfile; it uses whatever credentials the CLI finds. It prints only the error code of a failed call, never the CLI's message, because the workflow's log is public and the message names the account and the role (`scripts/player-release/kms.ts`).

### 16.4 The key, the role and the job

`infra/aws/release-signing.yml`, one stack in Sydney, creates:

- **The key**, kept by the stack on replacement or deletion (the key set names its public half), with a 30-day wait before any deletion. KMS never rotates an asymmetric key; rotating the release key is a new key in a new key set (3.3).
- **The key's policy.** The account administers it, as every KMS key needs. `kms:Sign` is denied to every principal but the signing role, which no IAM permission overrides; the role may sign only with `ED25519_SHA_512` over `RAW`, and read the public key. To sign otherwise an administrator must first change the key's policy, which CloudTrail records (`PutKeyPolicy`); the account's trail (`account.yml`) also records every `Sign`.
- **The role**, taken through GitHub's OpenID Connect by a job of this repository that names the deployment environment `player-release-signing`, the subject compared whole. It holds no policy of its own, so a session of it can do nothing but sign with this key; a session lasts 15 minutes.

The workflow (`.github/workflows/player-release.yml`) is started by hand on `main` and has three jobs. `ci-guard` refuses the run unless the commit's code has passed CI, with Deploy's own guard (`scripts/deploy-guard.ts`, CMS-66): a board commit on top changes nothing. `build` builds the release with no way to take the role (no `id-token` permission), because it runs the whole build toolchain, and hands the unsigned tree on. `sign` names the environment, which allows `main` only and has the owner as required reviewer whom administrators may not bypass, so it waits for the owner's approval; it then reads the key set devices hold from the file host, takes the role for 15 minutes, signs, and keeps the signed tree as an artifact for 7 days. Only `sign` may ask for a token, and no other workflow may name the environment or the role (`scripts/player-release/workflow.test.ts`); AWS cannot tell which workflow file asked, so that test is what holds it. Nothing writes to the repository and nothing is published: a person publishes the tree with their own AWS session (`infra/aws/README.md`, the release file host, step 4). The environment's controls live in GitHub's settings, outside git, as for the image release (CMS-48).

### 16.5 Tests

| What | Where |
|---|---|
| A release signed through KMS is byte for byte the one a key file of the same key signs, and a device's `verifyRelease` and tree check pass it; the calls the tool makes (Sydney, the key the alias names, `RAW`, `ED25519_SHA_512`); the key references refused before KMS is asked; a key of another spec, use, algorithm or account; an answer from another key, of another length or algorithm, or a signature that does not verify; a message over 4096 bytes not sent; the same key twice; only the error code printed; `sign --kms-key`, `TINNOX_RELEASE_KMS_KEY`, a KMS key the key set does not name or that is a root, `kms-key` (control B19.10) | `scripts/player-release/kms.test.ts`, against a stand-in for the AWS CLI that answers as KMS does |
| A manifest past the bound refused at build, its directory removed | `scripts/player-release/build.test.ts` |
| The workflow: started by hand only; the only one to name the environment or the role, in its `sign` job; only `sign` may ask for a token; `sign` after `build` after the CI guard | `scripts/player-release/workflow.test.ts` |

### 16.6 Not shown, and for the owner

The stack was created on 9 December 2026 from CloudShell (`infra/aws/README.md`, the production release key, with what was seen): AWS validated the template; Sydney created the `ECC_NIST_EDWARDS25519` key (key id `5c8ef53280076e70`); and `kms:Sign` as the account's administrator was refused, so the key's Deny on every principal but the role holds. The first signing run, a rehearsal on 26 December 2026 (board card CMS-79; the same file, with what was seen), showed the rest: the job on GitHub's runner took the role, KMS signed for it, the signature is plain Ed25519, and the device's own check accepts the release under the committed roots and key set 1. The release (sequence 1000000) was not published. Still unverified: a device installing a release this key signed, and AWS refusing the role another algorithm or message type. No linter has read the template.

For the owner, in this order (`infra/aws/README.md`, the production release key): create the environment `player-release-signing` with its protections (done on 9 December 2026); create the stack (done the same day); set the environment's two variables (done) and the repository's two (done on 26 December 2026); print the key's public half with `kms-key` and make a key set that names it for production only (with the roots, offline: done on 19 December 2026, 18.7); create the production file host and publish the key set there (done on 26 December 2026); then the first signing run (done the same day, as a rehearsal). The account's administrators can change the key's policy or the role's trust and then sign, or disable or delete the key, and nothing alerts on it (RES-121, accepted by Michael on 9 December 2026); the test key stays a file (U6). The review round of this change is `docs/reviews/2026-12-09-cms-68-kms/`.

## 17. Image features: a release says what it needs of the image (board card CMS-82)

Written on 11 December 2026 on `main` at `7d2e76b`, as the design the build follows. Michael decided every point the same day (DEC-47). **Built by board card CMS-82 in pull request 168 (branch `claude/cms-82-image-features`), with two independent reviews and their fixes.** The migration is `0023_player_update_skip_alert.sql`. The five integration files of this card ran and passed (`player-update-alert`, `migration-0023`, `migrate-forward`, `catalogue` and `cross-org`: 81 tests). Nothing ran on a Raspberry Pi, and the image half (`infra/player-image/test-guards.sh`, which needs Docker) was read, not run (17.11).

### 17.1 Why, and what it is not

- **The fault.** A release can depend on something only the image has: the fetcher's protocol (section 15), a Chromium flag (board card CMS-81), a display-mode hook (CMS-89). The image never updates (section 2), so devices in the field differ in what they have. Until now a release could not say what it needs. A device whose image lacks it downloads the release, restarts into a trial in the window and takes it back: a broken screen for up to two minutes, or one deferral a night (7.2), for a release that can never run there.
- **The cure.** A release lists the image features it needs. A device whose image lacks one **skips** the release and says why. A skip fetches nothing but `release.json` (and first the key set, when the pointer's `keysetVersion` moved: step 1 runs before the decide step), stages nothing, writes no `request.json` and no `attempt.json`, and runs no trial. So no night is spent, and the 20 hours between attempts (5.3) are not started.
- **A saving, not a guard.** The launcher is frozen and drops the field for the life of every image. Only the supervisor of the release that already runs can skip. A device on a release built before this section still stages and trials everything (the order rule of 17.9), and the trial stays the judge. A supervisor that was taken over can ignore the skip; that adds nothing to RES-106, since it could already ask for a trial of any signed release.
- **The reverse case is not covered.** A release older than the fetcher, started on an image with one, cannot reach the network (15.6). A list of needs cannot say that; the server offers such an image only later releases.

### 17.2 The field in line 2

`"imageFeatures": ["fetcher-1"]`

| Rule | Detail |
|---|---|
| Where | A top-level field of the manifest (signed line 2). Never a key of `requires`, never named in `critical` (3.1) |
| Meaning | Every entry is a need. Absent, or an empty list: the release needs nothing |
| Well formed | A JSON array of at most 16 strings, each a feature name (17.3), none twice. The order does not matter to a device |
| Malformed | Present and anything else: not an array (`null` too), more than 16 entries, an entry that is not a string or not a feature name, a name twice. The release is skipped with the reason `image_features_invalid` |
| As the tool writes it | Only when the list is not empty; after `requires` and before `totalBytes`; the names sorted by byte value, none twice (17.8) |
| Who reads it | The supervisor that runs, with its own reader, from bytes whose line 2 hashes to the verified manifest hash (3.2). The frozen reader (`release.ts`), the launcher and the tree check drop it, so `frozen.test.ts` keeps every hash it has |

### 17.3 Names

- **Form.** Lower-case letters, digits and hyphens, ending in a hyphen and a version number: exactly `^[a-z][a-z0-9]*(-[a-z0-9]+)*-[1-9][0-9]*$`, at most 32 characters. The pattern is written the same in the supervisor, the release tool and the image guard (it is also a POSIX extended expression).
- **Versioned.** The number is the feature's own version, as `fetcher-1` is `FETCHER_PROTOCOL` 1 (15.4). A later version is a new name, and an image that has both lists both.
- **The device has no vocabulary.** The supervisor compares strings: the names a release needs against the names its image lists. A name it has never heard of is a name the image lacks, so a feature invented later is skipped correctly by a supervisor built today.
- **The known names** are one list in the release tool (17.8), which the image guard uses too. A typo could otherwise make every device skip a release; the cure for one that got through is the next sequence.

| Name | Means | State on 11 December 2026 |
|---|---|---|
| `fetcher-1` | The image has the fetcher, protocol 1, and its unit hands the supervisor the socket (section 15) | In every image built from board card CMS-63 on |
| `display-mode-1` | The kiosk applies the setup key `TINNOX_DISPLAY_MODE` at each start (CMS-89, DEC-46) | Reserved; no image has it |
| `chromium-unthrottled-1` | Chromium is started with the flags of CMS-81 | Reserved; no image has it |

An image lists only what it truly has: today `fetcher-1`. A reserved name is listed from the image batch that brings its feature, and no release needs it before then: `build` refuses a reserved name unless `--allow-reserved-feature` is given (17.8).

### 17.4 What the image has

**The file.** `/opt/tinnox/image-features`, on the read-only root, root's, mode 0644, written by the image build.

| Rule | Detail |
|---|---|
| Content | One feature name (17.3) a line, each line ended by one line feed, the last one too. No other byte: no space, no carriage return, no empty line, no comment |
| Order | Sorted by byte value (`LC_ALL=C sort`), no name twice |
| Size | At most 16 names, so at most 528 bytes. An empty file (0 bytes) is valid: the image has no feature |
| Where the supervisor finds it | Beside the trust directory it is already told about: the directory of `TINNOX_UPDATE_TRUST_DIR` (`/opt/tinnox/trust`), then the name `image-features`. The frozen launcher passes on a fixed list of settings, so a new setting could not reach the supervisor |
| How it is read | Once a run, before the downloader starts, with the bounded read of `release.ts` (`readBoundedFile`, 528 bytes): no link followed, a regular file only. Then the path is checked with `lstat`: the file must be root's or the owner of the trust directory beside it, and not writable by group or other. On every image the trust directory is root's, so there the file must be root's and the supervisor's own user is refused. The check is on the path after the read, not on the opened file, because the frozen `readBoundedFile` returns no stat |
| A wire format | The pattern, the 32 characters, the 16 names and the 528 bytes are read by every supervisor already in the field. Widening or narrowing one makes the older supervisors read the new files or names as `invalid` or `malformed` and skip. Change one only with a release in the old form to fall back on. The shell copies in `postbuild20-check-supervisor` and `inspect-image.sh` are held equal by a test (17.11) |

**Inference, for an image without the file.** Every image built before this section has none. The device then has exactly `fetcher-1` when `TINNOX_SUPERVISOR_FETCHER_SOCKET` is set, and nothing otherwise. The inferred list is frozen at that one name for ever: every later feature is in the file or the device does not have it. A pilot image (no fetcher, no socket) has no feature, and neither has a run on a laptop with no socket and no file.

**A file that is there and cannot be used** (not a regular file, not root's or the trust directory owner's or writable by group or other, too large, a read that failed, or content that breaks the rules above) is treated as no file: the same inference, and one line in `update.log` for the run (17.6). The device claims only what it can show. Nothing here strands a device: a skip never removes the running release and never blocks a repair.

### 17.5 The skip

- **Where.** In the decide step, `decideDownload` of `download.ts` (5.1 step 3), on the ordinary install path only: after the bad-list check, the repair-target branch and the floor check, and before the state-level check. It is skipped (three exemptions, below) in repair mode and for a release confirmed before. A release that is both unreadable for the state and needs a missing feature is skipped for the feature, which is the lasting reason and the one that is reported.
- **The order inside it.** A malformed field first (`image_features_invalid`). Otherwise the first name of the release's list, in the list's order, that the image lacks (`image_feature`, with that name).
- **Three exemptions.** The feature check is not made for (1) a repair target, the release the device already chose to run; (2) anything while the supervisor is in repair mode (section 2, 13.1); (3) a release confirmed before on this device (in `marks.confirmed`, or demoted by the selection). They ran on this image, and repair is the device's way back. The repair target goes on as a repair, and so does a release confirmed before while the supervisor is in repair mode (`repair: true`, as before this section). Outside repair mode a release confirmed before goes on to the state check and installs as a trial (`repair: false`), so a normal rollback to a release that already ran here is not skipped. A repair-mode candidate that the decide step's own second read of the selection and the marks does not find confirmed goes on to the state check too, with no feature check: a read that comes back empty must not turn a repair into a skip. Where the needs would be judged, a staged `release.json` whose needs cannot be re-read fails the attempt (`stage`, `unreadable`); where they would not be, it does not.
- **Both paths, before anything is spent.** The decide step runs when the target is already under its final name, and after a fresh `release.json` was fetched and verified. On both a skip returns before any payload file is asked for, before the download directory is made, and with nothing handed to the schedule, so nothing waits, no `request.json` and no `attempt.json` is written, and no trial runs. `schedule.ts` does not change.
- **Where the field's bytes come from.** Fresh path: the bytes of `release.json` in memory, the ones `verifyRelease` just passed. Staged path: `release.json` of the final directory is read again (a bounded read, no link followed), because the tree check returns only the frozen manifest object. On both, the reader requires the SHA-256 of line 2 to equal the pointer's manifest hash before it parses (3.2). A read that fails, or bytes with another hash, is not a skip and never touches an exempt release: the decision is made as if the release needed nothing, and only when the needs would be judged, an ordinary install, does the attempt fail, at step `stage` with the reason `unreadable`, to be tried again with the ordinary backoff (5.2).
- **A staged release that is skipped stays on the disk.** It is removed by the ordinary clean-up once it is no longer the target (13.1, "Bounds on the downloads").
- **Once per pointer.** A refused job ends for the run, and the hourly check does not start a job for the same pointer again. So the device asks for `release.json` once a run for a release it skips (not at all when it is staged), and logs one line. This is the behaviour of every refusal; nothing new is stored on `/data`.

### 17.6 The log and the status

| Where | What |
|---|---|
| `update.log`, a skip for a missing feature | `update_refused` with `sequence`, `reason: "image_feature"`, `feature` (the first missing name) and `source` (`file` or `inferred`: where the image's list came from) |
| `update.log`, a malformed field | `update_refused` with `sequence` and `reason: "image_features_invalid"`. No name: there is none to trust |
| The image's list, once a run, at the start under the launcher | One event, `update_image_features`, with `source` (`file` or `inferred`), `count` (the number of names) and `fault` (`null`, or `not_regular`, `owner_or_mode`, `too_large`, `io`, `malformed`). It goes to the journal at every start, beside `update_network`. It goes into `update.log` too only when `fault` is not `null`: an ordinary start adds no synced line |
| `GET /local/update/status` | `download.phase` is `refused` and `download.last` is `{ "result": "refused", "sequence": <n>, "reason": "image_feature" }` (or `image_features_invalid`). The route's schema already takes any reason code (`STATUS_CODE`), so it does not change. The feature's name is not in the status: a name has hyphens, a status code has none, and a new field would break the strict read of a page from another release |

A feature name is logged as it is: it passed the pattern of 17.3, so it is a short code and never a path, an address or a token. The reason codes join `RefusedReason`; a status code is `^[a-z0-9_]{1,64}$`, which both fit.

### 17.7 The report and the staff e-mail

Michael asked whether a skip means the remote update failed and whether TINNOX staff should get an e-mail. It does mean the display did not take the release, and they do: a skip is raised through the staff update alert of 14.4, to `PLAYER_UPDATE_ALERT_EMAILS`.

- **The letter is `n`** ("needs"): `player-device/0.5.0 r13 n14` says release 14 was skipped while release 13 runs. One letter for both reasons of 17.5; the log on the device tells them apart.
- **How the page learns of it.** From `GET /local/update/status`, which the page already reads at its start and every 60 s for the version string (`startStatusReads`); the route is the supervisor's own, behind its guard, and needs nothing new. A skip **stands** while `download.phase` is `refused`, `download.last.result` is `refused`, `download.last.reason` is one of the two skip reasons, and `download.last.sequence` is a number equal to `download.sequence`. The phase is part of the rule because `download.last` outlives its pointer: after staff move the channel away, the phase leaves `refused` at the device's next check and the page drops the letter within a minute.
- **One slot: the skip takes it.** While a skip stands the string ends in `n<sequence>` of the skip, whatever the launcher's last result is. Otherwise it carries the launcher's result as before (7.4). The launcher keeps its result until the next one, and a skipped release never makes a next one, so the other order would hide a skip behind an old `f13` for good. The launcher's result was already sent in every heartbeat before the skip was decided: on a device, at least the two minutes before the first check of a run. The 40-character rule is unchanged: a part that does not fit is left out (RES-117).
- **The server.** `apps/api/src/update-result.ts` reads the letter `n`, and `n` is an alert code beside `f`, `d` and `x`. The claim, the hour's bound, the deduplication and the recipients are those of 14.4, unchanged. Where the alert runs, it is raised a few minutes after the device decides the skip: the page's next read of the status, its next heartbeat, the alert's next run (derived from those intervals, not measured; RES-114 holds as before).
- **The audit row** is `player_update.alert` as before, its closed detail's `code` now `'f' | 'd' | 'x' | 'n'`. No new field and no new action: the heartbeat carries no feature name, and none is stored. The portal's sentence for the action does not change.
- **The e-mail.** The subject is unchanged: `Player update did not take: display <display id>`. The result line for `n` reads `Result: release 14 was skipped: the display's image lacks a feature the release needs, or the release's list of needs could not be read.` and one line follows it, for `n` only: `No trial was run and the display keeps the release it runs. The device's update.log gives the reason, and names the feature when one is missing.` (`image_features_invalid` has no name to give.) The rest of the body is as for the other letters.

**The migration** (`db/migrations/0023_player_update_skip_alert.sql`) widens one check. It changes no data, no grant and nothing of `audit_event`.

```sql
-- Locks: ACCESS EXCLUSIVE on display_update while the new check reads its rows: one row per
-- assigned display.
ALTER TABLE public.display_update
  DROP CONSTRAINT display_update_alerted_shape,
  ADD CONSTRAINT display_update_alerted_shape CHECK (
    (alerted_result IS NULL OR alerted_result ~ '^[fdxen][1-9][0-9]{0,14}$') IS TRUE
  );
```

- Every row the old check passed passes the new one. That is the reason its entry in `db/upgrade-tests.json` gives.
- It is applied before the API that claims `n` starts, as the release step already orders it (`infra/deploy/release.sh`). An API that claimed `n14` against the old check would fail the organisation's whole update-claim transaction at every run.
- The other order is safe: an API that does not know `n` reads such a string as no result.

**Limits of the one slot, and of the skip.** The claim remembers one result (14.4), and the string carries one. A later heartbeat version, which carries `run`, ends the slot limits by giving each result its own field. Until then they are the residual of `docs/security/controls.json`, registered as RES-127, owner Michael.

- **The skip is the supervisor's word only.** A supervisor that was taken over can ignore it (as RES-106), and frozen launchers ignore the field.
- **Older images infer.** An image without the file has exactly `fetcher-1` when the fetcher's socket is set, and nothing otherwise.
- **A display that holds an old launcher result with a letter and a standing skip** sends the old result again for the minutes before the first check of every run of the supervisor. Both are then raised again, an hour apart, after each restart, for as long as the skip stands.
- **What each raise costs.** Each raise writes a `player_update.alert` audit row into the customer's organisation, which the portal shows as "Player update failure recorded for screen", for a screen that kept playing, and sends the staff e-mail. A site that power-cycles every day gets two rows and two mails per affected display per day.
- When staff withdraw a skipped release and the device installs nothing else, the old launcher result returns to the string and is raised once more.
- **A skip that returns after it was lifted, for the same sequence, is not raised again:** the claim still holds `n<sequence>`, and nothing clears it when the string stops carrying it.
- A launcher result first sent less than one run of the alert before a skip replaces it is passed over, as in RES-116.
- The report stays the device's own word (RES-118).
- **A condition on the acceptance:** Michael confirms this cost before the first release built with `--image-feature`. While no release declares a need, no skip and no mail happens.

### 17.8 The release tool and the image build

**The release tool** (`scripts/player-release/`).

| Part | Rule |
|---|---|
| The known names | One list, `KNOWN_IMAGE_FEATURES` of `scripts/player-release/features.ts`: the three names of 17.3, each with what it means, the two reserved ones flagged |
| `build --image-feature <name>` | May be given more than once; the default is none. Refused: a name that is not a feature name, one that is not known, one given twice, more than 16, and a reserved name (`display-mode-1`, `chromium-unthrottled-1`, flagged `reserved: true` in the list) unless `--allow-reserved-feature` is given: no image has one, so every device would skip the release and mail staff. `sign`, `publish` and `image-check` do not refuse a reserved name. The field is written as 17.2 says, and not at all for no name. The manifest is then proved as today against the frozen reader, the tree check and the KMS bound of 4071 bytes (16.2), and read back with the supervisor's reader of 17.5, which must return the same names |
| `sign` | Before any key is asked: refuses a tree whose line 2 has an `imageFeatures` that is malformed (17.2), empty, not sorted, or holds a name that is not known. A field under `requires` or a name in `critical` is already refused by the frozen reader, and a key twice in the JSON by the existing rule (3.2) |
| The signing workflow | No input for needs now: no release declares one yet. The first that does adds it |

**The image build** (`infra/player-image/`, with the next image batch: no later than the flags of CMS-81 or the hook of CMS-89).

| Part | Rule |
|---|---|
| The file | Installed as `/opt/tinnox/image-features` in the form of 17.4. The guard's closed list of `/opt/tinnox` grows by that one name |
| `image-check` (the release tool's, run before the build, on the built image and by the guard) | Finds the file as the device does, beside the trust directory it is given, so the app directory `build.sh` prepares holds it beside `trust/` and takes no new argument. Refuses a missing or malformed file, a name that is not known, and a factory release whose `imageFeatures` is malformed or holds a name the file lacks. The device starts its factory release whatever it says (section 2), so the build is the only stop. It prints one line, `image features: <names, or none>` |
| The guard | The file lists `fetcher-1` exactly when the fetcher is in the image and the supervisor's unit sets `TINNOX_SUPERVISOR_FETCHER_SOCKET`. A planted fault for each rule joins `test-guards.sh` |

### 17.9 The order rule, and what the staff tool does not do

No release declares a need yet. The first one that does follows this order (the release order of 14.2 points here), because only a supervisor that holds the skip can skip:

1. A release built from board card CMS-82 on, which holds the skip and declares no need, goes to the channel first.
2. It is confirmed on every display of the channel: each display's newest heartbeat names it, or a later release, as `r<sequence>` in `player.version` (the database administrator's read of `heartbeat_log`, as for a rollback in 14.4). A display that is off, or still on an older release, is moved to a channel of its own first.
3. Only then is a release built with `--image-feature <name>` (17.8) moved to that channel.

- **A device on an older release** stages and trials such a release as before. No trial code changes for it: the verdicts are frozen, and the trial is the judge it always was.
- **The staff tool checks none of this.** It stores no feature list, for a release or for a display, and refuses no assignment: heartbeat version 1 has no field for a display's features, so a check waits for a later heartbeat version, which carries `run` (DEC-47). Staff aim such a release with channels, one per image generation where needed (a channel belongs to a display, 14.1).
- **A display whose image lacks the feature** keeps its release and raises the `n` alert (17.7). That is the signal to move it to another channel.

### 17.10 Interfaces

**The supervisor's module, `apps/player-supervisor/src/update/image-features.ts`.** Not frozen: not in `FROZEN_UPDATE_MODULES`, and no frozen file imports it. It imports only `node:` modules and `./release.ts`. The package exports it as `@tinnox/player-supervisor/update/image-features`, for the release tool and `image-check`.

| Name | What it is |
|---|---|
| `IMAGE_FEATURES_FILE` | `'image-features'` |
| `IMAGE_FEATURE_NAME`, `IMAGE_FEATURE_NAME_MAX`, `MAX_IMAGE_FEATURES`, `IMAGE_FEATURES_FILE_MAX_BYTES` | The pattern of 17.3, 32, 16, 528: a wire format (17.4) |
| `INFERRED_FETCHER_FEATURE` | `'fetcher-1'` |
| `isImageFeatureName(value)` | True for a string of at most 32 characters that matches the pattern |
| `imageFeaturesPath(trustDir)` | The directory of `trustDir`, then `IMAGE_FEATURES_FILE` |
| `parseImageFeaturesFile(bytes)` | The names of a file in the form of 17.4, or a refusal. No I/O |
| `loadImageFeatures({ trustDir, fetcherSocket })` | `fetcherSocket` is a boolean: whether the setting is set. An optional `stat` is the test's injection point for the owner and mode check. Resolves to `ImageFeatures`: `{ names, source: 'file' \| 'inferred', fault }`, `fault` being `null` for a file that was read and for no file, else `'not_regular'`, `'owner_or_mode'`, `'too_large'`, `'io'` or `'malformed'`. Never rejects |
| `readReleaseNeeds(releaseFile, manifestHash)` | `releaseFile` is the whole of `release.json`. Returns `{ kind: 'needs', names }` (an empty list for no field), `{ kind: 'invalid' }` for a malformed field, or `{ kind: 'unverified' }` when the bytes do not frame or line 2 does not hash to `manifestHash`. No I/O |
| `missingImageFeature(needs, image)` | The first name of `needs`, in its order, that `image` does not hold; `null` for none |

**The downloader, `download.ts`.**

| Name | Change |
|---|---|
| `DownloadDeps.imageFeatures` | The `ImageFeatures` of this run. `main.ts` loads it once, beside the file base, from the launcher's trust directory and the supervisor's own `fetcherSocket` setting, and hands it to `startUpdates` (`UpdatesParts.imageFeatures`) and to repair mode's downloader. A test that gives none has no feature |
| `DecideFacts.needs`, `DecideFacts.imageFeatures` | The `needs` or `invalid` result of `readReleaseNeeds`, and the image's names. `decideDownload` stays a pure function, and looks at neither for the three exemptions of 17.5. A test that gives neither has no need and no feature |
| `DownloadDecision`, `RefusedReason` | Two more refusals: `{ kind: 'refused', reason: 'image_feature', feature }` and `{ kind: 'refused', reason: 'image_features_invalid' }` |
| `AttemptOutcome`, kind `refused` | Carries `feature` (the name, or `null` for every other reason) and `source` (`file` or `inferred`, for the log) |
| `logLineOf` | The fields of 17.6 |
| `attemptUpdate` | Reads the needs on both paths before it decides (17.5). For `unverified`, or a staged `release.json` that cannot be read, it decides with no needs; an exempt release goes on, and an install whose needs would be judged is `failed` at step `stage`, reason `unreadable` |

**The page and the status contract.**

| Name | Change |
|---|---|
| `IMAGE_FEATURE_SKIP_REASONS` of `packages/player-state/src/update-route.ts` | `['image_feature', 'image_features_invalid']`, for the page; a supervisor test holds `download.ts`'s two reasons equal to it. `UpdateStatusResponseSchema` does not change |
| `SKIP_LETTER` of `apps/player-web/src/platform/device-platform.ts` | `'n'` |
| `reportedResult(status)` there | The letter and sequence the string carries: the standing skip of 17.7 as `{ letter: 'n', sequence }`, else the launcher's `last` through `RESULT_LETTERS`, else `null` |
| `deviceVersion(sequence, result)` there | Takes that pair in place of the launcher's `last`; the length rule is unchanged |

**The server.**

| Name | Change |
|---|---|
| `UpdateResultCode`, `AlertCode`, `isAlertCode`, the pattern of `apps/api/src/update-result.ts` | Each gains `n` |
| `UPDATE_RESULT_TEXT` and `updateAlertEmail` of `apps/api/src/alerts.ts` | The wording of 17.7 |
| `AuditEventShapes['player_update.alert']` of `packages/contracts/src/audit.ts` | `code: 'f' \| 'd' \| 'x' \| 'n'` |
| The migration, `db/upgrade-tests.json`, and the pins of the check's text in the database tests | 17.7 |

### 17.11 What the build owes, and what is not shown

| What must be shown | Where |
|---|---|
| The file's form, each way it can be malformed, the inference with and without the socket, a faulty file read as none, the owner and mode cases (`owner_or_mode`); the field's form, each malformed case, absent and empty, bytes with another hash; the pattern and limits equal in the two shell copies | `apps/player-supervisor/src/update/image-features.test.ts` |
| A manifest with the field passes the frozen reader and gives the same manifest object as without it; no frozen hash changed; the launcher decides the same with and without the field, also as a real process | `release.test.ts`, `frozen.test.ts` as it is, `launcher/image-features.test.ts`, `launcher/image-features.process.test.ts` |
| A skip on the fresh path and on the staged path: only `release.json` asked for, nothing staged, nothing waiting, the log line and the status; a repair target and a confirmed release in repair mode not skipped; the feature before the state level; the same through a real relay; the three exemptions (a repair target, repair mode, a release confirmed before) against their unconfirmed twins, which are skipped | `download.test.ts`, which `download.fetcher.test.ts` runs again, and `download.image-features.test.ts` |
| After a skip no `request.json` and no `attempt.json` exist, and the schedule holds with `nothing_waiting` | `updater.staged.test.ts`, `updater.image-features.test.ts` |
| `n14` in the string; the skip before a launcher result; the letter dropped when the phase leaves `refused`; the 40 characters | `apps/player-web/src/platform/device-platform.test.ts` |
| `n` parsed, claimed, audited and mailed with its wording; the widened check | `apps/api/src/update-result.test.ts`, `apps/api/src/alerts.test.ts`, `tests/integration/player-update-alert.test.ts`, `packages/db/test/migration-0023.integration.test.ts` |
| The tool's refusals (a reserved name without the flag too), the field's place and order, the bound with the field, `sign`'s refusals, `image-check`'s refusals | `build.test.ts`, `cli.test.ts`, `features.test.ts`, `sign.test.ts`, `image-check.test.ts`, `image-features.guard.test.ts` of `scripts/player-release/` |
| The image: the file, its place in the closed list, `fetcher-1` exactly with the fetcher | The build guard and `test-guards.sh` |

**Not shown, and left open.**

- Nothing ran on a Raspberry Pi. The first skip on a device waits for the bench run of this card, with a release that declares a reserved name (built with `--allow-reserved-feature`).
- What happened to the release called "release 4" in the card's text was not looked into: this design rests on the code, not on that run.
- No release declares a need, so the order rule of 17.9 has not been used.
- The staff tool does not know what a release needs or what a display has (17.9); the skip is the only net.
- The limits of the one slot and of the skip (17.7) are registered as RES-127, owner Michael, with the condition that he confirms their cost before the first release built with `--image-feature`.
- A device on a release older than this section trials a release it should skip. A release under trial that logs its own unmet need was considered and left out; it is taken up only if the bench run shows the log unclear without it.

## 18. The root keys on YubiKeys (board card CMS-64)

Written on 18 December 2026 on `main` at `d32de416`. U2 took three roots, any two needed. DEC-39 named the tokens, three YubiKey 5 keys, and left the pilot on one development root file until they came. This section covers the three keys that were made and the part of the release tool that signs with them. The roots do not yet replace the development root in `infra/player-image/trust/roots.json`.

### 18.1 The keys

| Item | Value |
|---|---|
| Tokens | Three YubiKey 5C NFC, firmware 5.8.0, called A, B and C. Each one's serial number is printed on it |
| Key | Ed25519 in PIV slot 9c (SIGNATURE). Made on the YubiKey (`piv keys generate`), never exported, with no backup copy: any two keys sign, so the third is the backup (Michael, 18 December 2026) |
| Use | PIN policy ALWAYS and touch policy ALWAYS: every signature needs the PIN and a touch, and the YubiKey refuses a signature that has neither |
| Proof of origin | An attestation certificate for slot 9c, signed by the YubiKey's own slot F9 certificate, which says that the YubiKey made the key and with which policies. On 18 December each was checked by hand: it is signed by its F9, it carries its own serial number and firmware 5.8.0, and its key is the exported public half. It was not checked up to Yubico's root (18.6) |
| Holder | Michael holds all three, each in a separate place, with their PINs kept apart from them. The factory PIN, PUK and management key were changed. The management key is a new random one, kept on the YubiKey behind the PIN (`--protect`) |
| Kept | The public halves, attestations and F9 certificates are in `~/tinnox-keys/roots/` on Michael's Mac. Public halves only; no private half exists outside a YubiKey |

How a root is made, and how a key set is signed with two, is in `infra/player-image/trust/README.md`, "The roots of the hardware keys".

### 18.2 Why plain Ed25519 works

The frozen launcher accepts one signature: plain Ed25519 (RFC 8032) over the whole message (3.3). A YubiKey of firmware 5.7 or later signs exactly that in PIV, with the whole message sent to the key, and no prehash or digest is involved. The prefix and line 2 go to the YubiKey as they are, and the signature is the one a key file of the same key would make. The tool checks each signature with the public key the YubiKey reported before it uses it (`signFile`, `scripts/player-release/common.ts`). Then it checks the signed set whole with the device's own reader before it writes it.

### 18.3 The release tool

- `keyset … --root-yubikey <serial>` (repeatable, with or without `--root-key-file`) signs a key set with the root on that YubiKey. `yubikey-key --yubikey <serial>` prints the root's public half and key id for `roots --root`, and signs nothing.
- Before any PIN, the tool reads the key in slot 9c of each YubiKey and refuses:
  - a key that is not Ed25519;
  - a key that was imported (a copy of it may exist);
  - a key that a signature can use without the PIN or without a touch;
  - the same YubiKey or key twice.

  It also refuses an `--out` that exists, even as a link that leads nowhere, or whose directory is missing or not writable. Then `prepareKeySet` (`scripts/player-release/trust.ts`) judges everything a device would judge without a signature: membership of the roots, how many distinct roots are given (a root that the held set or this set revokes does not count), the held set, and the version. The rest of the device's rules need a signature to reach. So the same line 2 is signed by throwaway keys under throwaway roots of the same threshold, and read by `verifyKeySet` or `acceptKeySet` first: what refuses the stand-in set refuses the real one. A PIN typed for a set the device then refuses would be a PIN typed for nothing. Last, a set that revokes or leaves out a key the held set has as active or retired is refused without `--first-published`, the `release.json` of each release the screens report, each passing the device's check for a start under a key active or retired in both sets (`judgeRevocation`, board card CMS-295). It judges the files given, not the copies on devices (3.3). `--strand-devices` signs such a set without them, and is refused for any other.
- The tool prints the path of the Python that is given the PIN, then asks each YubiKey in turn. After signing, the device's readers judge the whole set again (`judgeKeySet`), and only then is it written, with an exclusive create.

### 18.4 The helper and the PIN

Node never sees the PIN. `scripts/player-release/yubikey-sign.py` is run with YubiKey Manager's own Python, in isolated mode (`-I`: no working directory, `PYTHONPATH` or user site on the path), with an environment of `LANG` alone, a five-minute deadline, and its output capped. That Python is taken from the first line of the `ykman` script on the `PATH` (a relative entry, a directory and anything under `node_modules` skipped), or from `TINNOX_YKMAN_PYTHON`, which must be absolute. It talks to the YubiKey through yubikit, Yubico's library inside YubiKey Manager, so nothing is added to the lockfile.

The helper receives the serial number, the root's public key as the tool expects it, and the message on standard input. It refuses before any PIN in these cases:

- the YubiKey is not on USB (NFC is refused);
- slot 9c does not hold that key;
- the key is not Ed25519, was imported, or does not need the PIN and a touch at every use;
- the PIN is blocked;
- the message is over the bound (18.5).

Otherwise it opens `/dev/tty`, turns echo off (which also throws away anything typed before it: `TCSAFLUSH`), and only then shows the prompt and reads the PIN. Echo is restored on return, on Ctrl-C, and on SIGTERM and SIGHUP, which Python's own handling would end without it, whenever the signal comes: the PIN is not read in a blocking read, which a signal just before it would leave waiting for a key, but after a wait on the terminal and on a pipe each signal writes to (`signal.set_wakeup_fd`); SIGQUIT and SIGKILL leave it off, as they leave any program that turned it off. A PIN that is not 6 to 8 characters is not sent, so it costs no try. Any other PIN is tried once: a wrong one stops the run and says how many tries are left. It then asks for a touch, and the YubiKey signs. No touch within the YubiKey's time limit is reported as such, and the tool's own limit of five minutes as no answer in time. The helper prints the signature as JSON, and a refusal as one line on standard error, which the tool shows cleaned and capped at 300 characters.

### 18.5 The bound

yubikit sends a YubiKey 5 at most 3062 bytes in one command. A signature over a message of n bytes takes 7 bytes of header and length and 10 bytes of tags, so **a YubiKey signs at most 3045 bytes**. That limit is yubikit's, not the YubiKey's. A key set's signed message is its prefix (24 bytes) and line 2, so **line 2 may be at most 3021 bytes**: 13 key records that name the production origin, 12 that name the test origin's longer one (a record is about 223 bytes with sequences of eight digits), fewer with revoked roots or a second environment in a record. The device format allows 16 records and 64 KiB, and stays as it is. The tool and the helper both refuse a longer message before any PIN. On 18 December 2026, YubiKey A signed a 3045-byte message, and the device reader accepted the set. A message one byte longer was refused before any PIN. Earlier, a set of 16 records, about 3400 bytes, was stopped in yubikit after the PIN and touch, before it reached the key; that run is why the bound is now checked first.

A set that needs more than 12 records is not expected: one release key per environment, and one more during a rotation. If it ever is, the remedy is fewer records (a retired key can leave once nothing it signed is in use). The limit is yubikit's: whether a YubiKey takes a longer message in chained commands was not tried. Ed25519ph would not help, since the frozen launcher refuses it.

### 18.6 Tests

| What | Where |
|---|---|
| A key set two YubiKeys sign is byte for byte the one their key files would sign, and a device takes it. Each key is read with no PIN, then one signature asked over the prefix and line 2, naming the key expected. Refused before any signature: a key that is not Ed25519, imported, without the PIN or touch at every use, or without a 32-byte key; a serial number that is not digits; the same YubiKey or key twice; a set the device would refuse (not a root, too few roots, a version that does not follow, a revoked root, a record it would not read, a revocation taken back); a message over 3045 bytes. Refused before anything is written: a signature that does not verify or is not 64 bytes (control B19.11) | `scripts/player-release/yubikey.test.ts`, "[B19.11] a root key on a YubiKey", against stand-in YubiKeys that sign with key files |
| `keyset --root-yubikey` signs and writes, and writes nothing on a bad signature. The Python is named before any PIN. No YubiKey is asked when `--out` exists, is a link, or is in a directory that is missing or not writable. `yubikey-key` prints the key and refuses an imported one | the same file, "[B19.11] keyset --root-yubikey and yubikey-key" |
| The helper is run in isolated mode with the message on standard input and none of the tool's environment. Its refusal is shown as one clean line. ykman's Python is found, and the wrong ones refused. The helper refuses a malformed call itself | the same file, "[B19.11] the YubiKey helper and how it is run", with a stand-in interpreter and the real helper under `python3` |
| The helper's own code, with yubikit and the terminal replaced (`yubikey-sign.test-support.py`): the key is checked before the PIN; no PIN is asked for another key, another type, an imported key, a key without the PIN or touch policy, or a blocked PIN; a PIN of the wrong length is not sent; a wrong PIN is tried once; a missing touch is reported; NFC is refused; `public` asks no PIN. Its terminal code on a pseudo-terminal (`yubikey-terminal.test-support.py`, on macOS and Linux): echo is off before the prompt shows, the PIN is read from the terminal and not from standard input, the PIN is not echoed, and echo is back after SIGTERM or SIGHUP | the same file, "[B19.11] the helper asks for a PIN only for the expected key, and tries it once" |

Each describe block has mutations in `docs/security/mutations.json` (`yubikey-*`).

### 18.7 Not shown, and for the owner

Shown on real YubiKeys on 18 December 2026, with throwaway key sets whose release keys' private halves were never kept:

- YubiKey A signed through the tool, and the device reader took the set;
- the bound held at 3045 and 3046 bytes;
- a set of 16 records failed in yubikit after the PIN and touch;
- B and C each signed through the tool, under throwaway roots that needed any one of the three, and the device reader took each set;
- on B and on C, a wrong PIN was tried once and the tool stopped with "2 tries left", and a correct PIN with no touch ended in "no touch in time" (status 6982); in both cases nothing was written;
- B and C signed the same line 2. Their two signatures, put into one envelope by hand, were accepted under throwaway roots that needed two of the three, and each one alone was refused (`threshold`).

Shown on 19 December 2026, with A and B in ports on either side of the Mac (both in one place, the Mac had seen only one of them): one `keyset` run signed a set with both, under throwaway roots that needed two of the three. Both signatures are valid Ed25519 over the prefix and line 2, the device reader took the set, and each signature alone was refused (`threshold`). In that run a touch on the key not being asked typed two Yubico OTP codes into the terminal; the second PIN prompt threw them away, so neither was read as a PIN.

Not run on hardware:

- a YubiKey on an NFC reader, which only the helper tests cover.

The helper needs a POSIX terminal, so it runs on macOS or Linux, not on Windows or in CI.

What the keys and the tool leave is RES-139, accepted by Michael on 18 December 2026 ("Accept", to be reviewed by 18 March 2027):

- one person holds all three keys and their PINs. There is no backup of any key: two YubiKeys lost, or locked with both PIN and PUK blocked, leave no quorum, and only a new image gives new roots;
- the Mac and the toolchain that sign are trusted, because a YubiKey has no screen and signs whatever message it is given after the PIN and touch. Code running as the owner at signing time (Node, npm dependencies, YubiKey Manager's Python and yubikit, chosen by the PATH or `TINNOX_YKMAN_PYTHON`) could learn a PIN, have a touch sign its own key set while reporting a failure, or overwrite slot 9c, which loses a root but forges nothing;
- the attestations were checked against each YubiKey's own F9 certificate, not up to Yubico's root, and the tool does not check them: a counterfeit or altered YubiKey could report falsely. The attestations and F9 certificates are kept in one place, on the signing Mac;
- YubiKey Manager and yubikit come from Homebrew, unpinned, outside the lockfile; the 3045-byte bound is yubikit 5.9.2's and may move with another version. Firmware 5.8.0 cannot be updated, so a flaw in it means new roots through a new image;
- a hardware-signed key set holds 12 or 13 records;
- the helper's terminal code is tested on a pseudo-terminal, but SIGQUIT and SIGKILL leave echo off;

NFC was turned off on the three keys on 18 December 2026, at Michael's choice (`ykman --device <serial> config nfc --disable-all`; `ykman info` shows every application disabled over NFC), so they answer over USB only; the tool also refuses NFC. Yubico OTP was turned off over USB on the three on 19 December 2026, also at Michael's choice (`ykman --device <serial> config usb --disable OTP`; `ykman list` shows `[FIDO+CCID]`), so a touch on a key that is not being asked types nothing.

Then, in this order:

1. Done on 19 December 2026 (above): a USB setup on which the Mac sees two YubiKeys at once, and one `keyset` run with two of them.
2. Done on 19 December 2026: `infra/player-image/trust/roots.json` holds the three roots, threshold 2, and no development root; `keyset.json` is a first key set signed by A and B. It names the test release key for `https://app.test.tinnox-one.com.au` only (sequences 1 to 999999) and the KMS release key for `https://app.tinnox-one.com.au` only (1000000 to 1999999; 16.6). `kms-key` printed key id `5c8ef53280076e70`, the one seen on 9 December. Both signatures are valid Ed25519, the device reader took the set, each signature alone was refused, and the device's readers admit exactly one key for each of the two origins and none for any other.
3. Done on 19 December 2026: version 1, Michael's choice. The test file host keeps the development root's `keyset-1`, because a published file never changes; the hardware set's version 1 is in the images and goes to the production file host. A device never fetches the version it holds, and version 2 follows the hardware set, so nothing reads the old file again; a version 2 now would have needed the tool to take a first set above 1 with no held set.
4. Done on 20 December 2026: the bench Pi 5, the only device whose image trusted the development root ("Only the bench Pi", Michael), was flashed with a test image built from `main` at `d798e119`, which holds the three roots and the hardware set's version 1. Its supervisor reports the key set in use as the image's, version 1, and it paired and played.
5. Done on 20 December 2026: `pilot-root.pem` was destroyed, after its public key was checked to be the development root's. No other copy was found in the home folder or on the volumes mounted on the Mac that held it. In the same change the build switch `tinnox.trust_development_root` was removed (`infra/player-image/README.md` 19.4): a field build now refuses any development root, and the residual of the pilot's development root left the register, with that of the launcher's test limits on such an image (13.2).

The review round of this change is `docs/reviews/2026-12-18-cms-64-yubikey/`.
