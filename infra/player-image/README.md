# Player device image

The image a Raspberry Pi 5 player boots: step 2 of `docs/linux-player-build-plan.md` (L4 for the two builds). One command on the Mac builds it inside Docker with Raspberry Pi's [rpi-image-gen](https://github.com/raspberrypi/rpi-image-gen); the result is a raw disk image to write to a microSD card.

**Status, 2 December 2026.** Both builds were built and inspected on an Apple silicon Mac (Docker Desktop 29.8): partition table, `/etc/fstab`, `cmdline.txt`, file systems, and what each build holds. **Nothing has been booted on a Pi yet** (there is no spare card or reader). Everything under "Check it on the Pi" is unverified until it has been done once.

What it is today: Debian 13 (trixie) arm64 with the Raspberry Pi archive, kernel and firmware, no desktop, NetworkManager, and three partitions. There is no kiosk, no Chromium and no player yet (step 3), the root is still writable and there is no watchdog (step 4), and no supervisor (step 11).

## 1. Prerequisites

- An Apple silicon Mac with Docker Desktop running. The build is native arm64; nothing else is installed on the Mac.
- About 2 GB of Docker disk for the builder image, and about 700 MB in this folder for each build (the image is a sparse file: 4 GB long, under 700 MB on disk).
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
| `TINNOX_WIFI_FILE` | test, optional | The Wi-Fi file (section 4). Default `infra/player-image/local/wifi.env` when it exists; without one the image has Ethernet only |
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
2. Find the card. Run `diskutil list` **before** inserting it and again **after**: the card is the new disk, marked `(external, physical)`, about the card's size (a little under 64 GB for a 64 GB card). Note its number `N` from `/dev/diskN`. If you are not sure, stop: the next steps erase that disk.
3. `diskutil unmountDisk /dev/diskN`
4. `sudo dd if=tinnox-player-<variant>.img of=/dev/rdiskN bs=4m` (the `r` makes it much faster; press Ctrl+T to see progress). About 4 GB is written.
5. macOS cannot read the Linux partitions and offers to **Initialize** the disk: choose **Ignore** or **Eject**, never Initialize, which would erase the card.
6. `diskutil eject /dev/diskN`

Raspberry Pi Imager works too ("Choose OS", "Use custom", the `.img` file). Answer **No** when it offers to apply OS customisation: the image does not use Imager's first-boot settings.

## 4. Wi-Fi (test build)

The Pi has no Ethernet cable today, so the test build joins one Wi-Fi network:

1. `mkdir -p infra/player-image/local && cp infra/player-image/wifi.env.example infra/player-image/local/wifi.env`
2. Put your network name and password in `local/wifi.env` (git ignores `local/`).
3. Build the test image again.

The file is read line by line, never run as a script, and only its path is a build variable, so the name and password do not appear in the build's printed output. The profile is WPA2 personal, the country is `AU`. The field build ignores the file: step 14 brings Wi-Fi from a first-boot configuration.

## 5. Check it on the Pi

Not yet done (status above). Insert the card, connect HDMI, power on.

Test build, from the Mac:

1. **It boots.** Within a minute or two the screen shows a text console and `tinnox-player login:`. No desktop; that is expected.
2. **It is on the network.** `ping tinnox-player.local`
3. **SSH works with the key only.** `ssh tinnox@tinnox-player.local` logs in. `ssh -o PubkeyAuthentication=no tinnox@tinnox-player.local` is refused with `Permission denied (publickey)`.
4. **Three partitions, `/data` separate and grown.** `lsblk -o NAME,SIZE,FSTYPE,LABEL,MOUNTPOINTS /dev/mmcblk0` shows `mmcblk0p1` vfat `BOOT` on `/boot/firmware`, `mmcblk0p2` ext4 `ROOT` (3G) on `/`, and `mmcblk0p3` ext4 `DATA` on `/data`, about 55G on a 64 GB card. `df -h /data` agrees.
5. **The grow ran.** `systemctl status tinnox-grow-data.service` is `active (exited)`, and `journalctl -b -u tinnox-grow-data -u systemd-growfs@data` shows the partition and the file system grown. After a restart it says the partition already reaches the end.
6. **`/data` is writable and survives a restart.** `sudo sh -c 'date > /data/probe'`, then `sudo reboot`, then `cat /data/probe` shows the time, and `sudo rm /data/probe`.
7. **Nothing failed.** `systemctl --failed` lists nothing; `timedatectl` shows `Australia/Sydney` and a synchronised clock.

Field build: it should boot to the same login prompt, where nobody can log in (no password, no SSH). With an Ethernet cable, `nc -vz <its address> 22` is refused. The port scan of L4 is step 4's.

Report anything that differs, with a photo of the screen if it does not reach the login prompt.

## 6. The layout

| # | Label | Type | Size in the image | Mounted at | Notes |
|---|---|---|---|---|---|
| 1 | `BOOT` | vfat | 512 MiB | `/boot/firmware` | Firmware, kernel, initramfs, `config.txt`, `cmdline.txt`, as Raspberry Pi OS |
| 2 | `ROOT` | ext4 | 3 GiB | `/` | About 740 MiB used today. Fixed: it never grows. Step 4 makes it read-only |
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
| Account `tinnox` | No password; `sudo` without a password | No password; no sudo grant |
| Use | Development, on our own network | Sites; never with SSH |

The account has no password on either build, so it cannot log in at the console. On the test build, sudo without a password is the only way to administer the device over SSH. On the field build the `sudo` program is present (Raspberry Pi's EEPROM updater needs it through `raspi-utils`), but nobody may use it.

`recipe/layer/tinnox-base.d/hooks/postbuild10-check-variant` fails the build when a field build has an SSH server, an mDNS responder, a network profile or a sudo grant, or when a test build lacks key-only SSH and a key. On both builds it also fails unless the password fields of `root` and `tinnox` in `/etc/shadow` are locked (`!` or `*`) and no getty unit or drop-in has `--autologin`. Step 4 does the real hardening of the field build and proves it with a port scan.

## 8. How the recipe is laid out, and where later steps attach

| Path | What |
|---|---|
| `build.sh` | The one entry command: builds the builder image, runs rpi-image-gen in it, copies out and inspects the result |
| `Dockerfile` | The builder: `debian:trixie` by digest, rpi-image-gen at a pinned commit, its host packages |
| `recipe/` | rpi-image-gen's source directory (`-S`): `config/` (the two builds and what they share), `layer/` (`tinnox-base`, `tinnox-test-access`) and `image/` (the disk layout) |
| `wifi.env.example` | The form of the Wi-Fi file |

- **Step 3 (kiosk), step 4 (hardening), step 11 (supervisor):** each adds a layer under `recipe/layer/` and names it in the `layer:` section of `recipe/config/tinnox-common.yaml`. Step 4 changes the root's line in the `/etc/fstab` that `recipe/image/tinnox-data/tinnox-image.d/hooks/preimage10-layout` writes. Step 3 should check the root's free space (section 6) once Chromium is in.
- **Step 13 (CI):** rpi-image-gen's own CI builds on GitHub's `ubuntu-24.04-arm` runners, natively. `build.sh` needs only Docker there; whether a privileged container is allowed on those runners is unverified. The outputs to publish are the `.img` (compressed), its SHA-256 and the `manifest`.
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
