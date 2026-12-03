# Player device image

The image a Raspberry Pi 5 player boots: step 2 of `docs/linux-player-build-plan.md` (L4 for the two builds). One command on the Mac builds it inside Docker with Raspberry Pi's [rpi-image-gen](https://github.com/raspberrypi/rpi-image-gen); the result is a raw disk image to write to a microSD card.

**Status, 2 December 2026.** Both builds were built and inspected on an Apple silicon Mac (Docker Desktop 29.8): partition table, `/etc/fstab`, `cmdline.txt`, file systems, and what each build holds. Step 2's test image booted on the hardware test Pi and passed its first-boot checks (section 5) on 2 December 2026. The image with the kiosk of step 3 has not been flashed yet (section 14).

What it is today: Debian 13 (trixie) arm64 with the Raspberry Pi archive, kernel and firmware, no desktop, NetworkManager, three partitions, and the kiosk session of step 3: labwc and Chromium full screen on the player address, started at boot with nothing typed (section 14). The root is still writable and there is no watchdog (step 4), and no supervisor (step 11).

## 1. Prerequisites

- An Apple silicon Mac with Docker Desktop running. The build is native arm64; nothing else is installed on the Mac.
- About 2 GB of Docker disk for the builder image, and about 1.6 GB in this folder for each build (the image is a sparse file: 4 GB long, about 1.6 GB on disk with the kiosk of step 3).
- Internet access to Docker Hub, GitHub (rpi-image-gen at a pinned commit, and three checked source archives the first time: section 10), `deb.debian.org` and `archive.raspberrypi.com`.
- For the test build: an SSH public key of yours (for example `~/.ssh/id_ed25519.pub`).

## 2. Build

From the repository root:

```sh
TINNOX_SSH_PUBKEY=~/.ssh/id_ed25519.pub infra/player-image/build.sh test
infra/player-image/build.sh field
```

| Setting | Build | What |
|---|---|---|
| `TINNOX_SSH_PUBKEY` | test, required | Path of the one public key that may log in, as user `tinnox`. A private key is refused |
| `TINNOX_WIFI_FILE` | test, optional | The Wi-Fi file (section 4). Default `infra/player-image/local/wifi.env` when it exists; without one the image has Ethernet only. `none` means no Wi-Fi profile even when that file exists (what `ci.sh` uses) |
| `TINNOX_HOSTNAME` | both, optional | Host name, default `tinnox-player`; the test build answers at `<hostname>.local` |

A build took between 60 and 90 seconds on the Mac (2 December 2026); the first one also builds the builder image, about a minute more. It prints the partition table, `/etc/fstab`, `cmdline.txt` and the variant's checks, read back from the finished image file.

What comes out, in `infra/player-image/out/<test|field>/` (git ignores `out/`):

| File | What |
|---|---|
| `tinnox-player-<variant>.img` | The raw disk image to write to the card |
| `tinnox-player-<variant>.img.sha256` | Its SHA-256 |
| `inspection.txt` | What `build.sh` printed about the image |
| `manifest` | Every package in the image with its exact version |
| `config.yaml`, `layout.env`, `deployed.json`, `SOURCE_DATE_EPOCH` | The resolved build configuration, the disk signature and file system UUIDs, rpi-image-gen's list of outputs |

A build is labelled with the repository commit (`git describe`, in `config.yaml` and `deployed.json`), with `-dirty` when the working tree had changes. rpi-image-gen's own host tools stay in the Docker volume `tinnox-player-image-work` between builds (`docker volume rm tinnox-player-image-work` frees it). The file system and the image are removed from it at the end of every build, whether it succeeded, failed or was stopped with Ctrl+C (which stops the container too). A build writes to `out/.<variant>.new/` and replaces `out/<variant>/` only when it succeeded, so a failed build leaves the last good image in place.

**The test image holds the Wi-Fi password and lets your key in.** `build.sh` makes it readable by you only (mode 600). Keep it on your Mac; do not share it or attach it anywhere. Its `authorized_keys` holds the public key line as given, comment included (often your user and host name): use a key whose comment you are content to have on the device.

## 3. Flash the card (macOS)

Writing a whole disk needs administrator rights, so you run these yourself; `build.sh` never uses sudo.

Below, `<variant>` is `test` or `field`.

1. Check the image: `cd infra/player-image/out/<variant> && shasum -a 256 -c tinnox-player-<variant>.img.sha256`.
2. Find the card. Run `diskutil list` **before** inserting it and again **after**: the card is the disk that appeared: the `/dev/diskN` heading itself, with no `s` after the number (`disk5s1` is a partition) and not one marked `(synthesized)` or `(disk image)`. In a Mac's built-in card slot it is marked `(internal, physical)`, in a USB card reader `(external, physical)`. Never pick a disk by the word internal or external alone: the Mac's own disk is internal too.
3. Confirm it: `diskutil info /dev/diskN` shows `Whole: Yes` (a partition shows `No` and has no `Device / Media Name` line), `Device / Media Name: Built In SDXC Reader` and `Protocol: Secure Digital` in the built-in slot (in a USB reader, the reader's name and `Protocol: USB`), `Removable Media: Removable`, and a `Disk Size` that matches the card (a little under its printed size: 127.8 GB for a 128 GB card). If anything differs or you are not sure, stop: the next steps erase that disk.
4. `diskutil unmountDisk /dev/diskN`
5. `sudo dd if=tinnox-player-<variant>.img of=/dev/rdiskN bs=4m` (the `r` makes it much faster; press Ctrl+T to see progress). About 4 GB is written.
6. macOS may mount the card's first partition as a `BOOT` volume, or say it cannot read the disk and offer to **Initialize** it: choose **Ignore** or **Eject**, never Initialize, which would erase the card. A `BOOT` volume is normal.
7. `diskutil eject /dev/diskN`

Raspberry Pi Imager works too ("Choose OS", "Use custom", the `.img` file). Answer **No** when it offers to apply OS customisation: the image does not use Imager's first-boot settings.

## 4. Wi-Fi (test build)

The Pi has no Ethernet cable today, so the test build joins one Wi-Fi network:

1. `mkdir -p infra/player-image/local && cp infra/player-image/wifi.env.example infra/player-image/local/wifi.env`
2. Put your network name and password in `local/wifi.env` (git ignores `local/`).
3. Build the test image again.

The file is read line by line, never run as a script, and only its path is a build variable, so the name and password do not appear in the build's printed output. The profile is WPA2 personal, the country is `AU`. The field build ignores the file: step 14 brings Wi-Fi from a first-boot configuration.

## 5. Check it on the Pi

Done once, for step 2's test image, on 2 December 2026. Before swapping the card, note the bootloader version on the card the Pi runs now: `vcgencmd bootloader_version` (section 13). Then insert the new card, connect HDMI, power on.

Test build, from the Mac:

1. **It boots.** Within a minute or two the screen shows a text console and `tinnox-player login:`. No desktop; that is expected.
2. **It is on the network.** `ping tinnox-player.local`
3. **SSH works with the key only.** `ssh tinnox@tinnox-player.local` logs in. `ssh -o PubkeyAuthentication=no tinnox@tinnox-player.local` is refused with `Permission denied (publickey)`.
4. **Three partitions, `/data` separate and grown.** `lsblk -o NAME,SIZE,FSTYPE,LABEL,MOUNTPOINTS /dev/mmcblk0` shows `mmcblk0p1` vfat `BOOT` on `/boot/firmware`, `mmcblk0p2` ext4 `ROOT` (3G) on `/`, and `mmcblk0p3` ext4 `DATA` on `/data`, about 55G on a 64 GB card. `df -h /data` agrees.
5. **The grow ran.** `systemctl status tinnox-grow-data.service` is `active (exited)`, and `journalctl -b -u tinnox-grow-data -u systemd-growfs@data` shows the partition and the file system grown. After a restart it says the partition already reaches the end.
6. **`/data` is writable and survives a restart.** `sudo sh -c 'date > /data/probe'`, then `sudo reboot`, then `cat /data/probe` shows the time, and `sudo rm /data/probe`.
7. **Nothing failed.** `systemctl --failed` lists nothing; `timedatectl` shows `Australia/Sydney` and a synchronised clock.
8. **The bootloader version is the same as before the card was swapped.** `vcgencmd bootloader_version` gives the date noted above, also after a restart; `systemctl is-enabled rpi-eeprom-update` says `masked`.

Field build: it should boot to the same login prompt, where nobody can log in (no password, no SSH). With an Ethernet cable, `nc -vz <its address> 22` is refused. The port scan of L4 is step 4's. Its bootloader version cannot be read while it runs: boot the test card again afterwards and check step 8.

Report anything that differs, with a photo of the screen if it does not reach the login prompt.

## 6. The layout

| # | Label | Type | Size in the image | Mounted at | Notes |
|---|---|---|---|---|---|
| 1 | `BOOT` | vfat | 512 MiB | `/boot/firmware` | Firmware, kernel, initramfs, `config.txt`, `cmdline.txt`, as Raspberry Pi OS |
| 2 | `ROOT` | ext4 | 3 GiB | `/` | About 1.6 GiB used with the kiosk (step 3); the inspection prints the space left. Fixed: it never grows. Step 4 makes it read-only |
| 3 | `DATA` | ext4 | 512 MiB, then the rest of the card | `/data` | `nosuid,nodev`. Grown at boot; what lives here comes with step 11 (`apps/player-supervisor/README.md`) |

- MBR partition table, each partition aligned to 8 MiB. Partitions are named by PARTUUID from a disk signature drawn per build, as Raspberry Pi OS does: `root=PARTUUID=<signature>-02` in `cmdline.txt` and the three lines of `/etc/fstab`.
- Ext4 with 4 KiB blocks, as Raspberry Pi OS, so any Linux can read the card. (rpi-image-gen's own Pi 5 layout uses 16 KiB, the Pi 5 kernel's page size, which a 4 KiB-page kernel cannot mount.)
- `/data` grows in two steps at every boot, both doing nothing once done: `tinnox-grow-data.service` grows partition 3 to the end of the disk with `growpart` before `/data` is mounted, and `x-systemd.growfs` in `/etc/fstab` grows the file system once it is. If the grow fails, `/data` is still mounted at its old size.
- Files: the layout is `recipe/image/tinnox-data/` (the `genimage` template, the hook that writes it, `/etc/fstab` and `root=`, the grow unit and script).

## 7. The two builds (L4)

| | test | field |
|---|---|---|
| SSH server | Key-only, for the one key given; no root login | Not installed |
| mDNS (`<hostname>.local`) | Yes (avahi) | Not installed |
| Wi-Fi profile | From the Wi-Fi file, if given | None |
| Wi-Fi WPA3 (SAE) | Off in the driver, WPA2 only (section 15) | Driver default |
| Account `tinnox` | No password; `sudo` without a password | No password; no sudo grant |
| Use | Development, on our own network | Sites; never with SSH |

The account has no password on either build, so it cannot log in at the console. On the test build, sudo without a password is the only way to administer the device over SSH. On the field build the `sudo` program is present (Raspberry Pi's EEPROM updater needs it through `raspi-utils`), but nobody may use it.

`recipe/layer/tinnox-base.d/hooks/postbuild10-check-variant` fails the build when a field build has an SSH server, an mDNS responder, a network profile or a sudo grant, or when a test build lacks key-only SSH and a key. On both builds it also fails unless the password fields of `root` and `tinnox` in `/etc/shadow` are locked (`!` or `*`) and no getty unit or drop-in has `--autologin`, when anything could update the bootloader by itself (section 13), and when the kiosk session is not as section 14.6 says (the `kiosk` user, the units enabled, a valid player address, no remote debugging port). On the field build it also fails when a socket unit listens on anything but a path, or when a unit is enabled at boot that is not on its list of the units the field build enables today (section 14.6). Step 4 does the real hardening of the field build and proves it with a port scan.

## 8. How the recipe is laid out, and where later steps attach

| Path | What |
|---|---|
| `build.sh` | The one entry command: builds the builder image, runs rpi-image-gen in it, copies out and inspects the result |
| `Dockerfile` | The builder: `debian:trixie` by digest, rpi-image-gen at a pinned commit, its host packages |
| `recipe/` | rpi-image-gen's source directory (`-S`): `config/` (the two builds and what they share), `layer/` (`tinnox-base`, `tinnox-test-access`) and `image/` (the disk layout) |
| `ci.sh` | The CI entry command (section 12): both builds, their checks and the release packaging; the workflow wraps it |
| `wifi.env.example` | The form of the Wi-Fi file |

- **Step 3 (kiosk):** built; the layer `tinnox-kiosk` (section 14).
- **Step 4 (hardening), step 11 (supervisor):** each adds a layer under `recipe/layer/` and names it in the `layer:` section of `recipe/config/tinnox-common.yaml`. Step 4 changes the root's line in the `/etc/fstab` that `recipe/image/tinnox-data/tinnox-image.d/hooks/preimage10-layout` writes. What each takes over from the kiosk is in section 14.7.
- **Step 13 (CI):** built; section 12. `ci.sh` wraps `build.sh` for `.github/workflows/player-image.yml`. Step 11 adds its folders to the workflow's `paths:` when they enter the image.
- **Step 14 (first boot):** a host name per device and Wi-Fi from a file on the boot partition replace `TINNOX_HOSTNAME` and the build-time Wi-Fi file.
- **Step 17 (CM5):** `device.layer: rpi-cm5` and its storage type in `tinnox-common.yaml`; rpi-image-gen has the device layer. The CM5 uses the same BCM2712 kernel. The IDP description for Raspberry Pi's provisioning tools is switched off (`idp_enable: n`) and can be switched on there.
- **Phase 4 (operating-system updates with two system partitions):** rpi-image-gen ships an A/B layout, `image-rota`: GPT, two boot and two system slots, one persistent partition, slot switching with the Pi's `tryboot`. This layout does not rule it out, because everything that must survive is already on a separate data partition. Moving a device to it means flashing it once: the partitions cannot be rearranged on a card in the field. The flash also wipes `/data`, so the device loses its pairing and media and must be paired again.

## 9. The choice of tool (spike, 2 December 2026)

| Candidate | What was done | What happened |
|---|---|---|
| rpi-image-gen v2.9.0 (`d2d5705`, 23 October 2026) | Built its stock `trixie-minbase` config in a privileged `debian:trixie` container on the Mac, then this recipe, both builds | Stock config: 83 seconds, a bootable-looking two-partition image. This recipe: about 80 seconds a build. No loop devices: `genimage` writes each file system from a directory with `mke2fs -d` and `mkdosfs` plus `mcopy`, then assembles the disk image as a file |
| pi-gen (`RPi-Distro/pi-gen`, tag `2026-12-01-raspios-trixie-arm64`, `ac7da68`) | Read its export stage and Docker build; tested loop devices in a privileged container | Raspberry Pi OS itself is built with it, but its export stage hard-codes two partitions (`parted`, then `losetup --partscan`), so a third means keeping a patched copy of that stage. Under Docker Desktop `losetup -P` works, but the partition nodes (`loop0p1`) never appear in the container's `/dev` (pi-gen makes them with `mknod`), and loop devices belong to Docker's shared virtual machine, where a failed build can leave them attached. Raspberry Pi OS's first-boot resize grows partition 2, which a data partition behind it prevents |
| A patched stock Raspberry Pi OS Lite image | Not tried | Changing packages needs the image's file systems mounted through loop devices and a chroot, adding a partition needs the root shrunk or left small and the first-boot resize removed, and every change is ours to repeat by hand on each new release |

**Choice: rpi-image-gen**, because:

- the three-partition layout is one `genimage` template and one hook (`recipe/image/tinnox-data/`), not a patch to someone's script;
- it needs no loop devices, so it runs in Docker Desktop with nothing on the Mac but Docker; its container needs `--privileged` only for `mmdebstrap`'s mount namespace (proc, sys and dev inside the chroot);
- it is Raspberry Pi's own tool for custom images, built from the same Debian and Raspberry Pi archives, kernel and firmware as Raspberry Pi OS, with a device layer for the Pi 5 and the CM5;
- its own CI builds natively on GitHub's arm64 runners (step 13), and it ships an A/B layout (phase 4);
- what is ours is small: three short configurations, two layers, one disk layout and `build.sh`; each build also writes a manifest of every package and its version.

Its limits, accepted:

- It is under active development and breaks custom layers between minor releases (v2.9.0 renamed its hook phases and moved layer content). Hence the pinned commit; moving it is a deliberate change followed by both builds and the checks of section 5.
- Its README says containers and non-Raspberry-Pi hosts are "not formally supported"; the supported host is Debian or Raspberry Pi OS arm64. It works here, in a Debian trixie container on arm64.
- The image is not the Raspberry Pi OS Lite image, only made from the same archives with our own choice of packages: no `raspberrypi-sys-mods`, no `userconf` first-boot wizard, no Imager customisation, no first-boot root resize.

## 10. Pins, reproducibility and what is fetched

- Pinned: the base image `debian:trixie` by digest and rpi-image-gen by commit (both in `Dockerfile`).
- What is downloaded, all of it:
  - building the builder image: `debian:trixie` from Docker Hub, packages from `deb.debian.org`, rpi-image-gen from `github.com/raspberrypi`;
  - every build: packages from `deb.debian.org` and `archive.raspberrypi.com`;
  - the first build in a fresh work volume (they are cached there): three source archives from their projects' GitHub pages, each checked against a SHA-256 recorded in rpi-image-gen at that commit: `github.com/pengutronix/genimage` v20, `github.com/bdrung/bdebstrap` v0.7.0 and `github.com/libconfuse/libconfuse` v3.3. rpi-image-gen builds its own host tools from them.
- Nothing comes from PyPI. rpi-image-gen builds `bdebstrap` with pip, which by default would fetch `ruamel.yaml` and `setuptools` from PyPI, unpinned. The builder instead installs them (and `wheel`) from Debian and sets pip to use no index, no build isolation and no dependencies (`/etc/pip.conf`, `Dockerfile`). `build.sh` fails the build if pip's download cache is not empty. Checked on 2 December 2026 with both builds in a fresh work volume: the cache stayed empty, and the only `Fetched:` lines in the tool logs were the three archives above.
- Off: rpi-image-gen's software bill of materials. Its SBOM step installs `syft` by piping a script from `get.anchore.io` into `sh`, which is unpinned code from outside those sources (`sbom: enable: n` in `recipe/config/tinnox-common.yaml`). Step 13 can switch it back on with a pinned scanner if releases need an SBOM.
- Not pinned: the Debian and Raspberry Pi packages. Each build installs the current versions from `deb.debian.org` and `archive.raspberrypi.com` (the Raspberry Pi archive has no dated snapshots), so two builds a week apart can differ. The `manifest` beside each image records every package's version; keep it with any image that goes to a device.
- Different on every build: the disk signature, the file system UUIDs and the boot volume id (`layout.env`).
- Nothing secret is in git: the public key, the Wi-Fi file and the images stay outside it (`.gitignore`: `infra/player-image/out/` and `infra/player-image/local/`). The container sees only the key and Wi-Fi file that `build.sh` copies for it, read-only.

## 11. Why the container is privileged

`mmdebstrap` builds the root file system in a chroot and mounts `/proc`, `/sys` and `/dev` inside it, in a private mount namespace; that needs `CAP_SYS_ADMIN`. rpi-image-gen also runs as an ordinary user through `podman unshare`, which needs user namespaces instead; inside a container running as root it calls its tools directly. The container mounts no host device and uses no loop device; it sees the Docker volume, the recipe (read-only), the two input files (read-only) and the output folder.

## 12. Images from CI (step 13)

`.github/workflows/player-image.yml` builds the images on GitHub's arm64 runners and publishes them as the files of a GitHub release. Everything it does but checkout, the artifact steps and the final `gh release create` is `ci.sh` here, so the same command runs on the Mac:

```sh
infra/player-image/ci.sh check
```

That is the pull-request job. It ran in full on the Mac on 2 December 2026 (both builds, the checks and the packaging). **Nothing of the workflow has run on GitHub yet**, and no release has been made: section 12.5 lists what only GitHub can show.

### 12.1 What runs when

| Event | What happens | What is kept |
|---|---|---|
| A pull request that changes `infra/player-image/` or the workflow file | `ci.sh check`: both builds, the test one with a key made in the job whose private half is deleted before the build starts, so nobody can log in to it. The build's own variant check (section 7), then `ci.sh`'s reading of the inspection: SSH and mDNS present or absent as the build says, the grow unit present, the kiosk units present and enabled with a valid player address and remote debugging refused (section 14), no Wi-Fi profile, the bootloader updater masked and nothing staged (section 13). Then the release packaging as a dry run | The description only, for 7 days: manifests, inspections, checksums, the draft notes and the file listing. No image |
| Actions > Player image > Run workflow, on any branch | The same as a pull request | The same |
| A tag `player-image-v<version>` | Waits for the owner's approval in the deployment environment `player-image-release`, once the settings of section 12.2 are applied (until then nothing waits). Then `ci.sh release`: refuses a commit that is not on `main`; the field build, and the test build only when the environment's variable `PLAYER_IMAGE_TEST_PUBKEY` is set; the same checks and packaging. Then a second job creates a draft release for the tag | A draft release, not public until the owner publishes it |

The pull-request job uses no secret, no variable and no write permission, so a pull request from a fork runs the same and reaches nothing. It still runs privileged Docker builds on our runners and uploads an artifact under this repository's runs, so set Settings > Actions > General > "Require approval for all external contributors" (a setting, not in git; not yet confirmed set): an outside contributor's run then waits for a maintainer, however many of their pull requests were merged. Only the release job, which runs for a tag only, may write (`contents: write`); the job that builds holds no write token. The workflow never uses `pull_request_target`. Step 11 adds the supervisor's and the player's folders to the workflow's `paths:` when they enter the image; until then a change to them starts no image build.

### 12.2 Publishing an image (the owner)

Once, before the first tag (settings, not in git; none is confirmed set yet). The workflow's own checks live in the tagged commit's copy of the workflow, which an unmerged branch can change, so these are the controls that hold:

- A tag ruleset (Settings > Rules > Rulesets) on `refs/tags/player-image-v*`: only the owner (or admins) may create a matching tag, and nobody may update or delete one.
- The deployment environment `player-image-release` (Settings > Environments; GitHub creates it unprotected on the first run that names it): the owner as required reviewer, and deployment tags limited to `player-image-v*`.

Then, for each image:

1. Optional, for a test image too: set the variable `PLAYER_IMAGE_TEST_PUBKEY` of the environment `player-image-release` (Settings > Environments > player-image-release > Environment variables) to **one** SSH public key line, for example the contents of an `id_ed25519.pub`. A public key is not a secret, but its comment (often a user and host name) becomes public in the image and in the release notes; edit the comment first if that matters. Leave the variable unset for the field image only. Keep it off the repository's own variables: an environment variable is used only after the owner approves the run, a repository variable by any tag run.
2. Tag a commit that is on `main` and push the tag: `git tag -a player-image-v0.1.0 -m "Player image 0.1.0" <commit>` and `git push origin player-image-v0.1.0`. The version after `player-image-v` must start with a digit and hold only letters, digits, dots and hyphens.
3. Approve the run (Actions > Player image > Review deployments), after checking that the tag names the commit you meant. The build refuses a commit that is not on `main`, and the release job refuses a tag moved since the build started.
4. A draft release appears under Releases, named "Player image player-image-v0.1.0", visible only to the repository's writers. Check the notes (the commit, and for a test image the key's fingerprint), download an image and boot it on the Pi (T3). Then publish the draft (not as the latest release); until then nothing is public.

A tag gets one release: a second run for a tag that has one, a draft included, fails before `gh release create`. To rebuild, push a new tag. Package versions float (section 10), so two tags on the same commit can give different images; the manifest in each release is the record.

### 12.3 What a release holds

Per image built, with `<label>` the tag:

| File | What |
|---|---|
| `tinnox-player-<variant>-<label>.img.gz` | The image, compressed with gzip |
| `tinnox-player-<variant>-<label>.img.gz.sha256` | The SHA-256 of the compressed file, in the format `shasum -c` and `sha256sum -c` read |
| `tinnox-player-<variant>-<label>.manifest.txt` | Every package and its exact version |
| `tinnox-player-<variant>-<label>.inspection.txt` | What `build.sh` read from the finished image (partition table, `/etc/fstab`, `cmdline.txt`, the variant's checks, the bootloader updater) |
| `SHA256SUMS` | The SHA-256 of every file above |

The release notes give the commit, the build time, each image's compressed size and both checksums (compressed, and the image after decompression), and for the test image the fingerprint of the authorised key. Their claims of no key, password or sudo grant in the field image are held by the build's variant check (`postbuild10-check-variant`, section 7), which fails the build otherwise; `ci.sh` itself reads only SSH, mDNS, the grow unit, the Wi-Fi profiles and the bootloader lines from the inspection. On a pull request the commit is GitHub's merge commit of it, which exists only on GitHub; the notes then also name the pull request's head. gzip rather than xz: Raspberry Pi Imager opens a `.img.gz` as it is, and a stock Mac can pipe it into `dd` with its own `gunzip`; macOS has no `xz` command. `ci.sh` checks that each `.img.gz` decompresses to exactly the image `build.sh` checked.

**The repository is public, so every release file is public.** Exactly what each image holds:

- **Field image:** no SSH server, no mDNS responder, no Wi-Fi profile, no authorised key, no password on any account and no sudo grant. Nobody can log in to it, at the console or over the network. It holds nothing secret.
- **Test image** (only when `PLAYER_IMAGE_TEST_PUBKEY` is set): the SSH server with password login off, the one public key from the variable (comment included) for user `tinnox`, `sudo` without a password for that user, and the mDNS responder (`tinnox-player.local`). No Wi-Fi profile and no private key. Whoever holds the private key matching the variable has root on any device running it; anyone else cannot log in. It is for development on our own network, over Ethernet, never for a site.
- Both: the host name `tinnox-player`, the time zone `Australia/Sydney`, the player address `https://player.test.tinnox-one.com.au/` (the browser player of the test environment, section 14.2), and nothing else of ours. Neither updates the Pi's bootloader (section 13). Images from CI never hold a Wi-Fi profile, whatever the runner has: `ci.sh` builds with `TINNOX_WIFI_FILE=none` and fails if the inspection lists a profile.

**Network without Wi-Fi.** Read from the field image built on 2 December 2026, not yet seen on a Pi: both images take an address over Ethernet with DHCP. NetworkManager is enabled and manages `eth0` with the automatic wired connection it makes for an Ethernet port that has no profile: `/etc/NetworkManager/NetworkManager.conf` has no `no-auto-default`, the image has no `/etc/network/interfaces` naming `eth0` (`[ifupdown] managed=false` applies only to ports listed there), and `conf.d` holds only Debian's `no-mac-addr-change.conf`. The files `/etc/systemd/network/01-eth0.network` and `02-wlan0.network` that rpi-image-gen writes do nothing, because `systemd-networkd` is not enabled. So a test image from CI is reached with a cable at `tinnox-player.local` (mDNS on the same network) or at the address the DHCP server gave it; without a cable it has no network until step 14 brings Wi-Fi from a file on the boot partition.

### 12.4 Flashing a downloaded image

Check the download, then write it (macOS; find the card's number `N` as in section 3, steps 2 and 3):

```sh
shasum -a 256 -c tinnox-player-field-player-image-v0.1.0.img.gz.sha256
diskutil unmountDisk /dev/diskN
gunzip -c tinnox-player-field-player-image-v0.1.0.img.gz | sudo dd of=/dev/rdiskN bs=4m
diskutil eject /dev/diskN
```

On Linux, check with `sha256sum -c` instead of `shasum -a 256 -c`, then:

1. Find the card. Run `lsblk -d -o NAME,SIZE,TRAN,RM,MODEL` **before** inserting it and again **after**: the card is the whole disk that appeared, `/dev/<disk>`. In a built-in slot it is `mmcblk0` (or another `mmcblkN`); in a USB reader it is an `sdX` with `TRAN` `usb` and `RM` `1`. Its `SIZE` matches the card (a little under its printed size). Never guess `sda`: it is often the computer's own disk. If anything differs or you are not sure, stop: the next steps erase that disk.
2. Unmount whatever the desktop mounted from it: `sudo umount /dev/<disk>*` (an error for a partition that was not mounted is fine). `lsblk /dev/<disk>` must then show no `MOUNTPOINTS`.
3. `gunzip -c tinnox-player-field-player-image-v0.1.0.img.gz | sudo dd of=/dev/<disk> bs=4M conv=fsync status=progress`, writing the whole disk (`/dev/mmcblk0`, `/dev/sdb`), never a partition (`mmcblk0p1`, `sdb1`).
4. `sudo eject /dev/<disk>` before removing the card.

Raspberry Pi Imager takes the `.img.gz` as it is ("Choose OS", "Use custom"); answer **No** to OS customisation (section 3). Do not use the `.sha256` to check the card: it is the checksum of the compressed file; the notes give the image's own.

### 12.5 What only GitHub can show (unverified)

- That a privileged container runs on `ubuntu-24.04-arm` and the build passes there, and how long it takes (the Mac: 60 to 90 seconds a build plus compression).
- That the runner image has `gh` (the release job runs on `ubuntu-24.04`, where GitHub lists it), and that `gh release create --verify-tag` with the job's token creates the release.
- That `actions/checkout` with `fetch-depth: 0` on a tag push leaves the tag and `origin/main` in the clone, which `ci.sh release` needs to check the tag is on HEAD and HEAD on `main`. If it does not, the build fails and nothing is published.
- That `gh release list` with the job's token lists drafts (the check for a second release of a tag), and that `gh api .../commits/<tag>` gives the tagged commit.
- That the runner has the disk for both builds: two sparse 4.3 GB images, two compressed images of about 580 MB (with the kiosk of step 3), the Docker builder and its work volume. `build.sh` copies the images out with `cp --sparse=always`; whether they stay sparse on the runner's file system is not known. `ci.sh` prints `df -h` before each build, so a run that ends with "No space left on device" shows how much there was.
- That a pull request from a fork gets the run (a first-time contributor's run waits for approval under the repository's settings).
- T3: that a downloaded image boots on the Pi. Step 13 is done when a tagged image passes it.

## 13. The bootloader (EEPROM)

**The image never updates the Pi's bootloader by itself**, on either build, at the first boot or later (the owner's decision, 2 December 2026). The hardware test Pi keeps its bootloader of 11 May 2026 on purpose: it is the baseline of the power-cut test T2 (CMS-44). A bootloader change is a deliberate act by a person, until the owner decides otherwise.

What the recipe does, and what holds it:

- rpi-image-gen's own switch is off (`rpisec: eepromupd: n` in `recipe/config/tinnox-common.yaml`), so `rpi-eeprom-update.service`, which runs `rpi-eeprom-update -s -a` at every boot on Raspberry Pi OS, is not enabled.
- `tinnox-base` also masks that unit (a link to `/dev/null` in `/etc/systemd/system`). An upgrade of the `rpi-eeprom` package runs a postinst that may enable the unit again and calls `deb-systemd-helper unmask`, which removes only a mask it made itself; a masked unit does not start, whatever enables it.
- Nothing else would: the image has no unattended upgrades and no PackageKit, so the `apt-daily` timers can at most refresh package lists and never install; nothing that starts without a person names an EEPROM tool or runs `apt`/`apt-get` install or upgrade (units and generators, cron, `rc.local`, udev rules, kernel and NetworkManager hooks, and scripts under `/usr/libexec`, `/usr/local` and `/opt`); and nothing is staged at the top of the boot partition (`pieeprom.upd`, `pieeprom.sig`, `recovery.bin`, `vl805.*`), which the ROM or the bootloader would apply at the next boot whatever the system does.
- `postbuild10-check-variant` fails the build if any of that is not so, and the inspection prints three lines for it that `ci.sh` requires for both builds. What the hook does not see, and a reviewer checks: a script under `/usr/bin` or `/usr/sbin` that a unit starts and that calls an EEPROM tool, and a tool named in a computed form.

The packages stay, so a person can read and change the bootloader: `rpi-eeprom` (`rpi-eeprom-update`, `rpi-eeprom-config`) and `vcgencmd`.

**Reading the version** (test build, over SSH): `vcgencmd bootloader_version` prints the date of the running bootloader; `sudo rpi-eeprom-update` prints it beside the newest one the image's package holds, and changes nothing. `rpi-eeprom-config` prints its configuration.

**Updating it on purpose** (test build only; the field build has no login). Note the version and save the configuration first (`vcgencmd bootloader_version`, `rpi-eeprom-config > eeprom-config-before.txt`), and record the change with T2's results, since it moves the baseline:

```sh
sudo rpi-eeprom-update -a       # the newest release the image's package holds
sudo reboot
vcgencmd bootloader_version
```

On a Pi 5, `rpi-eeprom-update` writes the EEPROM at once by default (with `flashrom`, or into the other half when A/B updates are on); do not cut the power until it has finished. `sudo rpi-eeprom-update -f <file>` installs one chosen image from `/usr/lib/firmware/raspberrypi/bootloader-2712/` and keeps the current configuration; do not add `-d`, which also replaces the configuration (boot order, power-off behaviour, any setting from step 17) with the one inside that file. `-a` keeps the configuration too. And `sudo rpi-eeprom-config --edit` changes the configuration (for example for automatic power-on, step 17). The mask does not stop these commands; it stops only the unit. `sudo rpi-eeprom-update -r` removes an update staged on the boot partition and so cancels it.

Sources (2 December 2026): Raspberry Pi's documentation, "Raspberry Pi bootloader configuration" and "Automatic updates" (raspberrypi.com/documentation/computers/raspberry-pi.html), which gives `sudo systemctl mask rpi-eeprom-update` to turn automatic updates off; the README of github.com/raspberrypi/rpi-eeprom; and, for what is in this image, the `rpi-eeprom-update` script, the unit and the package scripts of `rpi-eeprom` 28.40-1 read from the built image, and rpi-image-gen's `layer/rpi/device/family-secpolicy-base.yaml` at the pinned commit.

## 14. The kiosk session (step 3)

Both builds start a kiosk at boot with nothing typed: the compositor labwc on the display, as the unprivileged user `kiosk`, and Chromium full screen on the player address, each a systemd unit restarted when it exits. In phase 1 the address is the browser player of the test environment, and Chromium keeps the pairing in its own profile on `/data` (a power cut can still lose it: R6 of round 1, fixed in phase 2).

**Status, 2 December 2026.** The behaviour was shown on the hardware test Pi (running the test image built from `main`) with the same files the recipe installs, copied by hand and started with `systemctl` (14.5). Both builds were built and checked with `ci.sh check`. A flashed card with this recipe has not booted yet, and nobody has looked at the panel: what the screen showed was read with screenshots over SSH.

### 14.1 What runs

| Unit | User | What | Restart |
|---|---|---|---|
| `tinnox-compositor.service` | `kiosk` | `labwc --config-dir /usr/share/tinnox/labwc`, in a login session on `tty1` and `seat0` that systemd opens through PAM (`/etc/pam.d/tinnox-kiosk`, which refuses any authentication) and `pam_systemd` registers with logind. No display manager. Enabled in `graphical.target`, the default target; the login prompt on `tty1` (`getty@tty1`) is not enabled | Always, 2 s after it exits, never giving up. It stops the browser (below) and starts it again |
| `tinnox-browser.service` | `kiosk` | `/usr/libexec/tinnox/kiosk-browser`: reads and checks the address (14.2), waits up to 30 s for a socket a running compositor listens on (listed in `/proc/net/unix`, so not a dead compositor's file left in the runtime directory, and with no clock involved: the device has no clock battery and the time steps when NTP has it), then runs Chromium. `BindsTo=` the compositor, which pulls it in with `Wants=` | Always, 1 s after Chromium exits, never giving up; after three runs in a row shorter than a minute, `kiosk-browser` waits 30 s before each further start, and one run of a minute or more ends that |

- **The user `kiosk`.** A system account with no password, the shell `/usr/sbin/nologin`, no sudo, no SSH key and no group but its own; home `/data/kiosk` (mode 700, made at every boot by `/usr/lib/tmpfiles.d/tinnox-kiosk.conf`). It reaches the display, the GPU and the input devices only through the seat: logind gives the user of the active session on `seat0` access to the device nodes udev tags `uaccess` (ACLs), so no `video`, `render` or `input` group is needed (tried on the Pi: Chromium's GPU process opened `/dev/dri/card1` and `renderD128` with no group).
- **Chromium's flags.** `kiosk-browser` starts `/usr/lib/chromium/chromium` itself, not Debian's `/usr/bin/chromium`: that wrapper sources every file in `/etc/chromium.d`, where Raspberry Pi's build turns on remote extensions (`--enable-remote-extensions`, `--load-extension`), and any package could add a flag there. The wrapper's flags that matter are given directly: `--use-angle=gles` (the wrapper's default), `--enable-gpu-rasterization --disable-pings --media-router=0` (Debian's `default-flags`) and `--disable-dev-shm-usage` when `/dev/shm` has less than 3.8 GB free (its `dev-shm` check). Then `--disable-extensions --ozone-platform=wayland --kiosk --noerrdialogs --no-first-run --no-default-browser-check --password-store=basic --disable-session-crashed-bubble --hide-crash-restore-bubble --check-for-update-interval=31536000 --user-data-dir=/data/kiosk/chromium`. `GOOGLE_API_KEY`, `GOOGLE_DEFAULT_CLIENT_ID` and `GOOGLE_DEFAULT_CLIENT_SECRET` are set to `no`, which keeps Chromium from showing a "Google API keys are missing" bar (the wrapper would have read Debian's keys from `/etc/chromium.d/apikeys`; the kiosk uses no Google service). Profile, cache and crash reports are all under `/data/kiosk`. Not yet seen on the Pi: that the GPU is still used without the wrapper.
- **Chromium's managed policy** (`/etc/chromium/policies/managed/tinnox-kiosk.json`), against someone with a USB keyboard, mouse or touch panel: no developer tools (`DeveloperToolsAvailability` 2: F12 and "Inspect" would show the device token in IndexedDB), no file dialogs (`AllowFileSelectionDialogs`: Ctrl+O, save, upload), no printing, no downloads (`DownloadRestrictions` 3), no extensions (`ExtensionInstallBlocklist` `*`, `BlockExternalExtensions`), no incognito, guest or added profiles, no ending processes from the task manager, no dinosaur game, no "always open" for external protocols; and the address blocklist `file://*`, `chrome://*` (settings, flags, policy, new tab), `chrome-untrusted://*`, `chrome-extension://*`, `devtools://*` and `view-source:*`. Also: remote debugging refused, no translation, password manager, autofill, sign-in, sync, metrics, default-browser prompt, promotional tabs or spell checking; notifications and location refused. Every name was found in this image's Chromium 156 binary; that Chromium loads the file and applies each one is still to be seen on a device (`chrome://policy` is blocked by the policy itself: check it with the blocklist removed, on a test device).
- **What the policy leaves open.** There is no allowlist: other `https://` and `http://` sites are not blocked, because the player's API origin is written into the player's bundle when it is built, not into anything the image can read, and step 14 sets the address per device after the image is made, so an allowlist in `/etc` could not follow it. In kiosk mode there is no address bar, so reaching another site needs a link on the shown page, or a new window (Ctrl+N), which opens the blocked new-tab page. Step 11 adds the allowlist: the address is then always `http://127.0.0.1:7421/`, and the API origin is fixed in the device bundle the image carries, so both can be written in `tinnox-kiosk.json` beside `tinnox.player_url`. The fixed "not set up" page is a `data:` address, which the blocklist leaves alone.
- **No remote debugging port, on either build (L4).** Round 1 used `--remote-debugging-port=9222` on the test bench; the image has no such flag, and the policy above refuses it even if one were added (Chromium prints "DevTools remote debugging is disallowed by the system admin"). The build fails if the flag appears in the places that start Chromium (14.6). A test bench that needs it changes a test device by hand.
- **labwc's configuration** (`/usr/share/tinnox/labwc/`): `environment` sets `XKB_DEFAULT_OPTIONS=srvrkeys:none`, which removes Ctrl+Alt+F1 to F12, the keys with which labwc switches virtual terminals (to be seen on the Pi); `rc.xml` has no key or mouse binding (labwc would load its defaults, which include closing windows and a root menu with Exit, if none were defined), no title bar, and the pointer hidden whenever a window appears; it reappears only when a mouse is plugged in and moved, and the player's page hides it over itself (`cursor: none`).
- **No login prompt for a keyboard to reach.** logind starts no prompt on another virtual terminal and keeps none in reserve (`/usr/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf`: `NAutoVTs=0`, `ReserveVT=0`), and no getty is enabled. On the field build the getty templates are masked as well (`getty@`, `autovt@`, `serial-getty@`), so the serial console, which the kernel command line still names (`console=serial0`, from step 2), shows kernel messages and no prompt; masking was chosen over removing `console=serial0` so that a person with a serial cable still sees why a device does not boot. The test build keeps the serial getty, for the bench. **Residual:** if a keyboard can still switch virtual terminals (for example if the XKB option does not apply), the screen shows an empty text terminal until Ctrl+Alt+F1 brings the kiosk back; nobody can log in there. Cage, by contrast, refuses virtual-terminal switches unless started with `-s` (14.4).
- **No blanking.** labwc has no idle timeout of its own (that would take `swayidle`, which the image does not have), and the kernel's console blanking is off (`consoleblank` is 0).
- **Wi-Fi power saving off**: `/usr/lib/NetworkManager/conf.d/50-tinnox-wifi-powersave.conf` (`wifi.powersave=2`) for every Wi-Fi connection that does not set it itself, so also for the profiles of the test build and of step 14.
- **Fonts**: `fonts-dejavu-core` and `fonts-liberation`; the image had none, and the player asks for `system-ui`, then Arial (Liberation Sans has its metrics) and Liberation Mono.
- **On the test build only**, to check the kiosk over SSH: `grim` (screenshots of the compositor), `wlr-randr` (its outputs) and `iw` (Wi-Fi power saving). And WPA3 off in the Wi-Fi driver (section 15).

### 14.2 The configuration file

`/data/tinnox/player.conf` holds the address, one line:

```
TINNOX_PLAYER_URL=https://player.test.tinnox-one.com.au/
```

- It is on `/data`, so it survives a read-only root (step 4), and step 14 can write it at first boot. The image writes it from `tinnox.player_url` in `recipe/config/tinnox-common.yaml`; the data partition is made from the image's `/data` directory.
- It is read line by line, never run: blank lines and `#` comments are skipped, any other line is an error. If there are several `TINNOX_PLAYER_URL` lines, the last one wins; the build allows only one in the image.
- The address must be `https://` with a lower-case host name, or `http://` to `127.0.0.1` or `[::1]` only (step 11's supervisor), with an optional port and a path of letters, digits and `._~%/-`: no query, no user name, no other characters. The same rule is checked when the image is built (rpi-image-gen's validation of `player_url`, and the build guard) and at every start of the browser.
- When the file or the address is missing or not valid, `kiosk-browser` writes the reason to the journal (`journalctl -u tinnox-browser`) and Chromium shows a fixed page, "This player is not set up", that names the file; nothing read from the file reaches that page. After changing the file: `sudo systemctl restart tinnox-browser`.
- The image's default is the test environment. No production address is in the recipe; step 14 decides which environment a device talks to.

### 14.3 Size

Chromium, labwc and what they need add about 850 MiB to the root. The fixed 3 GiB root then has 1481 MiB free on the field build and 1470 MiB on the test build (inspection, `root file system:` line, 2 December 2026). The layout does not need to change for step 3; step 11 adds Node and the supervisor (a few tens of MiB). The compressed release images grow from about 300 MB to about 580 MB.

### 14.4 Choice of compositor

| | labwc 0.20.2 (`labwc`) | cage 0.3.1 (`cage`, Raspberry Pi archive) |
|---|---|---|
| In the pinned archives | Yes (trixie backports through the Raspberry Pi archive) | Yes |
| Starts with no display manager | Yes, shown on the Pi | Not tried on the Pi (see below) |
| Browser restart | Chromium is a separate unit: a crash or a watchdog restart replaces the browser while the compositor and the display mode stay | Cage exits when its one application exits, so every browser restart also restarts the compositor and sets the display mode again |
| Cursor | `HideCursor` on every new window; no cursor in the screenshots | Not tried |
| Virtual terminal switch | labwc switches on Ctrl+Alt+F1 to F12; removed here with the XKB option `srvrkeys:none` (not yet seen on the Pi) | Refused unless started with `-s` |
| More than one surface later | Several windows with window rules (positions, always on top), for example a second browser or a video player beside Chromium | One full-screen application only |
| Round 1 | The compositor of Raspberry Pi OS's desktop, under which round 1 ran Chromium 156 | Not used |
| Installed size | About 250 MB alone, mostly shared with Chromium; Chromium plus labwc about 730 MB | About 220 MB alone; Chromium plus cage about 725 MB |

**Choice: labwc**, because the browser is then a unit of its own that systemd (and step 12's watchdog) can restart without touching the display, because it is what Chromium ran under in round 1, and because it can show more than one surface if a customer needs it. Cage was installed on the Pi and its size measured but not run as the session: the labwc session met every condition of the step on the first try. Cage's one advantage found since, that it refuses virtual-terminal switches by itself, is covered for labwc by the XKB option and by having no login prompt to switch to (14.1); if the option does not work on the Pi, that weighs for cage. Both are installed on the hardware test Pi by hand (14.5); only labwc is in the image.

### 14.5 Shown on the hardware test Pi

On 2 December 2026, on the Pi 5 running the test image built from `main`, with the files of `recipe/layer/tinnox-kiosk.d/customize.overlay/` copied to `/`, the user and `/data/tinnox/player.conf` made as the layer's hooks make them, and the packages installed with `apt-get install --no-install-recommends` (as the build does). The screen was read with `grim` over SSH (the panel was not looked at); the display is 2560×1440 on `HDMI-A-2`.

- `sudo systemctl start tinnox-compositor` (as at boot): both units active, a logind session `kiosk seat0 tty1 user`, and the screenshot shows the player's "Pair this screen" page with a pairing code, full screen, no cursor, no bubble or bar. `https://player.test.tinnox-one.com.au/` answered 200 from the Pi.
- `kill -KILL` of Chromium's main process: systemd restarted it 1.2 s later, and the pairing page, with the same pairing code (the profile on `/data` kept it), was on screen in the first screenshot after that, 3.0 s after the kill. A `SIGTERM` gave the same. After a minute of running, a further kill again came back in about 3 s.
- Five kills in a row: the first three restarts came after 1 s, the next ones after 30 s each (the brake), and the journal says why.
- `kill -KILL` of labwc: both units stopped, came back 2 s later, and the page was on screen about 5 s after the kill.
- **Boot with nothing typed** (journal of the boot after a power-on at 23:29, which someone else made): the compositor and Chromium started 7.4 s after the kernel, `kiosk-browser` logged "opening https://player.test.tinnox-one.com.au/", the session was `kiosk seat0 tty1`, Wi-Fi was up at 11 s, and `iw dev wlan0 get power_save` said `Power save: off` (the kernel logged "power save disabled" at each connection). 627 MiB of memory in use about 25 s after boot; the root at 1.7G used and 1.2G free with the extra packages installed by hand. That boot also found a fault, now fixed: at boot the browser started before logind had made `/run/user/<uid>`, so the brake's first write failed and the first Chromium exited; systemd started it again 1.3 s later. The brake now comes after the wait for the compositor's socket, and a failed write no longer stops Chromium. No screenshot was taken of that boot.
- **Wi-Fi after a restart: a fault of the Wi-Fi chip, not of the kiosk** (section 15). Twice, after `sudo systemctl reboot` (22:08 and 23:31), the Pi came up but never joined Wi-Fi. The cause was found afterwards in the Pi's journal: the chip could not send the WPA3 (SAE) login frame. It is chance at each attempt, not something a software restart causes, and it has nothing to do with the kiosk or with power saving. The test build now turns SAE off (section 15).

**Not verified** (as of 3 December 2026):

- An image with the kiosk has never been flashed: the field image has never booted at all, and the test image of this step only in parts, by hand (above).
- The fixed "This player is not set up" page has never been shown.
- A first boot with no network (Chromium's own error page, then the player).
- Escapes with a USB keyboard, mouse or touch panel (14.1), and virtual-terminal switching with the XKB option in place.
- That Chromium loads the managed policy at all and applies each key (`chrome://policy` on a test device, with the blocklist taken out for the check).
- That Chromium started directly, without Debian's wrapper, still uses the GPU, and that the socket check after a compositor restart behaves as designed.
- The screen still on after an hour idle, and CPU at rest.

### 14.6 Checks

- **The build** (`postbuild10-check-variant`, both builds): the user `kiosk` exists with home `/data/kiosk`, shell `nologin`, a locked password, no other group and no `.ssh`; `tinnox-compositor.service` is enabled in `graphical.target`, pulls in `tinnox-browser.service`, and `graphical.target` is the default; no `getty@`, `autovt@` or `serial-getty@` link under `/etc/systemd/system` or `/usr/lib/systemd/system`; logind's `NAutoVTs=0` and `ReserveVT=0`; labwc's `srvrkeys:none`; `/data/tinnox/player.conf` has exactly one valid address; every file in `/etc/chromium/policies/managed` and `recommended` is valid JSON, `tinnox-kiosk.json` sets each key of 14.1's escape list and `RemoteDebuggingAllowed` to exactly its value, and no other file sets any of them; `kiosk-browser` starts `/usr/lib/chromium/chromium` directly; and no `remote-debugging-port`, `-pipe` or `-address` appears under `/etc` (with `/etc/chromium.d`), in `/usr/bin/chromium`, under `/usr/lib/systemd`, `/usr/libexec`, `/usr/local`, `/usr/share/tinnox` or `/data`.
- **The field build, no inbound port and no prompt** (static; step 4's port scan is the proof): no socket unit listens on anything but a path; what `/etc/systemd/system` enables, masks or changes with a drop-in, and anything in `/etc/systemd/user`, is exactly the list in the hook, read from the field build of 3 December 2026 (NetworkManager, wpa_supplicant, timesyncd, the grow unit, the compositor, timers, set-up units, the four masks and two harmless drop-ins; none listens on the network); the getty templates are masked; and no modprobe configuration turns off the Wi-Fi driver's SAE bit (section 15; Raspberry Pi's own `feature_disable=0x282000` leaves it on). A unit, mask or drop-in that a new package or layer adds fails the build until a reviewer has judged it and added it to the list.
- **What the guard cannot see:** a program that a listed unit starts and that opens a port by itself, Chromium included (step 4's scan covers it); drop-ins and units a package ships under `/usr/lib/systemd`, other than enable links and socket units; units that generators make at boot (`/run/systemd/generator`; the serial getty is masked for that reason); user units under `/usr/lib/systemd/user` that the kiosk user's `systemd --user` starts by default; a flag given to Chromium in a computed form; and whether Chromium accepts the policy at all (only a device shows that).
- **The inspection** prints the address, the managed policy parsed key by key (or "not valid JSON"), the units enabled at boot, the root's free space and the Wi-Fi WPA3 line, and `ci.sh` requires, for both builds, the kiosk files, the compositor enabled, `Chromium policy: valid JSON` with the escape keys at their values, and a valid address.
- Tried by planting each fault in a copy of the field build's root and running the hook on it: a debug flag in `kiosk-browser` or in `/etc/chromium.d`, the policy set to allow debugging, the compositor not enabled, a password on `kiosk`, an `http://` address to another host, a socket unit on port 8080 and an extra enabled unit each failed the build (3 December 2026), and so did, in the correction round, a policy with a trailing comma, a policy without `DeveloperToolsAvailability`, a `getty@` link under `/usr/lib/systemd/system`, the serial getty not masked on the field build, and `options brcmfmac feature_disable=0x2000000` in `/etc/modprobe.d` on the field build; in round 2, an `install brcmfmac ... feature_disable=0x2000000` line too.

**Check it on the Pi** (test build, over SSH, after it has booted with nothing typed):

```sh
systemctl is-active tinnox-compositor tinnox-browser    # active, active
loginctl list-sessions                                  # kiosk  seat0  tty1
journalctl -b -u tinnox-browser | grep kiosk-browser    # "opening https://..."
sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) WAYLAND_DISPLAY=wayland-0 grim -s 0.5 /tmp/screen.png
scp tinnox@tinnox-player.local:/tmp/screen.png .         # from the Mac: the pairing page
sudo kill -KILL $(systemctl show -p MainPID --value tinnox-browser)   # back within a few seconds
/usr/sbin/iw dev wlan0 get power_save                   # Power save: off
cat /sys/class/drm/card1-HDMI-A-*/dpms                  # On (for the connected port)
df -h /                                                 # about 1.4 GiB available
# With a USB keyboard: F12, Ctrl+Shift+I, Ctrl+O, Ctrl+P, Ctrl+N and Ctrl+Alt+F2 do nothing useful
```

And look at the panel: the pairing page, full screen, no cursor, no bar or bubble, still on after an hour.

### 14.7 Where later steps attach

- **Step 4 (read-only root):** everything the kiosk writes is on `/data` (the profile, caches, crash reports) or in `/run/user/<uid>` (the compositor's socket, the brake's counter). The journal lines `kiosk-browser:` are what step 4's persistent log should keep.
- **Step 11 (supervisor):** add the `URLBlocklist` `*` and the `URLAllowlist` of the loopback origin and the API origin to `tinnox-kiosk.json` (14.1); change `tinnox.player_url` in `recipe/config/tinnox-common.yaml` to `http://127.0.0.1:7421/`, which the address rule already accepts; order `tinnox-browser.service` after the supervisor's unit; delete `/data/kiosk/chromium` in `kiosk-browser` before Chromium starts (the comment there marks the place; not done in phase 1, because the pairing lives in that profile).
- **Step 12 (watchdog):** restart the browser with `systemctl restart tinnox-browser.service`. That needs root: the supervisor does not run as root, so step 11 or 12 adds either a small root helper that may do only that restart, or a polkit rule that lets the supervisor's user manage `tinnox-browser.service` and nothing else. A manual restart does not count towards the brake unless it comes within a minute of the last start.
- **Step 4 (hardening), the kiosk units:** sandboxing that was not shown on the Pi and so is not in the units yet: `NoNewPrivileges=yes` on both (Chromium's sandbox here is the user-namespace one; the image has no setuid `chrome-sandbox`), and on the browser `ProtectSystem=strict` with `ReadWritePaths=/data/kiosk`, `PrivateTmp=yes`, `ProtectHome=yes`, `ProtectKernelTunables=yes`. Each needs Chromium seen starting, with the GPU, on the Pi.
- **Step 14 (first boot):** write `/data/tinnox/player.conf` (14.2) before `tinnox-browser.service` starts; the Wi-Fi profiles it writes get power saving off from the NetworkManager drop-in.

## 15. Wi-Fi on the Pi 5's chip, and WPA3 on the test build

**The fault.** The Pi 5's Wi-Fi chip (BCM4345/6, driver `brcmfmac` with its Cypress part `brcmfmac_cyw`, firmware 7.45.286) sometimes cannot log in with WPA3. Our access point offers WPA2 and WPA3 on one network, and NetworkManager prefers WPA3 (SAE). On a bad attempt the kernel logs, every 12 seconds:

```
brcmfmac: brcmf_cyw_mgmt_tx: TX Auth frame operation is failed: status=10
```

and `wpa_supplicant` keeps timing out ("Authentication with ... timed out") for ever, without falling back to WPA2. On a good attempt the WPA3 login completes (`PMKSA-CACHE-ADDED` in the journal). Which one happens is chance at each attempt; it is not caused by a software restart, by the kiosk or by turning power saving off. Found on 2 and 3 December 2026 from the hardware test Pi's persistent journal: two restarts lost Wi-Fi this way (README section 14.5).

**What the option does.** `brcmfmac.feature_disable=0x2000000` on the kernel command line turns off the driver's SAE feature (bit 25, `SAE_EXT`). Observed on the Pi: the driver's features word went from `02040896` to `00240896`, and `DUMP_OBSS` was listed afterwards. Clearing bit 25 alone would give `00040896`: bit 21 appeared as well. The likely reason, found in the built image but not confirmed on the Pi: Raspberry Pi's `/usr/lib/modprobe.d/rpi-brcmfmac.conf` already sets `options brcmfmac roamoff=1 feature_disable=0x282000` (bits 13, 19 and 21, bit 21 being `DUMP_OBSS`), and an option on the kernel command line replaces that value instead of adding to it, so `0x2000000` turns bit 25 off and Raspberry Pi's three back on (13 and 19 change nothing visible on this chip). `0x2282000` would keep Raspberry Pi's choice and add bit 25; it has not been tried, so the image keeps the value that was tried ten times (owner's choice). NetworkManager then offers only WPA2 key management (`WPA-PSK WPA-PSK-SHA256 FT-PSK`). Tried on the hardware test Pi, by hand: ten software restarts in a row all rejoined, eight within about 20 seconds; the other two took 66 and 95 seconds, because the access point refused the first association attempts (status 16) and a later retry got through.

**What it costs, in plain words.** Without WPA3 the device logs in with WPA2. Someone who records a device joining the network can then try passwords against that recording offline, at their own pace, so a weak Wi-Fi password can be found; with WPA3 they would have to guess online, one try at a time against the access point. WPA2 also has no forward secrecy: whoever later learns the password can decrypt traffic they recorded earlier (the player's own traffic is HTTPS, so that exposes little beyond the local network). And a network that offers WPA3 only would not work at all. On a network that offers both, though, an active attacker nearby can already push a device down to WPA2, so there WPA3 protects mainly against someone who only records.

**Where it is.** The test build only: a fragment in `recipe/layer/tinnox-test-access.d/for/linux-base/cmdline.d/`, which rpi-image-gen's `linux-base` adds to `cmdline.txt`. The build fails if the test image's kernel command line lacks it or the field image's has it (`recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline`); the inspection prints `Wi-Fi WPA3 (SAE): off (...)` or `driver default` under `cmdline.txt`, and `ci.sh` requires the right one for each build. The field build keeps the driver's default: WPA3 when the network offers it, with the fault above.

**Open for step 14** (owner's decision; whether a tender requires WPA3 has not been checked):

- Ethernet by default on sites, which avoids the question.
- A per-device setting in step 14's first-boot configuration: WPA2 only, for a site whose network offers both, chosen by whoever installs the device.
- Keeping WPA3 and recovering: something that notices an endless SAE failure (the log line above) and reconnects, or falls back to WPA2 for that network.
- Newer Wi-Fi firmware or a newer driver that sends the SAE frame reliably; to be tried when Raspberry Pi ships one.

