# Linux player: updating the operating system image without a visit (design)

Status: **PROPOSED, nothing built.** Written on 16 December 2026 on `main` at `ea91cda`, for Michael. No board card yet (`Card: none`). Nothing in the repository changes because of this page. It answers one question: what it would take to update the Pi 5 player's read-only root and boot partition remotely before production. It builds on `docs/linux-player-update-design.md` (the release update, DEC-39, called "the release design" below) and on `infra/player-image/README.md` (called "the README").

## 0. Summary

- **Today** a remote update replaces only the signed release on `/data`: the device bundle and the supervisor. Everything else on the card changes only by a reflash with a card in hand, which also wipes `/data` and so loses the pairing (U9). That covers the boot partition (`cmdline.txt`, `config.txt`, kernel, initramfs, device tree), the systemd units, root's helpers in `/usr/libexec/tinnox/`, Node (`node.pin`), Chromium and every Debian package, the launcher, the fetcher, the root keys (U2) and the image's certificate store.
- **PR 194 is the live example.** It changes `cmdline.txt` (`cgroup_enable=memory`), three units' `OOMPolicy` and the `web-memory`, `web-display`, `web-root` and `web-window` helpers. Every file it touches is in the image, so no release can carry it. Two more image-only changes are queued on the board: CMS-89 (an LED display-mode hook) and CMS-76 (a proxy, which needs a new fetcher). And a security fix to Chromium or the kernel is an image change too.
- **The repository plans image updates but never designed them.** Section 1 has the detail. The MVP spec requires them ("OS images are A/B"). The build plan lists them as a phase 4 item with no plan, card or date. The README says rpi-image-gen's A/B layout is the way, and that moving to it needs a reflash.
- **Recommendation.** Use the Pi firmware's own A/B mechanism: `autoboot.txt` with `tryboot_a_b=1`, on rpi-image-gen's A/B disk layout (GPT, two boot slots, two system slots, and our `/data` as the shared partition). A small root-owned installer writes a whole, signed image into the other slot. The device then reboots once into it with the firmware's one-shot `tryboot` flag, and a judge in the new image commits it only when the player is healthy. Any failure (a kernel that does not boot, a hang, a power cut, a failed health check) is undone by the firmware itself at the next reset. Images are signed in the release design's own format, under the same roots and key sets, with a key of their own. No third-party updater.
- **The price.** Every card in the field needs one more reflash by hand to get the new partition layout, and loses its pairing once more. That is unavoidable on any approach (section 4). Image updates need a reboot, so UPD-02's 30 s of black may not hold (section 8). And two server choices, a migration and a set of new residuals are Michael's to answer (I7, I10 and I12).

**Unverified** marks a statement that nobody ran or read in a primary source. Section 12 lists the sources read and what is still unverified.

## 1. What the repository already says

Searched in `docs/` and `infra/player-image/README.md` for phase 4, U9, U11, RES-109, A/B, tryboot, RAUC, Mender and image updates, and in the board (`STATUS.md` on `main`).

| Where | What it says |
|---|---|
| `docs/tinnox-mvp-spec.md:344` | A requirement: "OS images are A/B; power loss during an update never leaves a half-installed state" |
| `docs/acceptance-tests.md:126` (UPD-04) | "never a half-installed one (A/B or atomic swap)". The release design meets it with its atomic swap. No test names the operating system |
| `docs/implementation-backlog.md:87` (F6) | "OS A/B image update (RAUC or Mender)", size L |
| `docs/architecture-and-hardware.md:28`, `:131`, `:198`, `:295` | RAUC or Mender for OS images. RAUC "needs a bootloader backend around the Pi `tryboot` mechanism". "A/B images with rollback are the only safe way to update unattended outdoor devices". "RAUC rollback works" is a CM5 acceptance line |
| `docs/linux-player-build-plan.md:179` (phase 4 table) | "Operating-system updates with two system partitions: only worth it once devices are in the field; step 2 should not rule it out." Phase 4 items are "later, each with its own plan" |
| README section 8, last bullet | Phase 4 would use rpi-image-gen's A/B layout `image-rota` (GPT, two boot and two system slots, one persistent partition, `tryboot`). The current layout "does not rule it out", but moving a device to it "means flashing it once", and the flash wipes `/data` and the pairing |
| README 16.1 | A plain read-only root with bind mounts is "kept for phase 4, where it comes with the A/B layout". "Phase 4's A/B layout is not blocked" |
| Release design, lines 64 and 354, and U11 | Node, the units, the launcher, the fetcher, the feature list, the root keys and the factory release "change only with a new image (phase 4)". The operating system and Node are "left out, on purpose (phase 4)". U11's option (b), the launcher as a user of its own, "comes back with the phase 4 image" |
| `docs/security/controls.json`, RES-104 | Encryption at rest, a limit on days offline and wiping a revoked device are "phase 4 of the plan". That is a separate item |
| The board | No card for image updates, proposed or agreed. CMS-76 and CMS-89 are image changes waiting for "the next image batch" |

**So: planned, not designed.** An image update is a named item in the build plan's phase 4 and a requirement of the MVP spec. It has no plan of its own, no card, no date and no owner. The claim that it was "deferred to the phase 4 image" is right as far as it goes: the build plan's phase 4 table has the row, and the README and the release design point there. But it was more than one line about U11, and less than a plan. Nothing decides when it comes. U9 (b), reflashing the supervised pilot by hand, is the only rule that applies today. For unattended sites the rule is U9 (a): nothing is flashed until the image is settled.

## 2. Decisions for Michael

| # | Question | Options | Recommendation |
|---|---|---|---|
| I1 | Is the image update built before production, and does it gate unattended flashing? | (a) Yes. No unattended site is flashed until the A/B layout and the installer are in the image (U9 (a), widened to the image). (b) Production starts on today's layout. Every image change at an unattended site is then a visit, and a later move to A/B is a reflash anyway | **(a).** Any approach needs a reflash to get the layout (section 4). Each card flashed before then costs one more visit. PR 194, CMS-76 and CMS-89 show image changes arriving weekly |
| I2 | Which mechanism? | (a) The Pi firmware's `tryboot` with `autoboot.txt` on rpi-image-gen's A/B layout, with our own small installer and judge (section 3). (b) RAUC with a custom backend around `tryboot`. (c) Mender. (d) Raspberry Pi Connect's A/B boot update. (e) Root images as files on `/data`, kernels under `os_prefix` in the one boot partition (the Ubuntu Core way). (f) `systemd-sysupdate` as the writer | **(a).** Section 5 compares them. The firmware undoes every failure of the first boot by itself. The signing, the pointer, the channels and the audit already exist and are reused. RAUC (b) is the credible second choice: section 5.2 |
| I3 | The new layout's sizes, fixed for the life of every card | (a) rpi-image-gen's defaults: boot slots of 96 MiB, system slots of 512 MiB. (b) Partition 1 of 64 MiB (`autoboot.txt` and the setup file), boot slots of 256 MiB, system slots of 6 GiB, `/data` the rest. (c) As (b) with 8 GiB system slots | **(b).** Today's root is 3 GiB, about 1.6 GiB used before CMS-18. A size can never grow without a reflash, and 12 GiB of a 128 GB card costs little. The boot slot's real use is **unverified**: measure it (bench test B1) |
| I4 | Which read-only root? | (a) Keep ext4 under `overlayroot`, mounted from the active slot: what runs on the bench today. (b) rpi-image-gen's default: erofs, with `/var` bound per slot from the shared partition | **(a)** for the first A/B image. It changes one thing (where the root comes from), not two. erofs would shrink the download (I5) and can come later as an ordinary image change, since a slot is rewritten whole each time |
| I5 | Whole image or delta? | (a) The whole boot and system images, compressed, every time. (b) A delta from the running slot (zchunk, RAUC's adaptive updates, or `zstd --patch-from`) | **(a).** One SHA-256 covers what is written. A delta needs the running slot to be byte-identical to its build, which holds for a read-only slot but must be proven. A whole image is about 0.6 GB (**unverified**: today's whole `.img.gz` is about 580 MB, README 12.5); at the updater's 512 KiB/s that is about 20 minutes, in the background. Revisit when a metered site needs it |
| I6 | Who signs an image, and with what? | (a) The release design's format and key sets, a key of its own for the product `player-image-linux` in AWS KMS (U1), each signing run approved. An image that changes the root keys must also carry the signatures of two roots (U2). (b) The release key signs images too. (c) An updater's own X.509 chain (RAUC, Mender) | **(a).** One trust chain, one verifier, and the key's records already limit products, environments and sequence ranges. (b) would let a leaked release key, which today can only run code within its range, replace the roots. Section 6 |
| I7 | How does a display get told which image to run? | (a) A release names the image it wants, by sequence and manifest hash, in its signed manifest. Today's channels and pins then move images too. No migration and no new route. (b) Images are a product of their own with their own channels and pins. That needs a migration (`display_update` holds one product per display: `display_id` is its primary key, 0018) and a new pointer route, since the pointer's answer never grows (release design 13.1) | **Your call: (b) needs a migration and a route.** My lean is (a) for the pilot and the first sites, and (b) only once staff need to move images apart from releases. Section 9 |
| I8 | What confirms a new image? | (a) The release trial's three rules (the state, four healthy reports, the network: release design 7.1) and the image's own units active, within 180 s of the kernel's start. Otherwise a plain reboot, and the firmware returns to the old slot. (b) As (a), then a second `tryboot` boot before the commit, so that a fault of the second boot is caught too | **(a).** (b) doubles the black time of every update. The fault it catches stays a residual (I12) |
| I9 | UPD-02 allows 30 s of black. An image switch is a full reboot | (a) Keep 30 s. Measure the reboot on the bench (B7). If it is over 30 s, the decision comes back with the figure. (b) Set 60 s for an image switch now, inside the window | **(a).** The kernel-to-kiosk time is 7.4 s (README 14.5). The firmware's own time and the player's first item are not measured |
| I10 | How does a device report an image result (installed, rolled back, refused)? | (a) New letters in the heartbeat's version string, as CMS-82 added `n`. That needs a migration of `display_update_alerted_shape`, as 0023 did, and room in the 40 characters. (b) Nothing until heartbeat version 3 (phase 4). Staff learn the image only from the release that names it | **Your call: (a) needs a migration.** My lean is (a), because a rollback nobody hears of is how a fleet drifts. The version string is nearly full (RES-117), so this may push heartbeat version 3 forward instead |
| I11 | When are the cards that exist reflashed to the new layout? | (a) Once, by hand, when the first A/B image passes the bench. The pilot pairs again (U9 (b) once more). (b) Pilot cards stay on today's layout until they come back for another reason | **(a).** A pilot card on today's layout can never take an image change, so every fix like PR 194 is a visit to it. In-field repartitioning is rejected (section 4) |
| I12 | New and changed residuals | Section 10 lists them: the commit's write of `autoboot.txt` under a power cut, a fault that shows only after the commit, the bootloader version the image never updates, the installer running as root, and a supervisor that was taken over choosing among signed images. RES-106, RES-109, RES-110 and RES-111 change their wording | **Your call.** Each needs an owner, a date and your acceptance or a fix before any of this is built |
| I13 | Does an image update ever touch the bootloader EEPROM? | (a) No. README section 13 stands: a person changes the bootloader on purpose. (b) Use the Pi 5's A/B EEPROM updates too | **(a).** The image update needs no bootloader change if the bootloader on the card already supports `tryboot_a_b`, which bench test B1 checks. The installer refuses to start a trial when the device tree does not show the `tryboot` and `partition` properties (section 3.3) |

## 3. The recommended design

### 3.1 The layout (I3, I4)

Modelled on rpi-image-gen's `image-rota` layout (layer `image/gpt/ab_userdata`, version 6.3.0 at the pinned commit `d2d5705`, read for this page), with our data partition kept as it is:

| # | GPT label | Type | Size (I3 (b)) | Mounted at | Holds |
|---|---|---|---|---|---|
| 1 | `bootconfig`, FAT label `BOOT` | vfat | 64 MiB | `/boot/config`, read-only but for the commit | `autoboot.txt` and the installer's `tinnox-setup.txt` (section 3.6) |
| 2 | `boot_a` | vfat | 256 MiB | `/boot/firmware` when slot A runs | Kernel, initramfs, device tree, `config.txt`, `cmdline.txt` |
| 3 | `boot_b` | vfat | 256 MiB | The same for slot B | The same |
| 4 | `system_a` | ext4 | 6 GiB | `/` under `overlayroot` when slot A runs | Today's root partition |
| 5 | `system_b` | ext4 | 6 GiB | The same for slot B | The same |
| 6 | `DATA` | ext4 | the rest | `/data` | As today: the release design's `releases/`, `update/` and `player/`, the journal, the clock, the kiosk's home, the test build's SSH keys, and a new root-owned `image/` (section 3.3) |

- **`autoboot.txt`** on partition 1, as rpi-image-gen writes it and Raspberry Pi's documentation gives it: `[all]`, `tryboot_a_b=1`, `boot_partition=2`, `[tryboot]`, `boot_partition=3`. The firmware boots the partition it names. With the one-shot `tryboot` flag set it boots the `[tryboot]` one, and the flag is cleared before the firmware starts, so any reset returns to the normal partition.
- **`root=`.** Both boot slots carry the same `cmdline.txt` with `root=/dev/disk/by-slot/active/system`. rpi-image-gen's `rpi-ab-slot-mapper` layer makes those links in udev and in the initramfs from the GPT labels, and reboots at once if the link is not a block device. Filesystem UUIDs are the same in both slots by design, so nothing may mount by UUID. Today's `root=PARTUUID=` and the three `/etc/fstab` lines change accordingly.
- **overlayroot over the slot (I4 (a)).** It runs in `init-bottom`, after the slot mapper (`local-premount`), so it should overlay whatever the initramfs mounted as the root (**unverified**: bench test B2). `/data` stays outside the overlay (`recurse=0`).
- **Partition 1 is mounted read-only** and remounted read-write only for the commit's one write (3.4).
- **The bootloader.** Raspberry Pi's documentation says "All Raspberry Pi models support `tryboot`". It gives no minimum bootloader version for `autoboot.txt` or `tryboot_a_b`. The bench Pi's bootloader is of 11 May 2026 (README 13). The pilot devices' versions are not recorded (B1).
- `PARTITION_WALK` (default 1) makes the bootloader search the next bootable partitions when the one asked for is not bootable and has no valid `autoboot.txt`. It is what is left if partition 1 is damaged (3.4).

### 3.2 What an image is (I5, I6)

An **image** is one signed directory on the file host (U4), `<base>/player-image-linux/<sequence>/`:

| File | What |
|---|---|
| `image.json` | Two lines, as the release design's `release.json` (3.2): the envelope with at most four Ed25519 signatures, then the manifest. The signed message is `tinnox-player-image-v1`, a line feed, then line 2, so it can never be taken for a release or a key set |
| `boot.vfat.zst`, `system.ext4.zst` | The two slot images, zstd-compressed |

| Manifest field | Rule on the device |
|---|---|
| `product` | `player-image-linux` |
| `variant` | `field` or `test`. Must equal the running image's. A test image (SSH, sudo) is never installed on a field device, whatever signed it |
| `environment` | The API origin the image's factory release and launcher are built for. Must equal the running one's |
| `sequence`, `minSequence` | As for releases, on a floor of their own (3.3) |
| `files` | For each slot image: the compressed size and SHA-256 (checked at download), the raw size and SHA-256 (checked as it is written, then again by reading the partition back) |
| `nodeVersion`, `launcherProtocols`, `imageFeatures`, `stateLevels` | What the image runs (section 7). The installer refuses an image that cannot run the current release, or that drops a feature the running image has |
| `rootsSha256` | The SHA-256 of the image's `/opt/tinnox/trust/roots.json`. When it differs from the running image's, the manifest must carry signatures of a threshold of the running roots too (3.5) |
| `bootloaderMin` | Optional: the lowest bootloader date the image needs. The installer refuses an image the device's bootloader is older than |

The build makes both slot images as it makes the whole image today. rpi-image-gen's A/B layer already packs `system.sparse` and `boot.sparse` into an `<image>.update.tar.zst` "for OTA" (its `postimage05-pack-update` hook, read at `d2d5705`). That bundle is unsigned and carries only rpi-image-gen's checksums. Ours replaces it, signed by the release tool.

### 3.3 Install: download, write, verify, request (I13)

| # | Who | Step |
|---|---|---|
| G1 | Supervisor | Learns the target image (I7), and downloads `image.json` and the two files through the fetcher into `/data/update/image-download/`, with `Range`, the same bounds and retries as a release (release design 5.2). The fetcher has no size limit (release design 15.4). It verifies the signature first, then each compressed file's hash. Free space: about 0.7 GB, on top of the release design's 256 MiB |
| G2 | Supervisor | Writes `/data/update/image-request.json`: the image's sequence and manifest hash. Nothing else |
| G3 | Installer (root, one-shot unit started by a path unit, like the web window's root helpers in README 20.4) | Reads the request. **Trusts nothing the supervisor wrote**: it verifies `image.json` itself, against the roots in its own image and the newest key set it can verify, then every rule of 3.2, the image floor and the bad list, all in `/data/image/` (root's, 0700) |
| G4 | Installer | Streams each file from the download directory (opened `O_NOFOLLOW`), decompresses it, hashes the raw bytes and writes them to the **other** slot's partition (`/dev/disk/by-slot/other/{boot,system}`), at a limited rate and under `ionice` so playback keeps the card (**unverified**: B15). Then `fsync`, drop the page cache for the device, read the partition back and compare its hash with the manifest. A mismatch marks nothing bad: it is the card or the download, and the next night tries again |
| G5 | Installer | Mounts the new system slot read-only and compares `/opt/tinnox/trust/roots.json` with `rootsSha256`, and `/opt/tinnox/BUILD-INFO` with the manifest's sequence. Unmounts it |
| G6 | Installer | Writes `/data/image/pending.json` (the slot, the sequence, the manifest hash, the state level and the current release) with the state file's write discipline, and reports `staged` |
| G7 | Supervisor, in the window | When an image is staged, no release trial is waiting or running, and the 20-hour spacing allows (release design 5.3, shared with releases): it hard-links its state file to `state.json.before-image` (the registration baseline of 7.1) and writes `image-switch.json` |
| G8 | Installer | Checks `pending.json` and the slot once more, checks that `/proc/device-tree/chosen/bootloader/tryboot` and `.../partition` exist (proof that the bootloader speaks `tryboot`), records the attempt in `/data/image/`, then `reboot '0 tryboot'` |

- The installer is a single Node bundle on the image's own Node, like the launcher, and it reuses the release design's frozen verifier (piece 1) for the envelope and key sets. It runs as root because it writes block devices. Unlike the launcher it is replaced with every image, but the image that installs the next image is always the **old** one. So its reading of `image.json` follows the launcher's rule: what it reads is frozen per format version.
- Writing the other slot changes nothing the running system reads. A power cut anywhere in G1 to G7 leaves the running slot and `autoboot.txt` as they were. The next run starts G4 again from the beginning, because a slot half written is never named anywhere.

### 3.4 The trial and the commit (I8)

| # | Who | Step |
|---|---|---|
| J1 | Firmware | Boots the `[tryboot]` partition, and clears the flag before it starts the kernel |
| J2 | Judge (root, in the **new** image, runs only when the device tree says `tryboot` = 1 and the booted partition is the one `pending.json` names) | Starts a 180 s deadline from the kernel's start |
| J3 | The launcher of the new image | Starts the current release, as at any boot. This is not a release trial |
| J4 | Judge | Waits for: every unit of a fixed list active (the supervisor, the fetcher, the compositor, the browser, `nftables`, the data directories); the supervisor's own judgement of the release trial's rules 1 to 3 against `state.json.before-image` (a read-only local answer the release must provide: the order rule of section 7) |
| J5a | Judge, healthy | Remounts partition 1 read-write, overwrites `autoboot.txt` with the two partition numbers swapped, `fsync`, remounts read-only. Then marks the image confirmed in `/data/image/` (the floor rises) and reports `confirmed` |
| J5b | Judge, failed or deadline | Records `failed` in `/data/image/` and runs `systemctl reboot`. The firmware boots the old slot. The old image's installer sees the failure at its next start and marks the image bad (as U8: bad for good, once the old slot has shown the device is healthy) |
| J6 | Anything else | A kernel that does not boot, a panic (`panic=10`), a hang (the hardware watchdog after 15 s), a power cut: the next boot is the old slot, because the flag was one-shot. The old installer finds a trial in `pending.json` with no result, and counts a deferral, as release design 7.2 does for a cut |

- **What the firmware guarantees.** Raspberry Pi's documentation: the flag is "a one-shot flag", and "since the flag is cleared before starting the firmware, a crash or reset will cause the original `config.txt` file to be loaded on the next reboot". That the flag is also gone after a power cut is not stated in so many words. It is implied: the documentation says the Pi 4 Model B revisions 1.0 and 1.1 lose the flag when they reset the power supply, so it is kept in the EEPROM on those only. For the Pi 5 it describes a "reset-safe register" for the similar one-time `boot_order` setting ("As with `tryboot`"). **Unverified**: bench test B4.
- **The commit is one small write to FAT.** If power is cut while the commit writes `autoboot.txt`, the file can be left whole and old, whole and new, or damaged. A damaged `autoboot.txt` leads, by the documentation, to `PARTITION_WALK`, which boots the first bootable partition, slot A, whichever that is. Each slot is a whole image that can run the current `/data` (section 7), so the device still plays. But it may then run the old image while `/data/image/` says the new one was confirmed. The judge's records let the next boot notice and say so. **Unverified**: bench test B9. To make the window small, the file is kept at a fixed length, so that the write changes one data sector and the directory entry's time.
- **After the commit**, the other slot still holds the image before. Staff can pin a display back to it (I7). There is no automatic rollback after the commit (I8, I12).

### 3.5 The keys (I6)

- **One more key record**, not one more chain. A key set (release design 3.3) gets a record for an image key: products `["player-image-linux"]`, its environments, its range of sequences. It is held in AWS KMS like the production release key (release design section 16), signs only `tinnox-player-image-v1` messages, and every signing run needs Michael's approval. The release key's record does not list the image product, so a leaked release key cannot sign an image.
- **The roots move only with the roots' consent.** An image carries the root public keys, so an image signed by an image key alone could replace the roots and escape every limit the key set sets. So when `rootsSha256` differs from the running image's, the installer also requires signatures over the same line 2 from a threshold of the **running** image's roots (two of three under U2, or the one development root on a pilot image). G5 checks that the slot holds what the manifest says.
- **What this gives that nothing gives today.** The pilot's development root (RES-110) can be replaced by the hardware roots without a visit, on cards with the A/B layout: the development root signs the one image that brings the hardware roots in. Two leaked roots stop being "a new image, by hand" (release design 4) for as long as one honest threshold remains.
- **The factory release** is still unsigned inside the image (U1), but the image that brings it is signed. So RES-109's remote path is closed. Its physical one, a card in a writer, is not.

### 3.6 Pairing, `/data`, the device credential, and the setup file

- **`/data` is the same partition before and after**, never written by the installer. The device token, the media, the selection, the marks and the journal survive an image switch as they survive a reboot. The machine identity is derived from the board's serial number (README 16.2), so it is the same in both slots.
- **State levels.** The new image's launcher, fetcher and units read and write files on `/data` too. A rollback to the old slot after the new one wrote them is the release design's 7.3 danger, one level down. So the same two-step rule applies to every file an image writes on `/data`. The new image may write only what the old image reads (section 7), and a CI test pins a fingerprint of those formats, as 7.3 does for the supervisor's.
- **The setup file moves to partition 1.** Today `tinnox-setup.txt` (Wi-Fi, name, time zone, window) is on the one `BOOT` volume. With two boot slots it would be replaced by every image. Partition 1 keeps the FAT label `BOOT` and is the volume a Mac shows when an installer inserts the card, so the installer's steps (README section 18) keep their wording. **Unverified**: which of several FAT partitions macOS mounts and shows first (B16).

## 4. Moving the cards that exist

- **No layout change happens in the field.** Today's card is MBR with three partitions, and `/data` fills the card to its end. Making room for two more slots would mean shrinking ext4 offline (`resize2fs` cannot shrink a mounted file system) in an initramfs, then rewriting the partition table, on a device nobody watches. A power cut during the shrink loses `/data` and can leave no bootable root. That is worse than a reflash, which at least is done by a person who sees the result. Rejected.
- **So every card is flashed once more, by hand, and pairs again** (I11): the pilot's supervised devices under U9 (b), and nothing unattended before (I1). The pilot's images built from today's layout are the last of that kind.
- **Approach (e) does not escape this.** Keeping today's partitions and putting the slots as files on `/data` (section 5.5) still needs an installer, an initramfs and a `tryboot` setup that today's image does not have, so it too needs one reflash.

## 5. The approaches compared

| | (a) Firmware `tryboot` + rpi-image-gen A/B + own installer | (b) RAUC | (c) Mender | (d) Raspberry Pi Connect | (e) Slots as files on `/data` | (f) `systemd-sysupdate` |
|---|---|---|---|---|---|---|
| Rollback of a boot that fails | The firmware: one-shot flag, any reset | The bootloader's; RAUC counts boot attempts only for U-Boot and barebox. On the Pi: a custom backend over `tryboot`, ours to write | Its docs name GRUB and U-Boot. The Pi 5's boot path is not stated (**unverified**) | Automatic: "reverts to the previous working version" | `tryboot.txt` with another `os_prefix`, in one shared boot partition | None: it leaves boot assessment to the bootloader (systemd-boot), which the Pi does not run |
| Signing | Ours: Ed25519, key sets, KMS (3.5) | X.509 CMS (RSA in the docs; Ed25519 not stated), a second trust chain | RSA (3072 bits and up) or ECDSA P-256, a second chain | Checksums. A signature is not documented (**unverified**) | Ours | OpenPGP-signed `SHA256SUMS`, a third key type |
| Who picks the image | Our pointer, channels, pins, audit (section 9) | Our pointer, or hawkBit | Mender's server and its deployments, beside ours | Connect's website. Devices link to a Connect account | Ours | Ours |
| Delta | Later (I5) | Adaptive updates (block hashes) and streaming over `Range` | "Delta updates" are in Professional or Enterprise only | Whole artefacts, at most 2 GB, kept two hours | Possible | Not in the docs read |
| On the device | One installer and one judge, root, small | `rauc` service and D-Bus, the custom backend's scripts | The Mender client, and its server or hosted plan | `rpi-connect` with remote shell and screen sharing: the field build's "no login" ends | An initramfs that loop-mounts the root from `/data` | `systemd-sysupdate`, in Debian's `systemd-container` package |
| Debian 13 | Nothing new: rpi-image-gen builds it | `rauc` 1.13 in main (upstream 1.15.2) | Not in Debian; mender-convert | `rpi-connect`, `rpi-connect-ota` | Nothing new | systemd 257; marked experimental |
| Licence or cost | Ours | LGPL | Hosted: USD 34 a month up to 50 devices, USD 291 up to 250 (page read 16 December 2026). Where hosted data lives: **unverified**, against CMS-37's "data stays in Australia" | A Raspberry Pi service, outside our audit | Ours | LGPL |

### 5.1 (a) The firmware's `tryboot` with our own installer: recommended

What it gives: rollback of any failure up to the commit, done by the firmware, which no software of ours can get wrong. That covers what the release design cannot reach: a wrong `cmdline.txt`, a kernel or initramfs that does not boot, a unit that hangs the boot. It is Raspberry Pi's documented way ("a native bootloader and firmware capability"), and rpi-image-gen ships the layout, the slot links and the `autoboot.txt`. Raspberry Pi's own Connect A/B update is built on the same layout and tool, so it is the vendor's path on the Pi 4 and 5. What is ours: the installer (G3 to G8), the judge (J2 to J5) and the image format. That is about the size of the launcher, reusing its verifier. The risks are the commit's FAT write (3.4) and our having to write the installer at all.

### 5.2 (b) RAUC

Credible, and in Debian. It brings a tested installer with slot status, verity bundles, HTTP streaming and adaptive (block-level) updates. Against it here: RAUC has no Raspberry Pi backend (its `bootloader=` values are barebox, grub, uboot, efi, custom and noop), so the `tryboot` integration, the part that matters, is a custom backend we would write anyway. It signs with X.509 CMS, a second trust chain beside the Ed25519 roots and key sets that the release design and DEC-39 just built, with no threshold of roots and no key ranges. Its server side (hawkBit) or our pointer would have to be joined to it. It becomes the better choice if delta updates turn out to be needed soon (I5): its adaptive updates are the most mature option seen.

### 5.3 (c) Mender

Supports the Raspberry Pi 5 through mender-convert (its Pi quick start names it). Against it: a second control plane that decides which device gets what, beside the staff tool and its audit (section 9). Delta only in paid plans. A hosted server whose data location is not known (CMS-37). Signing in RSA or P-256 outside our roots. How it boots the Pi 5 (U-Boot, GRUB or the firmware) is not stated in the pages read. Not recommended.

### 5.4 (d) Raspberry Pi Connect

The vendor's managed A/B update, built with rpi-image-gen. Against it: the device must run Connect, linked to a Connect account, which brings remote shell and screen sharing to a field build that today has no login at all. Artefacts are authenticated by checksums, as far as the documentation says. Deployments are made one device at a time on Connect's website (organisations have a library), outside our audit. Useful as evidence that the layout of 5.1 works on a Pi 5. Not recommended for the product.

### 5.5 (e) Slots as files on `/data`, kernels under `os_prefix`

The Ubuntu Core way. snapd's `piboot` keeps one folder per kernel on the first partition, and switches it with `tryboot.txt` and `os_prefix` ("Writes os_prefix in RPi config.txt or tryboot.txt", `bootloader/piboot.go`). Whether its root is a squashfs file booted from a writable partition was not confirmed in the sources read. What it would give us: no fixed root size. Against it: the commit rewrites `config.txt` in the one boot partition the firmware cannot boot without (a Pi 5 needs `config.txt` to call a partition bootable), so a cut there has no second partition to walk to. And the root then depends on `/data`'s ext4, which takes about 54 MiB of writes a minute while playing (README 17.10). Not recommended. Partition sizes (I3) are the cheaper way to buy room.

### 5.6 (f) `systemd-sysupdate`

Writes GPT partitions by label and type, and verifies an OpenPGP-signed `SHA256SUMS`. It does no rollback of its own, and its man page calls it "experimental and subject to change at any given moment without notice". At most a partition writer for (a), and our installer is simpler than adapting it. Not recommended.

### 5.7 Delta, for later (I5)

Three ways, all needing a byte-identical running slot, which a read-only slot should be (**unverified**: whether ext4 mounted read-only under the overlay ever writes its superblock, for instance at a journal replay, must be checked): zchunk (SWUpdate's choice; the server must answer `Range`, which ours does, CMS-69), RAUC's adaptive updates (5.2), and `zstd --patch-from` against the running slot (its long-distance window limits apply: **unverified**). erofs (I4 (b)) shrinks the whole image first and may make a delta unnecessary.

### 5.8 Not considered further

A package-level update (`apt` inside `overlayroot-chroot`) is neither atomic nor reversible, and leaves each device a little different. The Pi 5's secure boot (a signed `boot.img`, with the key's hash burned into one-time-programmable memory, which cannot be undone) would close the physical path to `cmdline.txt` (README 16.12). It is a separate and irreversible decision, and it is not needed for remote updates.

## 6. Threats this changes

Threat T18 of `docs/security/threat-model.md` grows from "releases" to "releases and images". What is new:

| Threat | Answer | What remains |
|---|---|---|
| A forged or altered image | Signature over the manifest; compressed and raw hashes; the partition read back (G4); the roots and sequence read from the written slot (G5) | A leaked image key, within its range and environments |
| A test image on a field device | `variant` inside the signed bytes, compared with the running image (3.2) | None found |
| The roots replaced by an image | The running roots' threshold signature (3.5) | Two leaked roots, as today |
| An image that does not boot or is unhealthy | The firmware's one-shot flag and the judge (3.4) | A fault that shows only after the commit: a visit (I12) |
| A supervisor that was taken over | It can withhold images and choose among signed images above the floor. It cannot lower the image floor, mark anything bad, write a slot or write `autoboot.txt`, which are root's (`/data/image/`, partition 1) | The choice among signed images: RES-106, widened (I12) |
| The installer, as root, reads files a non-root user wrote | It opens them `O_NOFOLLOW` and verifies them itself. What it writes is what it hashed, and it reads the partition back | A fault in its parser is a root fault: the reason it reuses the frozen verifier and reads nothing before a signature has passed |
| Root on the device | Today root can write the root partition's block device, so a persistent compromise is already possible (RES-109's "whoever can write the card's root partition"). With A/B it can also write the other slot and commit it | Unchanged in kind |

## 7. Compatibility between an image and what is on `/data`

The release design's rule (7.3) is extended one level down. An image switch, and a rollback from it, must never strand the device.

- **The current release must run on both images.** The installer refuses an image whose Node is older than the current release's `requires.node`, whose launcher protocols do not include its `requires.launcher`, or whose features do not include every feature the running image has (`imageFeatures` never shrink).
- **The image's own files on `/data`** (the launcher's selection and marks, the fetcher's state if any, the journal's place, the setup's `window.json`) follow the two-step rule: a new format is first read, one image later written.
- **No release trial and image trial on the same night.** G7 waits while a release is waiting or on trial, and the schedule waits while an image is staged and not switched, so that the 20-hour spacing and the counts stay meaningful for both.
- **The order rule** (release design 17.9). The judge needs a read-only local answer from the running release (J4). An image is offered (I7) only to displays whose confirmed release provides that answer, and the image declares the need as a feature the release must have. The image design must name that answer precisely before piece 3 below is built.

## 8. The update window and black time (UPD-02, I9)

| Phase | Screen | Estimate |
|---|---|---|
| G1 to G6: download, write, verify | Playing; the card is shared with playback | Download about 20 minutes at 512 KiB/s (**unverified** size). Writing about 2 GB raw at a limited rate: minutes (**unverified**, B15) |
| G8 to J3: reboot into the new slot | Black | The firmware and the kernel (not measured), 7.4 s from the kernel to the kiosk (README 14.5), then the supervisor and the first item: **unverified**, likely 20 to 40 s |
| J4 to J5a | Content | Under 180 s; the release design measured 43 s for a release trial on the bench (12) |
| A failed image (J5b) | Content or a broken page, then black again | Up to 180 s, then a second reboot |

- A switch happens only inside the window (release design 5.3), shares its 20-hour spacing with releases, and holds around 03:30 like a release switch (13.1).
- The MVP spec asks for "health-checked within 2 minutes". An image trial is judged within 180 s of the kernel's start, which may run over two minutes from the reboot. That is a wording question for UPD-02 and UPD-03 when the figures exist (I9).

## 9. The server side: channels, pinning and audit (I7, I10)

**Under I7 (a), recommended for the pilot.** A release's signed manifest gains an optional field `image: {sequence, manifestSha256}`. The launcher, frozen, drops it as an unknown field (release design 17.2 did the same with `imageFeatures`). The supervisor reads it from the verified bytes, as it reads `imageFeatures`. A device installs the image a release names when its own image's sequence is lower. Staff move images by moving releases: `channel-move` and `display-pin` work unchanged.

- **Recording an image:** `release-publish --product player-image-linux` writes a `player_release` row. The table's `product` check (`^[a-z0-9][a-z0-9-]{0,63}$`, 0018), the contract's `PLAYER_UPDATE_PRODUCT` (a pattern, not one name) and the tool's `product()` (at most 31 characters; this name has 18) already take it, and the audit action is the existing `player_release.publish`. The tool reads no manifest, so "a release names only an image already recorded and on the file host" is a step of the release order (release design 14.2), not a check. A check that fetches the manifest is the same later improvement 14.2 names.
- **Pinning an image back:** pin the display to a release that names the older image. An older image above the image floor installs like a newer one, into the other slot.
- **No migration, no grant, no new route.** The image's files are fetched from the file host's public paths, like a release's.

**Under I7 (b).** `display_update` would need a row per display and product (its primary key is `display_id` today): a migration, a new or changed `sec.player_update_target` caller, a new route (the pointer's answer never grows), and the staff tool's display commands taking a product. All of that is for Michael to decide, with the migration's review under AGENTS.md section 4.

**Audit.** Staff actions keep their audit rows (`player_release.publish`, `player_channel.move`, `player_update.pin`). The device's results are telemetry, not audit rows, as for releases. Only the alert's claim (`player_update.alert`) is audited. Reporting image results at all is I10.

## 10. Residuals: what changes and what is new (I12)

Nothing here is accepted or written into `docs/security/controls.json`. Each line is a question for Michael.

| Residual | Change |
|---|---|
| RES-106 (the launcher as the supervisor's user) | Unchanged on an A/B device, but its fix becomes deliverable: U11 (b), the launcher as a user of its own, can ship in an image. Widened in one place: a supervisor that was taken over can also choose among signed images above the image floor, and withhold one |
| RES-109 (the factory release trusted by its place) | Narrowed: the place can now be changed remotely only by a signed image. The physical path stays |
| RES-110 (the development root on pilot images) | Can end without a visit on A/B cards: an image that brings the hardware roots, signed by the development root as 3.5 requires. Cards still on today's layout keep it until reflashed |
| RES-111 (test limits on an image with a development root) | Ends with RES-110 on A/B cards, as its own text says |
| New: the commit's write | A power cut while `autoboot.txt` is rewritten may leave it damaged. The documented fallback then boots slot A, which may be the older image (3.4) |
| New: a fault after the commit | A fault that shows only on a later boot (a date, a full disk, the second boot's timing) is not caught by `tryboot`. A boot loop after the commit needs a visit. I8 (b) narrows it at a price |
| New: the bootloader | `tryboot_a_b` needs a bootloader that supports it. The image never updates the bootloader (README 13), and the version on each pilot card is not recorded |
| New: the installer is root | It reads files written by the supervisor's user and writes block devices |

## 11. Build breakdown

Paths that do not exist are proposals. Pieces 1 to 5 need no card, and can be built and tested on a laptop and in containers. The order follows the release design's: the frozen parts first, with a second review on Fable.

| # | Piece | Where | Care | Build | Card |
|---|---|---|---|---|---|
| 1 | Image format: the envelope with the new prefix, the manifest's fields and rules (3.2), the key record for images, the roots' threshold for a change of roots (3.5). Reuses the release design's verifier | `apps/player-supervisor/src/update/image.ts`, beside `release.ts` | **Hardest.** What the old installer reads is frozen per format version | Fable, high | No |
| 2 | Release tool: `image build`, `image sign` (KMS), checks that the slot images hold what the manifest says. `ci.sh` packages and publishes the two slot images | `scripts/player-release/`, `infra/player-image/ci.sh` | Ordinary | Opus | No |
| 3 | The installer: G3 to G8, the image floor and bad list in `/data/image/`, the deferral count, the bootloader check | `apps/player-supervisor/src/image-installer/` | **Hard.** Root, block devices. Tests against loop devices in a container, and a recorded-operations crash test as release design section 10 | Fable | No |
| 4 | The judge: J2 to J5, the commit at a fixed length, the read-only answer it asks of the release | `apps/player-supervisor/src/image-judge/`, and the supervisor's route | Hard: what saves the visit | Fable | No |
| 5 | Supervisor: the image field of a release (I7 (a)), the download, the request, the shared schedule (section 7), status and report (I10) | `apps/player-supervisor/src/update/` | Ordinary, many edge cases | Opus | No |
| 6 | The layout: GPT A/B from rpi-image-gen's `image-rota` and `rpi-ab-slot-mapper`, `/data` as the persistent partition, overlayroot over the active slot, `root=/dev/disk/by-slot/active/system`, the setup file on partition 1, the units for the installer and the judge, the build guards and inspection lines for all of it | `infra/player-image/recipe/` | **Hard.** Every guard of README 7, 16.9 and 19.7 that names a partition or `PARTUUID` moves | Opus, high | Yes |
| 7 | Server side under I7 (a): the release order's new step and the release tool's `image` field (section 9); the staff tool already takes the product. Under I7 (b) or I10 (a): the migration, route and alert letters Michael agrees to | `scripts/player-release/`, `docs/linux-player-update-design.md` 14.2, `db/migrations` only if agreed | Ordinary | Opus | No |
| 8 | Documents: the README, the release design's "what never updates", T18, B19, the residuals Michael accepts, a runbook for signing an image, and the reflash steps of I11 | `docs/`, `infra/player-image/README.md` | Ordinary | Opus | No |
| 9 | Bench runs (section 12) | The bench Pi 5 | Hands-on | Sonnet collects the logs | Yes |

- **Before any of it:** I1, I2, I6 and I7 shape pieces 1 and 3. I3 and I4 shape piece 6. I12 must be answered before piece 3 is merged.
- **Laptop tests**, as release design section 10: a table test per row of 3.3 and 3.4; every refusal of 3.2 (variant, environment, Node, features, roots, floor, bad list); the installer against a loop-device disk with the real GPT layout in a privileged container, with a recorded-operations crash test at each write; the judge's decisions as a pure function. Not simulated: the firmware, the card, the reboot.

## 12. Bench tests on the Pi

Each on the bench Pi 5 with a test build, then once with a field build (no login; results from the journal on `/data` read with the card in the Mac). Note `vcgencmd bootloader_version` before and after each run: no run may change it (README 13).

| # | Test | Pass |
|---|---|---|
| B1 | The bootloader. Read its version, and `printf "%d\n" "0x$(od /proc/device-tree/chosen/bootloader/tryboot -v -An -t x1 \| tr -d ' ')"` and the same for `partition`. Measure each slot's real use (`df`) | The properties exist; partition is 2. Boot slot use known before I3 is final |
| B2 | Flash the A/B image. Boot, pair, play | `/dev/disk/by-slot/active/{boot,system}` point at partitions 2 and 4; `/` is the overlay over `system_a`; `/data` is partition 6; the README's `pi-checks.sh` passes |
| B3 | Write the same image into slot B by hand, `sudo reboot '0 tryboot'`, then `sudo reboot` | First boot from partition 3, second from 2. Pairing kept both times |
| B4 | `reboot '0 tryboot'`, cut the power at the wall within 5 s of the screen going dark; 10 times | Every time the next boot is partition 2 |
| B5 | Slot B with a broken `cmdline.txt` (`root=` wrong), then `reboot '0 tryboot'` | Back on partition 2 after the initramfs gives up and `panic=10` restarts it. Measure the time |
| B6 | Slot B with a unit that hangs the boot | The judge's deadline or the hardware watchdog brings partition 2 back within 180 s plus a reboot |
| B7 | A full update by the pointer: a release that names image 2 (I7 (a)), signed by the image key | Download, write and verify in the background with the video playing smoothly. The switch inside the window. **Black time, stopwatch and journal (UPD-02).** Judge commits. Same token, no media fetched again |
| B8 | A failed image (the browser unit masked in it) | Back on the old slot, the image marked bad after the old slot's own check, the result reported (I10) |
| B9 | Power cuts by the smart plug (as on 11 December 2026): 5 during G4, 5 between G8 and J1, 5 during J4, 20 timed at the commit's write (J5a) | Every boot is a whole slot. The device plays after each. Every case where it runs the older image after a commit is recorded with what `/data/image/` says (I12) |
| B10 | PR 194 as an image update: build image 2 from the commit after PR 194 merges, onto a device on image 1 | `/proc/cmdline` holds `cgroup_enable=memory`; `systemctl show -p OOMPolicy` of the three units as PR 194 sets them; the `web-*` helpers are the new ones. No visit |
| B11 | Pin the display back to the release naming image 1 | Image 1 written into the other slot and confirmed |
| B12 | Offer a test-variant image to a field device, and an image signed by the release key | Both refused before anything is written |
| B13 | A change of roots: an image with a second root, signed by the image key only, then also by the development root | Refused, then installed |
| B14 | A release trial waiting when an image is staged, and the other way round | Never both on one night |
| B15 | Card writes and playback while a slot is written (`pi-card-writes.sh`) | No dropped frames seen; the extra writes are about the image's raw size |
| B16 | Edit `tinnox-setup.txt` on the Mac, by the steps of README section 18 | The Mac shows partition 1 as `BOOT`; the device applies the file |
| B17 | The CM5 on eMMC (step 17), later | B2 to B9 again |

## 13. What this page relies on, and what is unverified

**Read for this page, 16 December 2026.** In the repository: the release design (sections 0 to 17), the README (sections 1 to 19 and 20's headings), the build plan's phase 4, the MVP spec, UPD-01 to UPD-07, `docs/security/controls.json` (RES-104, 106, 109, 110, 111), migration 0018, `STATUS.md` on `main`, the files PR 194 changes (by name). In primary sources:

- Raspberry Pi documentation, from its source (`github.com/raspberrypi/documentation`, `master`): `computers/config_txt/autoboot.adoc` (`autoboot.txt`, `boot_partition`, `tryboot_a_b`, the example A/B flow and its commit), `config_txt/boot.adoc` (`os_prefix`, `boot_ramdisk`), `config_txt/conditional.adoc` (the `[tryboot]` and `[boot_partition=N]` filters), `raspberry-pi/bootflow-eeprom.adoc` ("Fail-safe OS updates (`tryboot`)", the one-shot flag, "All Raspberry Pi models support `tryboot`"), `raspberry-pi/eeprom-bootloader.adoc` (`PARTITION`, `PARTITION_WALK`), `raspberry-pi/boot-eeprom.adoc` (A/B EEPROM updates, Pi 5 only), `services/connect/*.adoc` (Connect's A/B update and its artefacts).
- rpi-image-gen at the pinned commit `d2d5705bcb37284c4b08c0ce43c039b1f1004e25`: `image/gpt/ab_userdata/` (`image.adoc`, `image.yaml`, `genimage.cfg.in.ext4`, the hooks `preimage05-templates`, `postimage05-pack-update`, `deploy05-update`, `cmdline.d/50-slot`) and `layer/rpi/device/ab-slots.adoc` and `slot-mapper/bin/rpi-slot-tryboot`.
- RAUC's documentation (reference, integration, advanced, changes) and `packages.debian.org/trixie/rauc`; SWUpdate's documentation (signed images, bootloader interface, delta update, licensing) and `packages.debian.org/trixie/swupdate`; Mender's documentation (Raspberry Pi preparation, signing, delta, Debian family) and `mender.io/pricing`; the `systemd-sysupdate` and `sysupdate.d` man pages and `packages.debian.org/trixie/systemd`; snapd's `bootloader/piboot.go` and `piboot.md`. Several of these were read through summaries of long pages, not verbatim; the facts used above are the ones the summaries quoted.

**Not run.** Nothing was built, flashed or booted for this page.

| Relies on | Status |
|---|---|
| The `tryboot` flag is gone after a power cut, and not only after a reset | Implied by the documentation, not stated. **Unverified**: B4 |
| The bench Pi's bootloader (11 May 2026) supports `autoboot.txt` with `tryboot_a_b` | No minimum version is documented. **Unverified**: B1 |
| overlayroot works over a root the slot mapper chose | **Unverified**: B2 |
| A damaged `autoboot.txt` leads to `PARTITION_WALK` and boots slot A | Read in the documentation as the behaviour for a partition that "does not have a valid `autoboot.txt`"; for partition 1 itself, **unverified**: B9 |
| The size of an image download (about 0.6 GB) and the reboot's black time (20 to 40 s) | Estimates. **Unverified**: B7 |
| macOS shows partition 1 as the `BOOT` volume when several FAT partitions exist | **Unverified**: B16 |
| A read-only ext4 slot under the overlay stays byte-identical (needed for a delta) | **Unverified** |
| How Mender boots a Pi 5, where Mender's hosted data lives, whether RAUC signs with Ed25519, whether Connect's artefacts are signed | Not stated in the pages read |
| The Pi 5's secure boot (what is signed, key type) | Read only as a summary; not used by this design |
