# Linux player: updating the operating system image without a visit (design)

Status: **DECIDED on 26 December 2026 (DEC-56), nothing built.** Written on 16 December 2026 on `main` at `ea91cda` as a proposal. On 26 December it was checked against `main` at `e2f46b89`, corrected, and answered by Michael: section 2 has the decisions, 2.4 what had gone out of date. It says how the Linux player's read-only root and boot partition are updated without a visit, and it fixes the partitions of every card flashed for a site from now on. It builds on `docs/linux-player-update-design.md` (the release update, DEC-39, called "the release design" below) and on `infra/player-image/README.md` (called "the README").

## 0. Summary

- **Today** a remote update replaces only the signed release on `/data`: the device bundle and the supervisor. Everything else on the card changes only by a reflash with a card in hand, which also wipes `/data` and so loses the pairing (U9). That covers the boot partition (`cmdline.txt`, `config.txt`, kernel, initramfs, device tree), the systemd units, root's helpers in `/usr/libexec/tinnox/`, Node (`node.pin`), Chromium and every Debian package, the launcher, the fetcher, the root keys (U2) and the image's certificate store.
- **Image changes keep coming.** PR 194 (`cmdline.txt`, three units' `OOMPolicy`, the `web-*` helpers) reached the one flashed card only because a person reflashed it on 20 December 2026. CMS-76 (a proxy), CMS-89 (an LED display-mode hook) and Chromium updates without a visit (CMS-95, now part of CMS-196) wait for the same path. A security fix to Chromium or the kernel is an image change too.
- **The mechanism.** The Pi firmware's own A/B start: `autoboot.txt` with `tryboot_a_b=1`, on rpi-image-gen's A/B disk layout (GPT, two boot slots, two system slots, and our `/data`). A small root-owned installer writes a whole, signed image into the other slot. The device then starts once from it with the firmware's one-shot `tryboot` flag, and a judge in the new image commits it only when the player is healthy. Otherwise the next restart returns to the old slot. The firmware does that part by itself, provided something restarts the device: section 3.4 says what does in each case, a judge that never starts included. Images are signed in the release design's own format, under the same roots and key sets, with a key of their own and, for production, one YubiKey beside it (I6). No third-party updater.
- **The price.** A card needs the new partitions from its first flash, so no unattended site is flashed before the two-copy image, the installer and the judge have passed the bench (I1). The one card that exists, the bench Pi 5, is flashed once more (I11). A system update restarts the device, so it has a black-time limit of its own: 90 s, and 5 minutes when the update fails (I9).
- **Not settled by these answers.** No residual is accepted (I12): each comes to Michael with its test result before the part that causes it is merged. The layout itself is final only when a CM5 with built-in storage has run it (section 2.1).

**Unverified** marks a statement that nobody ran or read in a primary source. Section 13 lists the sources read and what is still unverified.

## 1. What the repository already says

As searched on 16 December 2026, in `docs/` and `infra/player-image/README.md` for phase 4, U9, U11, RES-109, A/B, tryboot, RAUC, Mender and image updates, and in the board (`STATUS.md` on `main`).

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
| The board | No card for image updates as a whole, proposed or agreed. CMS-76 and CMS-89 are image changes waiting for "the next image batch". CMS-95 (proposed 13 December 2026, missed on the 16th) asks for Chromium updates without a visit |

**So: planned, not designed.** An image update is a named item in the build plan's phase 4 and a requirement of the MVP spec. It has no plan of its own, no card, no date and no owner. The claim that it was "deferred to the phase 4 image" is right as far as it goes: the build plan's phase 4 table has the row, and the README and the release design point there. But it was more than one line about U11, and less than a plan. Nothing decides when it comes. U9 (b), reflashing the supervised pilot by hand, is the only rule that applies today. For unattended sites the rule is U9 (a): nothing is flashed until the image is settled.

## 2. Decisions

Michael answered every question below on 26 December 2026, on question cards that gave each one's options, a recommendation and what it would cost to change later. The answers are DEC-56 in `docs/decisions-2026-11.md`.

### 2.1 What was decided

"16 December" is the recommendation this page made then (2.6).

| # | Decided on 26 December 2026 | Against 16 December | Changing it later |
|---|---|---|---|
| I1 | **Updates first.** No unattended site is flashed until the two-copy layout, the installer and the judge have passed the bench. A supervised pilot may go earlier, at the price of one more flash and pairing per card | As recommended | Any day. Each unattended card flashed before then costs a visit |
| I2 | **The Pi firmware's `tryboot`** on rpi-image-gen's A/B layout, with our own installer and judge | As recommended, with `kernel_watchdog_timeout` added (3.4) | Another updater could use the same partitions, or needs a reflash |
| I3 | **Partition 1 of 64 MiB, two boot slots of 272 MiB, two system slots of 4 GiB, `/data` the rest** (3.1) | Changed: it was 256 MiB and 6 GiB | **Not without a reflash of every card** |
| I4 | **ext4 under `overlayroot`**, as today | As recommended | An ordinary image (2.2) |
| I5 | **Whole images**, no delta | As recommended | An image that understands a delta first, then the delta |
| I6 | **An image key of its own in AWS KMS, and one YubiKey root signature on every production image.** Replacing the roots still needs two YubiKeys | Stronger: 16 December asked for a root only when the roots change | Two images, because the image that installs is always the old one |
| I7 | **The release names the image, one entry per kind of device.** No migration, no new route | As recommended, made precise (section 9) | Channels for images can be added later, with a migration and a route |
| I8 | **One health check, within 180 s** of the kernel's start | As recommended | An ordinary image |
| I9 | **A system update has its own black-time limit: 90 s, and 5 minutes when it fails,** inside the night window. The bench figures correct both numbers. Player updates keep 30 s | Changed: it was "keep 30 s and measure" | A number in `docs/acceptance-tests.md` |
| I10 | **Proper fields: heartbeat version 3 comes forward,** with the running image and the last image result. Required before any unattended site. Its migration is agreed in principle and gets its own review | Changed: it was new letters in the version string | Once devices send a field, it can only be added to |
| I11 | **The one flashed card, the bench Pi 5, is flashed once more** when the first A/B image passes | As recommended; there are no pilot cards | Does not apply |
| I12 | **No residual is accepted now.** Each one comes to Michael in plain words, with its test result, before the part that causes it is merged (section 10) | As asked | Does not apply |
| I13 | **An image never touches the bootloader.** A person sets and records its version and settings on each board before it ships (3.1) | As recommended, with a lowest version and settings named | A person at each board |
| N1 | **No encryption and no secure boot now.** Decided again before the first CM5 leaves the bench (2.3). RES-104 stands | New question | Encryption can come with an image. Secure boot is burned at each board, once, and cannot be undone |
| N2 | **Releases do not name what the launcher starts** (2.3) | New question | An image with a new launcher, then releases that require it |
| N3 | **The installer is a TypeScript bundle on the image's Node** (2.3, 3.3) | New question | An ordinary image |
| CM5 | **The layout is tried on the bench Pi 5, then on a CM5 kit with built-in storage, and only then called final.** 32 GB is the smallest size | New question | Does not apply |

### 2.2 What is permanent on a card, and what is not

Permanent, short of a reflash or a person at the board:

- the partition table: the number, order, sizes, names and types of the partitions (I3);
- `/data`'s file system, because an image never writes that partition;
- that the card's first image has the A/B layout with a working installer and judge. A card without them cannot be given them;
- the bootloader's version and settings (I13), and anything burned into the board's one-time memory (secure boot, N1).

Everything else is in a slot, so an ordinary image can change it: the root's file system (I4), the kernel, the launcher, the installer, the judge, even the signing rule (I6). Three conditions keep that true, and piece 1 must hold them:

1. The manifest fixes no file system type and no file name that says one. The slot's file system is detected, not assumed.
2. The image that installs is always the **old** one. A rule that is loosened, or a format that is new, takes two images: the first one understands it, the second uses it.
3. Two of the three roots still exist, for a change of roots.

### 2.3 The three points added on 26 December

- **Encryption and secure boot (N1).** Both fit this layout later, by the documentation; neither was tried. Secure boot replaces the loose files of a boot slot by one signed `boot.img`, which rpi-image-gen builds on the same partitions. `/data` can be encrypted by directory on the same ext4 (the Pi kernel has `CONFIG_FS_ENCRYPTION=y`). Nothing is saved by doing them with this reflash: secure boot is burned with a cable, board by board, for good, and a lost key ends image updates. Encryption without secure boot protects a card taken out on its own, and not a whole stolen player, whose key can be read by starting it from another card. What it would protect is content that was shown in public and one display's token, which can be revoked (RES-104). The CM5 step is the last cheap moment, because each board is then on a bench with a cable.
- **Should the signed release name what the launcher starts (N2)?** `apps/player-supervisor/src/launcher/child.ts:111` always starts Node on `supervisor/main.js`. If the launcher were frozen for the card's life, the field would have to exist before the first card ships. With A/B images it is not frozen: a new launcher announces protocol 2, releases that need it say `requires.launcher: 2`, and an old launcher already refuses those. One condition: the supervisor must read the launcher's protocol from the image, not from its own bundle, or that path never opens (section 9). A native program would need more than a field anyway, since a release's files are written without the execute bit (`stage.ts`, mode 0444). **This answer depends on I1**: a card that ships without A/B has this launcher for good.
- **The installer's language (N3).** The verifier it must share with the launcher is TypeScript, and Ed25519 and zstd are in the image's Node. Another language would mean a second copy of the signing rules for a program that runs as root. The conditions: no npm package in the bundle, no network, only the slot partitions and partition 1, and a memory limit. Node 24 marks its zstd as experimental, so a test pins its behaviour, or the installer calls the image's `zstd` program.

### 2.4 What had gone out of date by 26 December

| What this page said on 16 December | What was true at `e2f46b89` |
|---|---|
| PR 194 is open, and the pilot's cards wait for it | Merged on 16 December. The only card ever flashed, the bench Pi 5, was reflashed on 20 December with a test image. No field image has been flashed anywhere. B10 needs another change to carry |
| Pilot images have one development root | Since 20 December there are three YubiKey roots, threshold two, and field builds refuse a development root (3.5, B13) |
| An image is `field` or `test` | Since 23 December touch kiosk images are separate builds (README section 21). Two values are not enough: 3.2 has `kind` |
| About 1.6 GiB of the root is used, 0.6 GB to download, on a 128 GB card | Measured on 24 December for CMS-164: field root content 1,439 MiB, boot 49 MiB, download 596 MiB. Its plan expects about 1.0 GiB and 0.3 GB after trimming (simulated, not built). The product is a CM5 with built-in storage, not a 128 GB card |
| B1 uses `vcgencmd` | CMS-164 takes `vcgencmd` and `rpi-eeprom` out of the field build. The installer reads the device tree |
| The black time of a restart is unknown, "likely 20 to 40 s" | T2 on 9 December measured 44 to 46 s from power to the playing page, on the bench Pi 5 |
| The version string may have room for an image result | `player-device/0.11.0 r1000001 f1000002` is 38 of its 40 characters |
| "The firmware undoes every failure of the first boot" | Not a hang before systemd opens the watchdog (3.4) |
| An image key cannot escape the key set's limits, because the roots need two roots | An image also brings the launcher and the installer. Whoever can sign one image owns every device that installs it, whatever `roots.json` says. This is why I6 is stronger now (3.5) |
| Install when the device's image is older than the one named | That can never pin a device back (B11). The rule is "differs from" (section 9) |
| Nothing about who builds a production image | CI builds images for the test environment only. Every production card needs a production image from its first flash (section 11, piece 10) |

### 2.5 How the recommendations were checked

The recommendations were to be checked by Fable 5.2 before Michael saw them. It was not available on 26 December (its usage limit), so **no Fable review stands behind this page**. A separate Opus 5.6 agent, given the draft and the code, checked them read-only instead. It agreed on I1, I2, I4, I5, I8, I11 and N1 to N3, and it changed I3 (272 MiB, not 256), I6, I7, I9, I10, I12 and I13. For I6 it offered two options: accept the leaked image key as a residual, or have one root sign every production image. Recommending the second was the author's step after that check.

Michael then reviewed this page on pull request 361 and found seven faults in the recovery and update-order rules: a judge that never starts, a release and an image that wait for each other, two upgrade paths that stay closed, a key set nobody names, a pin back across a change of roots, a good image lost to a network outage, and two test limits. Each was checked against the code, was right, and is corrected in 3.3, 3.4, 3.5, 7, 9 and 12. None of the corrections changes an answer in 2.1.

### 2.6 The questions as they were asked on 16 December

Kept as written, for the record. **2.1 is what stands.**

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
| I12 | New and changed residuals | Section 10 lists them: the commit's write of `autoboot.txt` under a power cut, a fault that shows only after the commit, the bootloader version the image never updates, the installer running as root, and a supervisor that was taken over choosing among signed images. RES-106 and RES-109 change their wording | **Your call.** Each needs an owner, a date and your acceptance or a fix before any of this is built |
| I13 | Does an image update ever touch the bootloader EEPROM? | (a) No. README section 13 stands: a person changes the bootloader on purpose. (b) Use the Pi 5's A/B EEPROM updates too | **(a).** The image update needs no bootloader change if the bootloader on the card already supports `tryboot_a_b`, which bench test B1 checks. The installer refuses to start a trial when the device tree does not show the `tryboot` and `partition` properties (section 3.3) |

## 3. The design

### 3.1 The layout (I3, I4)

Modelled on rpi-image-gen's `image-rota` layout (layer `image/gpt/ab_userdata`, version 6.3.0 at the pinned commit `d2d5705`, read for this page), with our data partition kept as it is:

| # | GPT label | Type | Size (I3) | Mounted at | Holds |
|---|---|---|---|---|---|
| 1 | `bootconfig`, FAT label `BOOT` | vfat | 64 MiB | `/boot/config`, read-only but for the commit | `autoboot.txt` and the installer's `tinnox-setup.txt` (section 3.6) |
| 2 | `boot_a` | vfat | 272 MiB | `/boot/firmware` when slot A runs | Kernel, initramfs, device tree, `config.txt`, `cmdline.txt` |
| 3 | `boot_b` | vfat | 272 MiB | The same for slot B | The same |
| 4 | `system_a` | ext4 | 4 GiB | `/` under `overlayroot` when slot A runs | Today's root partition |
| 5 | `system_b` | ext4 | 4 GiB | The same for slot B | The same |
| 6 | `DATA` | ext4 | the rest | `/data` | As today: the release design's `releases/`, `update/` and `player/`, the journal, the clock, the kiosk's home, the test build's SSH keys, and a new root-owned `image/` (section 3.3) |

- **Why 4 GiB.** A system slot is about 2.8 times today's measured content (1,439 MiB) and about four times what CMS-164 expects. What is left for media, after ext4's reserve, the player's own 1.25 GiB reserve and 0.7 GiB for a download:

  | Built-in storage | 6 GiB slots | **4 GiB slots** | 3 GiB slots |
  |---|---|---|---|
  | 32 GB (29.1 GiB assumed) | 13.7 GiB | **17.5 GiB** | 19.4 GiB |
  | 16 GB (14.6 GiB assumed) | none | **3.8 GiB** | 5.7 GiB |

  The usable size of a real CM5's storage is **unverified**. 32 GB is the smallest size the layout is tried on. A 16 GB device would work and hold little.
- **Why 272 MiB.** The Pi 5's bootloader read a FAT32 volume with fewer than 65,525 clusters as FAT16 on a GPT disk, until its version of 16 November 2026. 256 MiB with 4 KiB clusters has 65,404, which is too few. 272 MiB (`-F 32 -s 8`) has about 69,490. Partition 1 keeps 512-byte clusters (`-F 32 -s 1`, 129,022); with 4 KiB it would have 16,348. The build refuses any of the three FAT volumes with fewer than 65,525.
- **Loose files, not `boot.img`.** With its ramdisk option, rpi-image-gen puts a `boot.img` inside each boot slot. We keep loose files, as today. `boot.img` comes with secure boot, if that is ever chosen (N1).
- **The partition table's write protection stays off, or `/data` is given its full size first.** rpi-image-gen protects the first 8 MiB of built-in storage by default (`ptable_protect`). That would stop `/data` from growing at the first boot. Settled on the CM5 (piece 11).
- **`autoboot.txt`** on partition 1, as rpi-image-gen writes it and Raspberry Pi's documentation gives it: `[all]`, `tryboot_a_b=1`, `boot_partition=2`, `[tryboot]`, `boot_partition=3`. The firmware boots the partition it names. With the one-shot `tryboot` flag set it boots the `[tryboot]` one, and the flag is cleared before the firmware starts, so any reset returns to the normal partition.
- **`root=`.** Both boot slots carry the same `cmdline.txt` with `root=/dev/disk/by-slot/active/system`. rpi-image-gen's `rpi-ab-slot-mapper` layer makes those links in udev and in the initramfs from the GPT labels, and reboots at once if the link is not a block device. Filesystem UUIDs are the same in both slots by design, so nothing may mount by UUID. Today's `root=PARTUUID=` and the three `/etc/fstab` lines change accordingly.
- **overlayroot over the slot (I4).** It runs in `init-bottom`, after the slot mapper (`local-premount`), so it should overlay whatever the initramfs mounted as the root (**unverified**: bench test B2). `/data` stays outside the overlay (`recurse=0`).
- **Partition 1 is mounted read-only** and remounted read-write only for the commit's one write (3.4).
- **The bootloader, set by a person on every board before it ships (I13).** Its version must be of **29 November 2026 or later**: that covers the FAT fix and the `BOOT_WATCHDOG_TIMEOUT` fixes of 16 November, and the change of 29 November to how a signed `boot.img` is tried (needed only with N1). `PARTITION_WALK=1` is written explicitly: it is on by default since 13 August 2025. Whether to set `BOOT_WATCHDOG_TIMEOUT` is decided with B5's results. The person records the version and the settings with the board. No image ever changes them. The bench Pi still has the bootloader of 11 May 2026 (README 13): when it is changed, the 20 power cuts of T2 are run again, because that version was their baseline.
- `PARTITION_WALK` makes the bootloader search the next bootable partitions when the one asked for is not bootable and has no valid `autoboot.txt`. It is what is left if partition 1 is damaged (3.4).

### 3.2 What an image is (I5, I6)

An **image** is one signed directory on the file host (U4), `<base>/player-image-linux/<sequence>/`:

| File | What |
|---|---|
| `image.json` | Two lines, as the release design's `release.json` (3.2): the envelope with at most four Ed25519 signatures, then the manifest. The signed message is `tinnox-player-image-v1`, a line feed, then line 2, so it can never be taken for a release or a key set. **Line 2 is at most 3,022 bytes**: a YubiKey signs at most 3,045, and the prefix takes 23 |
| `boot.img.zst`, `system.img.zst` | The two slot images, compressed. The names say nothing about the file system inside (2.2) |

| Manifest field | Rule on the device |
|---|---|
| `formatVersion` | A number. An installer refuses one it does not know |
| `critical` | The names of the fields an installer must understand. It refuses an image that lists one it does not know, and ignores any other unknown field. So a later rule can be added without a new format |
| `product` | `player-image-linux` |
| `kind` | What the build is: `field`, `field-touch`, `test` and so on, from a closed list. Must equal the running image's. So a test image (SSH, sudo) is never installed on a field device, whatever signed it, and a touch kiosk never turns into an ordinary player or back. Changing a device's kind is a reflash |
| `boards` | The board types the image starts on (Pi 5, CM5). Must include this one |
| `environment` | The API origin the image's factory release and launcher are built for. Must equal the running one's |
| `sequence`, `minSequence` | As for releases, on a floor of their own (3.3) |
| `files` | For each slot image: the compression, the compressed size and SHA-256 (checked at download), the raw size and SHA-256 (checked as it is written, then again by reading the partition back) |
| `nodeVersion`, `launcherProtocols`, `imageFeatures`, `stateLevels` | What the image runs (section 7). The installer refuses an image that cannot run the current release, or that drops a feature the running image has |
| `rootsSha256` | The SHA-256 of the image's `/opt/tinnox/trust/roots.json`. When it differs from the running image's, the manifest must carry signatures of a threshold of the running roots too (3.5) |
| `bootloaderMin` | Optional: the lowest bootloader date the image needs. The installer refuses an image the device's bootloader is older than. It reads the date from the device tree (**unverified**: B1) |

The build makes both slot images as it makes the whole image today. rpi-image-gen's A/B layer already packs `system.sparse` and `boot.sparse` into an `<image>.update.tar.zst` "for OTA" (its `postimage05-pack-update` hook, read at `d2d5705`). That bundle is unsigned and carries only rpi-image-gen's checksums. Ours replaces it, signed by the release tool.

### 3.3 Install: download, write, verify, request (I13)

| # | Who | Step |
|---|---|---|
| G1 | Supervisor | Decides that the image goes next, not a release (section 7), and downloads `image.json` and the two files through the fetcher into `/data/update/image-download/`, with `Range`, the same bounds and retries as a release (release design 5.2). The fetcher has no size limit (release design 15.4). It verifies the signature first, then each compressed file's hash. Free space: about 0.7 GB today, on top of the release design's 256 MiB; less after CMS-164 |
| G2 | Supervisor | Writes `/data/update/image-request.json`: the image's sequence and manifest hash. Nothing else |
| G3 | Installer (root, one-shot unit started by a path unit, like the web window's root helpers in README 20.4) | Reads the request. **Trusts nothing the supervisor wrote**: it verifies `image.json` itself, against the roots in its own image and the newest key set it can verify, then every rule of 3.2, the image floor and the bad list, all in `/data/image/` (root's, 0700). **The newest key set it has verified is kept there too**, because the copy in `/data/update/` belongs to the supervisor's user, who could put an older one back (RES-106) |
| G4 | Installer | Streams each file from the download directory (opened `O_NOFOLLOW`), decompresses it, hashes the raw bytes and writes them to the **other** slot's partition (`/dev/disk/by-slot/other/{boot,system}`), at a limited rate and under `ionice` so playback keeps the card (**unverified**: B15). Then `fsync`, and read back **that partition only, past the page cache** (a direct read, `dd iflag=direct`, into the installer's hash) at the same limited rate, and compare the hash with the manifest. Dropping the whole device's page cache would do it too, and would make the playing page read everything from the card again. A mismatch marks nothing bad: it is the card or the download, and the next night tries again |
| G5 | Installer | Mounts the new system slot read-only and compares `/opt/tinnox/trust/roots.json` with `rootsSha256`, and `/opt/tinnox/BUILD-INFO` with the manifest's sequence. Unmounts it |
| G6 | Installer | Writes `/data/image/pending.json` (the slot, the sequence, the manifest hash, the state level and the current release) with the state file's write discipline, and reports `staged` |
| G7 | Supervisor, in the window | When an image is staged and is still what goes next (section 7), no trial is running, and the 20-hour spacing allows (release design 5.3, shared with releases): it hard-links its state file to `state.json.before-image` (the registration baseline of 7.1) and writes `image-switch.json` |
| G8 | Installer | Checks `pending.json` and the slot once more, checks that `/proc/device-tree/chosen/bootloader/tryboot` and `.../partition` exist (proof that the bootloader speaks `tryboot`), records the attempt in `/data/image/`, then `reboot '0 tryboot'` |

- The installer (N3) is a single Node bundle on the image's own Node, like the launcher, with no npm package in it. Its unit has no network, reaches no block device but the slot partitions and partition 1, and has a memory limit. It has no `vcgencmd`: the field build will not carry it (CMS-164). It reuses the release design's frozen verifier (piece 1) for the envelope and key sets. It runs as root because it writes block devices. Like the launcher it is replaced with every image, but the image that installs the next image is always the **old** one. So its reading of `image.json` follows the launcher's rule: what it reads is frozen per format version.
- Writing the other slot changes nothing the running system reads. A power cut anywhere in G1 to G7 leaves the running slot and `autoboot.txt` as they were. The next run starts G4 again from the beginning, because a slot half written is never named anywhere.

### 3.4 The trial and the commit (I8)

| # | Who | Step |
|---|---|---|
| J1 | Firmware | Boots the `[tryboot]` partition, and clears the flag before it starts the kernel |
| J2 | The rollback deadline (a unit of its own in the **new** image) | Armed as one of systemd's first units on a trial boot. At 200 s from the kernel's start it restarts the device, unless `autoboot.txt` names this slot by then. It needs neither the judge nor anything the judge needs (below) |
| J2b | Judge (root, in the **new** image, runs only when the device tree says `tryboot` = 1 and the booted partition is the one `pending.json` names) | Starts a 180 s deadline from the kernel's start |
| J3 | The launcher of the new image | Starts the current release, as at any boot. This is not a release trial |
| J4 | Judge | Waits for: every unit of a fixed list active (the supervisor, the fetcher, the compositor, the browser, `nftables`, the data directories); the supervisor's own judgement of the release trial's rules 1 to 3 against `state.json.before-image` (a read-only local answer the release must provide, rule by rule, so that the judge can see which one is missing: the order rule of section 7) |
| J5a | Judge, healthy, never later than 180 s | Remounts partition 1 read-write, overwrites `autoboot.txt` with the two partition numbers swapped, `fsync`, remounts read-only. That is the commit, and only it ends the rollback deadline. Then marks the image confirmed in `/data/image/` (the floor rises) and reports `confirmed` |
| J5b | Judge: a unit, rule 1 or rule 2 is missing at 180 s, or rule 3 failed for certain | Records `failed` in `/data/image/` and runs `systemctl reboot`. The firmware boots the old slot. The old image's installer sees the failure at its next start and marks the image bad (as U8: bad for good, once the old slot has shown the device is healthy) |
| J5c | Judge: only the network evidence of rule 3 is missing at 180 s | Records `inconclusive` and runs `systemctl reboot`. The old installer counts a **deferral**, never a bad mark, and the image comes again under the release design's policy (7.2: one night each, and after ten it rests until the pointer names another). This is the release trial's own rule (`trial.ts`). An image that breaks the network by itself looks the same from here, so it too ends at rest, not committed, and staff see the deferrals (I10) |
| J6 | Anything else | A kernel that does not boot, a panic (`panic=10`), a hang (the hardware watchdog), a power cut: the next boot is the old slot, because the flag was one-shot. The old installer finds a trial in `pending.json` with no result, and counts a deferral, as release design 7.2 does for a cut |

- **Something must restart the device.** The firmware returns to the old slot at the next start; it does not cause that start. `panic=10` covers a panic, and the 15 s watchdog covers a hang once systemd has opened it (README 16.3). A kernel or initramfs that hangs **before** that would stay black until somebody cuts the power. `kernel_watchdog_timeout` in `config.txt` closes this: the firmware starts the hardware watchdog before it starts the kernel, and sets the kernel's `watchdog.open_timeout`, without which the kernel would feed the watchdog by itself for as long as nothing opens it. It is part of the first A/B image, with a build guard, and CMS-164's list of reviewed `config.txt` lines takes it then. The value, and that systemd takes the watchdog over cleanly, are **unverified**: bench test B18.
- **A judge that never starts.** With systemd healthy, nothing above restarts the device: systemd goes on feeding the hardware watchdog, whatever became of the judge. A judge that cannot run, dies, or waits for a unit that never comes would leave an unconfirmed slot running until the next power cut. So the rollback deadline (J2) is a unit apart. Its rules:
  - It has `DefaultDependencies=no`, is wanted by `sysinit.target`, and is not stopped when systemd changes to its emergency target. It needs nothing of `/data`, the network, the player or the judge. It reads one thing, the device tree's `tryboot` value, and does nothing on an ordinary boot.
  - At 200 s from the kernel's start (the judge's 180 and 20 more) it reads `autoboot.txt`. If the file names the slot that is running, the commit was made and it ends. Otherwise it runs `systemctl reboot --force`, which waits for no unit, with the hardware watchdog behind it (`RebootWatchdogSec`, README 16.3). The judge does not cancel it by a message that could be lost or sent too early: the commit on partition 1 is the only thing that counts.
  - If `/data` is mounted, it first writes `no_verdict` to `/data/image/`, for at most 2 s. The old installer treats that as `failed`: an image whose judge gives no verdict is a bad image. Without the record it is a deferral, as after a power cut.
  - 200 s, then a restart of about 46 s, fits the 5 minutes of I9 on paper. **Unverified**: B6 measures it, on the Pi 5 and on the CM5.
- **What the firmware guarantees.** Raspberry Pi's documentation: the flag is "a one-shot flag", and "since the flag is cleared before starting the firmware, a crash or reset will cause the original `config.txt` file to be loaded on the next reboot". That the flag is also gone after a power cut is not stated in so many words. It is implied: the documentation says the Pi 4 Model B revisions 1.0 and 1.1 lose the flag when they reset the power supply, so it is kept in the EEPROM on those only. For the Pi 5 it describes a "reset-safe register" for the similar one-time `boot_order` setting ("As with `tryboot`"). **Unverified**: bench test B4.
- **The commit is one small write to FAT.** If power is cut while the commit writes `autoboot.txt`, the file can be left whole and old, whole and new, or damaged. A damaged `autoboot.txt` leads, by the documentation, to `PARTITION_WALK`, which boots the first bootable partition, slot A, whichever that is. Each slot is a whole image that can run the current `/data` (section 7), so the device still plays. But it may then run the old image while `/data/image/` says the new one was confirmed. The judge's records let the next boot notice and say so. **Unverified**: bench test B9. To make the window small, the file is kept at a fixed length, so that the write changes one data sector and the directory entry's time.
- **After the commit**, the other slot still holds the image before. Staff can pin a display back to it (I7). There is no automatic rollback after the commit (I8, I12).

### 3.5 The keys (I6)

- **One more key record**, not one more chain. A key set (release design 3.3) gets a record for an image key: products `["player-image-linux"]`, its environments, its range of sequences. It is held in AWS KMS like the production release key (release design section 16), signs only `tinnox-player-image-v1` messages, and every signing run needs Michael's approval. The release key's record does not list the image product, so a leaked release key cannot sign an image. A key set's `minSequence` is one number for every product, so it is never used to withdraw an image; the image manifest's own `minSequence` is.
- **One YubiKey on every production image.** An image brings the launcher, the installer and the root keys, so whoever can get one image installed owns the device for good. A key in KMS can be used by whoever takes over the account or the workflow. So when the running image's `environment` is production, the installer also requires **one valid signature over the same line 2 by a root of the running image**. A person holds a YubiKey and signs each production image after reading what it is. Test images need the image key only.
- **The roots move only with the roots' consent.** When `rootsSha256` differs from the running image's, the installer requires signatures from a threshold of the **running** image's roots: two of the three YubiKeys (U2). G5 checks that the slot holds what the manifest says. An envelope holds four signatures, so the image key and two roots fit.
- **There is no pin back across a change of roots.** Once an image with new roots is committed, the image before it is itself a change of roots: it brings the old ones back, and its envelope carries no signature of the roots that now run. G3 refuses it, and that is right, because roots are changed for a reason. To undo such an image, staff publish a **forward** one: the old content, the new roots, a higher sequence, signed as any image. The automatic return before the commit is another matter: nothing is installed then, the old slot simply starts (section 7 has what its key set needs).
- **What this gives that nothing gives today.** Roots can be replaced without a visit, on cards with the A/B layout: two old roots sign the one image that brings the new ones in. Two leaked roots stop being "a new image, by hand" (release design 4) for as long as one honest threshold remains.
- **The factory release** is still unsigned inside the image (U1), but the image that brings it is signed. So RES-109's remote path is closed. Its physical one, a card in a writer, is not.

### 3.6 Pairing, `/data`, the device credential, and the setup file

- **`/data` is the same partition before and after**, never written by the installer. The device token, the media, the selection, the marks and the journal survive an image switch as they survive a reboot. The machine identity is derived from the board's serial number (README 16.2), so it is the same in both slots.
- **State levels.** The new image's launcher, fetcher and units read and write files on `/data` too. A rollback to the old slot after the new one wrote them is the release design's 7.3 danger, one level down. So the same two-step rule applies to every file an image writes on `/data`. The new image may write only what the old image reads (section 7), and a CI test pins a fingerprint of those formats, as 7.3 does for the supervisor's.
- **The setup file moves to partition 1.** Today `tinnox-setup.txt` (Wi-Fi, name, time zone, window) is on the one `BOOT` volume. With two boot slots it would be replaced by every image. Partition 1 keeps the FAT label `BOOT` and is the volume a Mac shows when an installer inserts the card, so the installer's steps (README section 18) keep their wording. **Unverified**: which of several FAT partitions macOS mounts and shows first (B16).

## 4. Moving the cards that exist

- **No layout change happens in the field.** Today's card is MBR with three partitions, and `/data` fills the card to its end. Making room for two more slots would mean shrinking ext4 offline (`resize2fs` cannot shrink a mounted file system) in an initramfs, then rewriting the partition table, on a device nobody watches. A power cut during the shrink loses `/data` and can leave no bootable root. That is worse than a reflash, which at least is done by a person who sees the result. Rejected.
- **So a card on today's layout is flashed once more, by hand, and pairs again** (I11). On 26 December 2026 that is one card, the bench Pi 5. A supervised pilot that starts earlier adds its own cards to it. Nothing unattended is flashed before (I1).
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

### 5.1 (a) The firmware's `tryboot` with our own installer: chosen (I2)

What it gives: at any restart before the commit, the firmware returns to the old slot, and no software of ours can get that wrong. That covers what the release design cannot reach: a wrong `cmdline.txt`, a kernel or initramfs that does not boot, a unit that hangs the boot. What must make the restart happen is in 3.4. It is Raspberry Pi's documented way ("a native bootloader and firmware capability"), and rpi-image-gen ships the layout, the slot links and the `autoboot.txt`. Raspberry Pi's own Connect A/B update is built on the same layout and tool, so it is the vendor's path on the Pi 4 and 5. What is ours: the installer (G3 to G8), the judge (J2 to J5) and the image format. That is about the size of the launcher, reusing its verifier. The risks are the commit's FAT write (3.4) and our having to write the installer at all.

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

A package-level update (`apt` inside `overlayroot-chroot`) is neither atomic nor reversible, and leaves each device a little different. The Pi 5's secure boot (a signed `boot.img`, with the key's hash burned into one-time-programmable memory, which cannot be undone) would close the physical path to `cmdline.txt` (README 16.12). It is a separate and irreversible decision, and it is not needed for remote updates (N1).

## 6. Threats this changes

Threat T18 of `docs/security/threat-model.md` grows from "releases" to "releases and images". What is new:

| Threat | Answer | What remains |
|---|---|---|
| A forged or altered image | Signature over the manifest; compressed and raw hashes; the partition read back (G4); the roots and sequence read from the written slot (G5) | On production, the image key together with one YubiKey. On test devices, the image key alone |
| A test image on a field device | `kind` inside the signed bytes, compared with the running image (3.2) | None found |
| The roots replaced by an image | The running roots' threshold signature (3.5) | Two leaked roots, as today |
| A leaked image key takes devices over by an image that leaves `roots.json` alone (it brings its own launcher and installer) | One root signature on every production image (I6) | Test devices |
| An image that does not boot or is unhealthy | The firmware's one-shot flag, the two watchdogs, the judge, and the rollback deadline that does not need the judge (3.4) | A fault that shows only after the commit: a visit (I12) |
| A supervisor that was taken over | It can withhold images and choose among signed images above the floor. It cannot lower the image floor, mark anything bad, write a slot or write `autoboot.txt`, which are root's (`/data/image/`, partition 1) | The choice among signed images: RES-106, widened (I12) |
| The installer, as root, reads files a non-root user wrote | It opens them `O_NOFOLLOW` and verifies them itself. What it writes is what it hashed, and it reads the partition back | A fault in its parser is a root fault: the reason it reuses the frozen verifier and reads nothing before a signature has passed |
| Root on the device | Today root can write the root partition's block device, so a persistent compromise is already possible (RES-109's "whoever can write the card's root partition"). With A/B it can also write the other slot and commit it | Unchanged in kind |

## 7. Compatibility between an image and what is on `/data`

The release design's rule (7.3) is extended one level down. An image switch, and a rollback from it, must never strand the device.

- **The current release must run on both images.** The installer refuses an image whose Node is older than the current release's `requires.node`, whose launcher protocols do not include its `requires.launcher`, or whose features do not include every feature the running image has (`imageFeatures` never shrink).
- **The image's own files on `/data`** (the launcher's selection and marks, the fetcher's state if any, the journal's place, the setup's `window.json`) follow the two-step rule: a new format is first read, one image later written.
- **The key set across a change of roots.** After an image brings new roots, the next key set in `/data/update/keyset.json` is signed by them. A device whose old slot starts again, by a failed trial or a damaged `autoboot.txt`, cannot verify that key set and may then refuse the current release. So for as long as any device may start an image with the old roots, each new key set carries both thresholds: two old roots and two new, the four signatures an envelope holds. Piece 1 builds and tests this. A later pin to the old image is refused (3.5).
- **One thing goes next, chosen before anything is staged.** A release and an image never wait for each other. At each pointer answer, and again after each confirmation, the supervisor takes the signed release the pointer names (the target) and decides:

  | The target release | What goes next |
  |---|---|
  | Is not running, and this device can run it as it is | **The release.** Its image waits |
  | Is not running, and needs a Node, a launcher or a feature that the image it names brings | **The image.** The release waits (section 9) |
  | Is running already, and names another image than the one running | **The image.** Its entry is read from the running release's own verified `release.json` |
  | Is bad or at rest, or needs an image that is, or that does not bring what is missing | Nothing, until staff name another target. It is reported |

  Only what goes next may be switched to. Something staged earlier that is no longer next stays on the disk or in the slot, blocks nothing, and is used if its turn comes. One switch per window, with the 20-hour spacing shared (release design 5.3; the 30-minute retry of its 13.4 stays). So a release with its image takes two nights, in either order. Today's code returns `already_current` before it reads anything of the target (`download.ts:775`), which would hide the image of a running release: piece 5 changes that.
- **The order rule** (release design 17.9). The judge needs a read-only local answer from the running release (J4). An image is offered (I7) only to displays whose confirmed release provides that answer, and the image declares the need as a feature the release must have. The image design must name that answer precisely before piece 3 below is built.

## 8. The update window and black time (UPD-02, I9)

| Phase | Screen | Estimate |
|---|---|---|
| G1 to G6: download, write, verify | Playing; the card is shared with playback | Download about 20 minutes at 512 KiB/s for today's 596 MiB, half of that if CMS-164 reaches its aim. Writing up to 4.3 GiB raw at a limited rate: minutes (**unverified**, B15) |
| G8 to J3: reboot into the new slot | Black | T2 on 9 December 2026 measured 44 to 46 s from power to the playing page. A reboot adds the time to stop the services: **unverified**, B7 |
| J4 to J5a | Content | Under 180 s; the release design measured 43 s for a release trial on the bench (12) |
| A failed image (J5b) | Content or a broken page, then black again | Up to 180 s, or 200 s when the judge gives no verdict, then a second reboot: 4.5 to 5 minutes in all |

- **The limits (I9), for a system update only:** 90 s of black when it succeeds, and content again within 5 minutes when it fails, always inside the night window. B7 and B8 measure both, and the numbers are then corrected in `docs/acceptance-tests.md` (UPD-02). A player update keeps its 30 s.
- A switch happens only inside the window (release design 5.3), shares its 20-hour spacing with releases, and holds around 03:30 like a release switch (13.1).
- The MVP spec asked for "health-checked within 2 minutes". An image is judged within 180 s of the kernel's start (I8), so the spec and UPD-03 now give a system update that health limit of its own. It is not the 5 minutes of I9, which count until the old system plays again.

## 9. The server side: channels, pinning and audit (I7, I10)

**Decided (I7): the release names the image.** A release's signed manifest gains an optional field `images`, with one entry per kind of device: `{"field": {sequence, manifestSha256}, "field-touch": {...}}`. The launcher, frozen, drops it as an unknown field (release design 17.2 did the same with `imageFeatures`). The supervisor reads it from the verified bytes, as it reads `imageFeatures`, and takes the entry of its own kind. No entry means no change. Staff move images by moving releases: `channel-move` and `display-pin` work unchanged.

- **When a device installs:** when its running image **differs** from the one named for its kind, and the named one is not under the image floor and not on the bad list. "Older than" would make pinning back impossible.
- **A release that needs the new image must not hide it.** Today one refusal covers two questions, whether the release is genuine and allowed, and whether this device can run it. They are asked apart:
  1. **Is it a valid target?** The signature and the key's limits, the product and environment, the pointer's sequence and hash, the floor, the bad list, a well-formed list of needs, and the state levels. Any failure is a refusal, and its image is not looked at.
  2. **Can this device run it now?** The Node (`requires.node`), the launcher's protocol (`requires.launcher`) and the image features. If something is missing, and the image named for this kind says in its own manifest that it brings it (3.2), the image goes first and the release on a later night. If it does not bring it, the release is refused as today.

  In today's code the Node and the launcher are refused inside `verifyRelease` (`release.ts:666`, `requires_unmet`), and a missing feature in the decide step before the state levels are looked at (`download.ts:306-314`, `image_feature`). Both move to the second question, after the state levels. A list of features that is malformed stays a refusal of the first.
- **The launcher's protocol is read from the image, not from the supervisor's bundle.** After an image switch the **old** release's supervisor runs under the **new** launcher. It would go on comparing with the number in its own bundle (`LAUNCHER_PROTOCOL`, 1) and refuse for ever the release that needs 2. So the image states the protocols its launcher speaks in a root-owned file beside `image-features`, and the supervisor reads it there, as it reads the features. The first release on an A/B card must already do this.
- **The naming release carries the key set version of everything it names.** A device syncs its key set to the version the pointer gives, which is the higher of the channel's and the release's own (0018, `sec.player_update_target`); it knows nothing of the image's. So `release-publish --keyset-version` for a release that names images is at least the highest version that the release's own key **and every named image's key** need. The release tool works it out from the files it signs and prints it with the publish command. As the staff tool reads no manifest, this is a step of the release order (release design 14.2), not a check.
- **Recording an image:** `release-publish --product player-image-linux` writes a `player_release` row. The table's `product` check (`^[a-z0-9][a-z0-9-]{0,63}$`, 0018), the contract's `PLAYER_UPDATE_PRODUCT` (a pattern, not one name) and the tool's `product()` (at most 31 characters; this name has 18) already take it, and the audit action is the existing `player_release.publish`. The tool reads no manifest, so "a release names only an image already recorded and on the file host" is a step of the release order (release design 14.2), not a check. A check that fetches the manifest is the same later improvement 14.2 names.
- **Pinning an image back:** pin the display to a release that names the older image. An older image above the image floor installs like a newer one, into the other slot, unless the roots changed in between (3.5).
- **No migration, no grant, no new route** for choosing an image. The image's files are fetched from the file host's public paths, like a release's.

**Not chosen: images with channels of their own (I7 (b)).** `display_update` would need a row per display and product (its primary key is `display_id` today): a migration, a new or changed `sec.player_update_target` caller, a new route (the pointer's answer never grows), and the staff tool's display commands taking a product. It can be added later if staff need to move images apart from releases.

**What a device reports (I10).** Heartbeat version 3 comes forward from phase 4 of the build plan. It carries the running image (kind and sequence) and the last image result (installed, rolled back, refused, with a reason from a closed list) as fields of their own. Temperature and throttling can follow. It changes the player contract and needs a migration, agreed in principle and reviewed under AGENTS.md section 4 when it is written. No unattended site starts without it: a rollback nobody hears of is how a fleet drifts.

**Audit.** Staff actions keep their audit rows (`player_release.publish`, `player_channel.move`, `player_update.pin`). The device's results are telemetry, not audit rows, as for releases. Only the alert's claim (`player_update.alert`) is audited.

## 10. Residuals: what changes and what is new (I12)

**Nothing here is accepted, and nothing is written into `docs/security/controls.json`.** Michael's answer (I12): each one comes to Michael in plain words, with its test result, before the part that causes it is merged.

| Residual | Change | Asked before the merge of |
|---|---|---|
| RES-106 (the launcher as the supervisor's user) | Unchanged on an A/B device, but its fix becomes deliverable: U11 (b), the launcher as a user of its own, can ship in an image. Widened in one place: a supervisor that was taken over can also choose among signed images above the image floor, and withhold one | Piece 5 |
| RES-109 (the factory release trusted by its place) | Narrowed: the place can now be changed remotely only by a signed image. The physical path stays | Piece 3 |
| Test limits on an image with a development root (ended 20 December 2026) | Gone for field images, A/B or not: since 20 December 2026 a field build refuses any development root, so the launcher refuses the test limits there | Nothing to ask |
| New: the commit's write | A power cut while `autoboot.txt` is rewritten may leave it damaged. The documented fallback then boots slot A, which may be the older image (3.4) | Piece 4 |
| New: a fault after the commit | A fault that shows only on a later boot (a date, a full disk, the second boot's timing) is not caught by `tryboot`. A boot loop after the commit needs a visit. I8 (b) narrows it at a price | Piece 4 |
| New: the bootloader | The image never updates the bootloader (I13). A board that ships with an older version than 3.1 asks for, or without `PARTITION_WALK`, has less protection, and only the person's record shows it. A fault found later in the bootloader itself needs a visit | Piece 6 |
| New: the installer is root | It reads files written by the supervisor's user and writes block devices | Piece 3 |
| New: the image key | On production, the image key together with one YubiKey can take over every device for good. On test devices the image key alone can (3.5) | Piece 3 |
| New: a hang before systemd | Covered by `kernel_watchdog_timeout` if B18 passes. What stays is a hang of the bootloader or the firmware itself, before that line is read (3.4) | Piece 6 |

## 11. Build breakdown

Paths that do not exist are proposals. Pieces 1 to 5 need no card, and can be built and tested on a laptop and in containers. The order follows the release design's: the frozen parts first, with a second review on Fable.

| # | Piece | Where | Care | Build | Card |
|---|---|---|---|---|---|
| 1 | Image format: the envelope with the new prefix, the manifest's fields and rules (3.2), the key record for images, one root's signature on a production image and the roots' threshold for a change of roots (3.5), the key set with both thresholds across that change (section 7). Reuses the release design's verifier | `apps/player-supervisor/src/update/image.ts`, beside `release.ts` | **Hardest.** What the old installer reads is frozen per format version | Fable, high | No |
| 2 | Release tool: `image build`, `image sign` (KMS, then a YubiKey for production), a refusal of a line 2 over 3,022 bytes, the key set version a naming release must carry (section 9), checks that the slot images hold what the manifest says. `ci.sh` packages and publishes the two slot images | `scripts/player-release/`, `infra/player-image/ci.sh` | Ordinary | Opus | No |
| 3 | The installer: G3 to G8, the image floor and bad list in `/data/image/`, the deferral count and the three results `failed`, `inconclusive` and `no_verdict` (3.4), the direct read back, the bootloader check, its own copy of the key set, its unit's limits (N3) | `apps/player-supervisor/src/image-installer/` | **Hard.** Root, block devices. Tests against loop devices in a container, and a recorded-operations crash test as release design section 10 | Fable | No |
| 4 | The judge: J2b to J5c, the commit at a fixed length, the read-only answer it asks of the release, rule by rule. **Apart from it, the rollback deadline (J2)**, which shares no code or unit with the judge | `apps/player-supervisor/src/image-judge/`, and the supervisor's route | Hard: what saves the visit | Fable | No |
| 5 | Supervisor: the `images` field of a release (I7); the two questions asked apart, and the launcher's protocol read from the image (section 9); what goes next (section 7), a running release's image included; the download, the request, the shared schedule (section 7), status and report (I10) | `apps/player-supervisor/src/update/` | Ordinary, many edge cases | Opus | No |
| 6 | The layout: GPT A/B from rpi-image-gen's `image-rota` and `rpi-ab-slot-mapper`, `/data` as the persistent partition, overlayroot over the active slot, `root=/dev/disk/by-slot/active/system`, the setup file on partition 1, `kernel_watchdog_timeout`, the cluster count of the three FAT volumes, the units for the installer, the judge and the rollback deadline, the file with the launcher's protocols, the build guards and inspection lines for all of it | `infra/player-image/recipe/` | **Hard.** Every guard of README 7, 16.9 and 19.7 that names a partition or `PARTUUID` moves | Opus, high | Yes |
| 7 | Server side: the release order's new step and the release tool's `images` field (section 9); the staff tool already takes the product. Heartbeat version 3 with the running image and the last result: the contract, its migration, the route, the alert and the portal (I10) | `scripts/player-release/`, `packages/contracts`, `apps/api`, `db/migrations`, `docs/linux-player-update-design.md` 14.2 | Hard: a player contract, and a migration under AGENTS.md section 4 | Opus, high | No |
| 8 | Documents: the README, the release design's "what never updates" and its table of keys (a root signs images too), T18, B19, the residuals Michael accepts, a runbook for signing an image, and the reflash steps of I11 | `docs/`, `infra/player-image/README.md` | Ordinary | Opus | No |
| 9 | Bench runs (section 12) | The bench Pi 5 | Hands-on | Sonnet collects the logs | Yes |
| 10 | A production image: CI builds images for the test environment only. This piece builds, signs and publishes one for production, with production's API origin, factory release and trust. Every production card needs it from its first flash, A/B or not | `infra/player-image/ci.sh`, the release workflow | Hard: trust | Opus, high | No |
| 11 | The CM5: the same layout on built-in storage of 32 GB or more; flashing it over USB; `ptable_protect`; the usable size; how an installer gives it Wi-Fi, since there is no card to put in a Mac; the bootloader's version and settings set and recorded | `infra/player-image/`, step 17 of the build plan | Hands-on. **The layout is final only after this** | Opus | Yes |

- **The card is CMS-196, and it took over CMS-95** (Michael, 26 December 2026). So this work also owns three things of that card: Chromium updates without a visit, which an image update delivers; the rule that no site nobody visits gets web pages before that (DEC-49 E, RES-128); and the fix for RES-105, which no piece above contains and which needs one of its own.
- **CMS-164 comes first or beside it.** The image size work changes the files piece 6 changes (`config.txt`, the partition template, the build guards) on today's three partitions. Piece 6 starts from its result. The A/B image needs these to stay in the field build: the `vfat`, `ext4`, `erofs`, `overlay` and `dm_mod` modules, `mount`, `dosfstools`, `e2fsprogs`, `zstd`, and udev's `by-partlabel` links.
- **Laptop tests**, as release design section 10: a table test per row of 3.3 and 3.4; every refusal of 3.2 (format, `critical`, kind, board, environment, a missing root signature, Node, features, roots, floor, bad list); the installer against a loop-device disk with the real GPT layout in a privileged container, with a recorded-operations crash test at each write; the judge's decisions and the choice of what goes next (section 7) as pure functions. Not simulated: the firmware, the card, the reboot.

## 12. Bench tests on the Pi

Each on the bench Pi 5 with a test build, then once with a field build (no login; results from the journal on `/data` read with the card in the Mac). Note `vcgencmd bootloader_version` before and after each run: no run may change it (README 13).

| # | Test | Pass |
|---|---|---|
| B1 | The bootloader. Read its version, and `printf "%d\n" "0x$(od /proc/device-tree/chosen/bootloader/tryboot -v -An -t x1 \| tr -d ' ')"` and the same for `partition`. `vcgencmd` is on the test build only. Find where the device tree gives the bootloader's date | The properties exist; partition is 2; the date is readable without `vcgencmd` |
| B2 | Flash the A/B image. Boot, pair, play | `/dev/disk/by-slot/active/{boot,system}` point at partitions 2 and 4; `/` is the overlay over `system_a`; `/data` is partition 6; the README's `pi-checks.sh` passes |
| B3 | Write the same image into slot B by hand, `sudo reboot '0 tryboot'`, then `sudo reboot` | First boot from partition 3, second from 2. Pairing kept both times |
| B4 | `reboot '0 tryboot'`, cut the power at the wall within 5 s of the screen going dark; 10 times | Every time the next boot is partition 2 |
| B5 | Slot B with a broken `cmdline.txt` (`root=` wrong), then `reboot '0 tryboot'` | Back on partition 2 after the initramfs gives up and `panic=10` restarts it. Measure the time. Decide `BOOT_WATCHDOG_TIMEOUT` (I13) |
| B6 | Four trial boots of slot B, systemd healthy in each: a unit that hangs the boot; the judge masked; a unit the judge waits for that never starts; a failed mount that ends in the emergency target | Each time partition 2 plays again **by itself**, within the 5 minutes of I9. The last three show the rollback deadline and not the judge. Then a healthy trial: committed, and not restarted at 200 s |
| B7 | A full update by the pointer: a release that names image 2 (I7), signed by the image key (and a YubiKey on the field build) | Download, write and verify in the background with the video playing smoothly. The switch inside the window. **Black time, stopwatch and journal: 90 s or less (I9).** Judge commits. Same token, no media fetched again |
| B8 | A failed image (the browser unit masked in it) | Back on the old slot with content within 5 minutes (I9), the image marked bad after the old slot's own check, the result reported (I10) |
| B9 | Power cuts by the smart plug (as on 11 December 2026): 5 during G4, 5 between G8 and J1, 5 during J4, 20 timed at the commit's write (J5a) | Every boot is a whole slot. The device plays after each. Every case where it runs the older image after a commit is recorded with what `/data/image/` says (I12) |
| B10 | A change that only an image can carry: Chromium's next version, or CMS-89's hook, onto a device on image 1 | `/proc/cmdline`, the units and the package versions are image 2's. No visit |
| B11 | Pin the display back to the release naming image 1 | Image 1 written into the other slot and confirmed |
| B12 | Offer a field device: a test image; a touch image; an image signed by the release key; an image signed by the image key without a YubiKey | All refused before anything is written |
| B13 | A change of roots, with throwaway roots on the test build: an image with a new root, signed by the image key and one root, then by two roots, with a key set of both thresholds published after it. Once with a failed trial, once committed. Then pin back to the old image as it was signed. Then a forward image with the old content and the new roots | Refused, then installed. After the failed trial the old image verifies the key set and plays. The pin back is **refused**. The forward image installs |
| B14 | A release and its image offered together, in both orders: a release this device can run, and one that needs its image. Then an image named by the release that is already running | **Both arrive in the end**, each time: one switch per window, 20 hours apart (shortened on the test build), never two on one night |
| B15 | Card writes and playback while a slot is written **and read back** (`pi-card-writes.sh`) | No dropped frames seen in either; the extra writes are about the image's raw size |
| B16 | Edit `tinnox-setup.txt` on the Mac, by the steps of README section 18 | The Mac shows partition 1 as `BOOT`; the device applies the file |
| B17 | The CM5 on built-in storage of 32 GB or more (piece 11) | B1 to B9 and B18 again, and `/data` fills the storage. Only then is the layout final |
| B18 | Slot B with a kernel or initramfs that hangs before systemd starts, with `kernel_watchdog_timeout` set, then a healthy start with it set | The device restarts by itself and is back on partition 2. The healthy start is not cut short, and systemd takes the watchdog over |
| B19 | The upgrade paths of section 9: a release that needs only a new feature; and launcher protocol 1, then an image whose launcher speaks 1 and 2, then a release that requires 2 | Image first, release on a later night, no refusal left behind |
| B20 | A device on key set 1. A release signed by a key of set 1 names an image whose key first appears in set 2; once through a channel, once through a pin | The device takes set 2, then verifies and installs the image |
| B21 | The network cut during J4 and back once the old slot runs | `inconclusive` and a deferral, no bad mark. The next window installs and commits the same image |

## 13. What this page relies on, and what is unverified

**Read for this page, 16 December 2026.** In the repository: the release design (sections 0 to 17), the README (sections 1 to 19 and 20's headings), the build plan's phase 4, the MVP spec, UPD-01 to UPD-07, `docs/security/controls.json` (RES-104, 106, 109, 110, 111), migration 0018, `STATUS.md` on `main`, the files PR 194 changes (by name). In primary sources:

- Raspberry Pi documentation, from its source (`github.com/raspberrypi/documentation`, `master`): `computers/config_txt/autoboot.adoc` (`autoboot.txt`, `boot_partition`, `tryboot_a_b`, the example A/B flow and its commit), `config_txt/boot.adoc` (`os_prefix`, `boot_ramdisk`), `config_txt/conditional.adoc` (the `[tryboot]` and `[boot_partition=N]` filters), `raspberry-pi/bootflow-eeprom.adoc` ("Fail-safe OS updates (`tryboot`)", the one-shot flag, "All Raspberry Pi models support `tryboot`"), `raspberry-pi/eeprom-bootloader.adoc` (`PARTITION`, `PARTITION_WALK`), `raspberry-pi/boot-eeprom.adoc` (A/B EEPROM updates, Pi 5 only), `services/connect/*.adoc` (Connect's A/B update and its artefacts).
- rpi-image-gen at the pinned commit `d2d5705bcb37284c4b08c0ce43c039b1f1004e25`: `image/gpt/ab_userdata/` (`image.adoc`, `image.yaml`, `genimage.cfg.in.ext4`, the hooks `preimage05-templates`, `postimage05-pack-update`, `deploy05-update`, `cmdline.d/50-slot`) and `layer/rpi/device/ab-slots.adoc` and `slot-mapper/bin/rpi-slot-tryboot`.
- RAUC's documentation (reference, integration, advanced, changes) and `packages.debian.org/trixie/rauc`; SWUpdate's documentation (signed images, bootloader interface, delta update, licensing) and `packages.debian.org/trixie/swupdate`; Mender's documentation (Raspberry Pi preparation, signing, delta, Debian family) and `mender.io/pricing`; the `systemd-sysupdate` and `sysupdate.d` man pages and `packages.debian.org/trixie/systemd`; snapd's `bootloader/piboot.go` and `piboot.md`. Several of these were read through summaries of long pages, not verbatim; the facts used above are the ones the summaries quoted.

**Read on 26 December 2026.** In the repository: the files 2.4 names, at `e2f46b89`, and CMS-164's plan and measurements on its own branch (not on `main`). In primary sources: the Pi 5 bootloader's release notes (`github.com/raspberrypi/rpi-eeprom`, `firmware-2712/release-notes.md`, to version 2026-12-15), `config_txt/boot.adoc` for `kernel_watchdog_timeout`, the Pi kernel's `bcm2712_defconfig`, `drivers/watchdog/` and `watchdog-parameters.rst` (rpi-6.18.y), and rpi-image-gen at the same commit for `boot.img`, `ptable_protect` and encryption. The cluster counts were computed.

**Not run.** Nothing was built, flashed or booted for this page.

| Relies on | Status |
|---|---|
| The `tryboot` flag is gone after a power cut, and not only after a reset | Implied by the documentation, not stated. **Unverified**: B4 |
| The bench Pi's bootloader (11 May 2026) supports `autoboot.txt` with `tryboot_a_b` | No minimum version is documented. **Unverified**: B1 |
| overlayroot works over a root the slot mapper chose | **Unverified**: B2 |
| A damaged `autoboot.txt` leads to `PARTITION_WALK` and boots slot A | Read in the documentation as the behaviour for a partition that "does not have a valid `autoboot.txt`"; for partition 1 itself, **unverified**: B9 |
| The black time of a system update, 90 s and 5 minutes (I9) | Estimates from T2's 44 to 46 s. **Unverified**: B7, B8 |
| CMS-164's sizes after trimming (about 1.0 GiB of root, 0.3 GB to download) | Simulated, not built |
| The rollback deadline starts whatever else fails under a healthy systemd, and the old slot plays within 5 minutes | Designed, not built. **Unverified**: B6 |
| `kernel_watchdog_timeout` catches a hang before systemd, and systemd takes the watchdog over | Read in the documentation. **Unverified**: B18 |
| The usable size of a CM5's built-in storage, and the bootloader version a new CM5 ships with | **Unverified**: piece 11 |
| Encryption or secure boot can be added to this layout later | Read, not tried |
| macOS shows partition 1 as the `BOOT` volume when several FAT partitions exist | **Unverified**: B16 |
| A read-only ext4 slot under the overlay stays byte-identical (needed for a delta) | **Unverified** |
| How Mender boots a Pi 5, where Mender's hosted data lives, whether RAUC signs with Ed25519, whether Connect's artefacts are signed | Not stated in the pages read |
| The Pi 5's secure boot (what is signed, key type) | Not used by this design (N1) |
