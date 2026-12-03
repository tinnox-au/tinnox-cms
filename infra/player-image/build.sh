#!/usr/bin/env bash
# Builds the TINNOX player image for a Raspberry Pi 5, inside Docker (README.md here).
#
#   TINNOX_SSH_PUBKEY=~/.ssh/id_ed25519.pub infra/player-image/build.sh test
#   infra/player-image/build.sh field
#
# test   key-only SSH for the public key TINNOX_SSH_PUBKEY names (required), mDNS, and a
#        Wi-Fi profile from TINNOX_WIFI_FILE (default: local/wifi.env here, if it exists;
#        `none` for no profile whatever local/wifi.env holds, as ci.sh builds).
# field  no SSH server, no mDNS responder, no Wi-Fi profile, no sudo grant.
# TINNOX_HOSTNAME sets the host name (default tinnox-player).
#
# The image and what describes it go to out/<variant>/ here, which git ignores. rpi-image-gen's
# host tools stay in the Docker volume tinnox-player-image-work (`docker volume rm` frees it).
# Runs on macOS's own bash 3.2 and needs nothing but Docker; it never asks for sudo.
set -euo pipefail

usage() {
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 64
}

here=$(cd "$(dirname "$0")" && pwd)
variant=${1:-}
case $variant in
  test | field) ;;
  *) usage ;;
esac

builder=tinnox-player-image-builder
volume=tinnox-player-image-work
hostname=${TINNOX_HOSTNAME:-tinnox-player}
if ! printf '%s' "$hostname" | grep -Eq '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'; then
  echo "build.sh: TINNOX_HOSTNAME must be lower-case letters, digits and hyphens" >&2
  exit 64
fi
# The repository commit the recipe came from, marked -dirty when the working tree differs.
version=$(git -C "$here" describe --always --dirty --abbrev=12 2>/dev/null || date -u +%Y%m%d%H%M%S)

out="$here/out/$variant"
# The build writes here and is moved to $out only when it succeeded, so a failed build keeps
# the last good image.
staging="$here/out/.$variant.new"
container="tinnox-player-image-$variant-$$"
mkdir -p "$here/out"
# What the container reads from the Mac: the public key and the Wi-Fi file, copied here so
# that only these two files are shared with it, read-only.
inputs=$(mktemp -d "$here/out/.inputs.XXXXXX")
chmod 700 "$inputs"

# On any exit (success, failure, Ctrl+C): stop the container if it still runs, remove what it
# left in the work volume (the file system holds the Wi-Fi password and the key), the inputs
# and an unfinished build.
ran=no
cleanup() {
  trap - EXIT INT TERM
  if [ "$ran" = yes ]; then
    docker rm -f "$container" > /dev/null 2>&1 || true
    # The container's own cleanup does not run when it is killed.
    docker run --rm --volume "$volume:/work" --env "VARIANT=$variant" "$builder" \
      bash -c 'rm -rf /work/"$VARIANT"/chroot-* /work/"$VARIANT"/image-* /work/"$VARIANT"/deploy-*' \
      > /dev/null 2>&1 || true
  fi
  rm -rf "$inputs" "$staging"
}
trap cleanup EXIT
trap 'echo "build.sh: interrupted" >&2; exit 130' INT
trap 'exit 143' TERM

overrides="IGconf_artefact_version=$version IGconf_device_hostname=$hostname"
if [ "$variant" = test ]; then
  key=${TINNOX_SSH_PUBKEY:-}
  if [ -z "$key" ] || [ ! -f "$key" ]; then
    echo "build.sh: the test build needs TINNOX_SSH_PUBKEY, the path of an SSH public key" >&2
    exit 64
  fi
  if grep -q 'PRIVATE KEY' "$key"; then
    echo "build.sh: $key is a private key; give the .pub file" >&2
    exit 64
  fi
  if ! grep -Eq '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh.com|sk-ecdsa-sha2-nistp256@openssh.com) ' "$key"; then
    echo "build.sh: $key does not look like an SSH public key" >&2
    exit 64
  fi
  cp "$key" "$inputs/authorized_keys"
  overrides="$overrides IGconf_ssh_pubkey_user1=/run/tinnox-input/authorized_keys"

  wifi=${TINNOX_WIFI_FILE:-$here/local/wifi.env}
  if [ "$wifi" = none ]; then
    echo "build.sh: TINNOX_WIFI_FILE=none: the image will have Ethernet only"
  elif [ -f "$wifi" ]; then
    cp "$wifi" "$inputs/wifi.env"
    overrides="$overrides IGconf_tinnox_wifi_file=/run/tinnox-input/wifi.env"
    echo "build.sh: Wi-Fi profile from $wifi"
  elif [ -n "${TINNOX_WIFI_FILE:-}" ]; then
    echo "build.sh: TINNOX_WIFI_FILE names $wifi, which does not exist" >&2
    exit 64
  else
    echo "build.sh: no Wi-Fi file ($here/local/wifi.env): the image will have Ethernet only"
  fi
fi

started=$(date +%s)
echo "build.sh: building the builder image $builder"
docker build --quiet --tag "$builder" - < "$here/Dockerfile" > /dev/null

rm -rf "$staging"
mkdir -p "$staging"
echo "build.sh: building the $variant image $version"
# In the background with `wait`, so that Ctrl+C runs the cleanup at once: bash runs a trap
# only after its foreground command ends, and the container ignores the interrupt.
ran=yes
docker run --rm --privileged --name "$container" \
  --volume "$volume:/work" \
  --volume "$here/recipe:/opt/tinnox-recipe:ro" \
  --volume "$inputs:/run/tinnox-input:ro" \
  --volume "$staging:/out" \
  --env "VARIANT=$variant" \
  --env "OVERRIDES=$overrides" \
  --env "OWNER=$(id -u):$(id -g)" \
  "$builder" bash -c '
    set -euo pipefail
    work=/work/$VARIANT
    # The tools rpi-image-gen builds for itself are kept between builds; the file system, the
    # image and its outputs never are, whether the build succeeds or not.
    clean() { rm -rf "$work"/chroot-* "$work"/image-* "$work"/deploy-*; }
    # On Linux, what this container writes to /out belongs to root on the host. Hand it to whoever
    # started the build, whether the build succeeds or not, so the host can restrict the test
    # image and move or remove the files. Docker Desktop on a Mac maps the owner by itself.
    finish() {
      clean
      chown -R "$OWNER" /out || echo "build.sh: could not hand /out to $OWNER" >&2
    }
    mkdir -p "$work"
    clean
    trap finish EXIT
    # shellcheck disable=SC2086 # OVERRIDES is a list of key=value words without spaces
    ./rpi-image-gen build -S /opt/tinnox-recipe -c "tinnox-$VARIANT.yaml" -B "$work" -- $OVERRIDES
    # Nothing may come from PyPI (the Dockerfile makes pip index-free): its HTTP cache stays empty.
    if find "$work" -path "*pip-cache/http*" -type f | grep -q .; then
      echo "build.sh: pip downloaded something" >&2
      exit 1
    fi
    deploy=$(echo "$work"/deploy-*)
    image=$(echo "$deploy"/*.img)
    [ -f "$image" ] || { echo "build.sh: no image in $deploy" >&2; exit 1; }
    cp --sparse=always "$deploy"/* /out/
    cp "$work"/image-*/layout.env /out/

    # What the image holds, read from the image file itself.
    image=/out/$(basename "$image")
    start() { sfdisk --json "$image" | python3 -c "import json,sys; print(json.load(sys.stdin)[\"partitiontable\"][\"partitions\"][$1][\"start\"] * 512)"; }
    root="$image?offset=$(start 1)"
    data="$image?offset=$(start 2)"
    {
      echo "== partition table"
      sfdisk --list "$image"
      echo
      echo "== /etc/fstab"
      debugfs -R "cat /etc/fstab" "$root" 2>/dev/null
      echo
      echo "== cmdline.txt"
      mtype -i "$image@@$(start 0)" ::cmdline.txt
      # WPA3 (SAE) in the Wi-Fi driver: off on the test build only (README.md section 15).
      if mtype -i "$image@@$(start 0)" ::cmdline.txt | tr -s " " "\n" | grep -qx "brcmfmac.feature_disable=0x2000000"; then
        echo "Wi-Fi WPA3 (SAE): off (brcmfmac.feature_disable=0x2000000)"
      else
        echo "Wi-Fi WPA3 (SAE): driver default"
      fi
      echo
      echo "== file systems"
      for p in root data; do
        eval "dev=\$$p"
        debugfs -R stats "$dev" 2>/dev/null | grep -E "^(Filesystem volume name|Filesystem UUID|Block count|Block size):"
      done
      echo
      echo "== variant $VARIANT"
      for f in /usr/sbin/sshd /usr/sbin/avahi-daemon /usr/bin/sudo /etc/ssh/sshd_config.d/01pubkey-only.conf \
               /usr/lib/systemd/system/tinnox-grow-data.service /etc/systemd/system/data.mount.wants/tinnox-grow-data.service \
               /usr/bin/chromium /usr/bin/labwc /usr/lib/systemd/system/tinnox-compositor.service \
               /usr/lib/systemd/system/tinnox-browser.service /etc/systemd/system/graphical.target.wants/tinnox-compositor.service \
               /etc/chromium/policies/managed/tinnox-kiosk.json; do
        if debugfs -R "stat $f" "$root" 2>/dev/null | grep -q "^Inode:"; then echo "present  $f"; else echo "absent   $f"; fi
      done
      echo "Wi-Fi profiles (names only):"
      debugfs -R "ls /etc/NetworkManager/system-connections" "$root" 2>/dev/null \
        | tr -s " " "\n" | grep "\.nmconnection$" || echo "  none"
      echo
      # The kiosk session (README.md section 14): the address it opens, the Chromium managed
      # policy, the units enabled at boot and the space left on the
      # fixed-size root.
      echo "== kiosk"
      debugfs -R "cat /tinnox/player.conf" "$data" 2>/dev/null | grep "^TINNOX_PLAYER_URL=" || echo "TINNOX_PLAYER_URL: none"
      # The managed policy, parsed: Chromium ignores a file that is not valid JSON.
      debugfs -R "cat /etc/chromium/policies/managed/tinnox-kiosk.json" "$root" 2>/dev/null | python3 -c "
import json, sys
try:
    policy = json.load(sys.stdin)
except ValueError:
    print(\"Chromium policy: not valid JSON\")
    sys.exit(0)
print(\"Chromium policy: valid JSON\")
for key in sorted(policy):
    print(\"policy \" + key + \": \" + json.dumps(policy[key]))
"
      stats=$(debugfs -R stats "$root" 2>/dev/null)
      free=$(printf "%s\n" "$stats" | sed -n "s/^Free blocks: *//p")
      reserved=$(printf "%s\n" "$stats" | sed -n "s/^Reserved block count: *//p")
      bsize=$(printf "%s\n" "$stats" | sed -n "s/^Block size: *//p")
      echo "root file system: $(( (free - reserved) * bsize / 1048576 )) MiB free of $(( $(printf "%s\n" "$stats" | sed -n "s/^Block count: *//p") * bsize / 1048576 )) MiB"
      echo "units enabled in /etc/systemd/system:"
      units=$(mktemp -d)
      debugfs -R "rdump /etc/systemd/system $units" "$root" > /dev/null 2>&1
      (cd "$units/system" && find . \( -path "*.wants/*" -o -path "*.requires/*" -o -path "*.upholds/*" \) | sed "s|^\./|  |" | sort)
      rm -rf "$units"
      echo
      # The hardening of step 4 (README.md section 16): the read-only root on the kernel command
      # line and in the initramfs the firmware loads (the build checks that initramfs holds
      # overlayroot; this checks it is the one on the boot partition), the boot partition and
      # the bind mounts of /etc/fstab, the watchdog, the journal, the firewall and the sandbox.
      echo "== hardening"
      cmdline=$(mtype -i "$image@@$(start 0)" ::cmdline.txt)
      overlay=$(printf "%s\n" "$cmdline" | tr -s " " "\n" | grep "^overlayroot=" || true)
      echo "read-only root: ${overlay:-none}"
      initrd=$(debugfs -R "ls -p /boot" "$root" 2>/dev/null | tr "/" "\n" | grep -m1 "^initrd.img-" || true)
      boot_sum=$(mtype -i "$image@@$(start 0)" ::initramfs_2712 | sha256sum | cut -d" " -f1)
      root_sum=$(debugfs -R "cat /boot/$initrd" "$root" 2>/dev/null | sha256sum | cut -d" " -f1)
      if [ -n "$initrd" ] && [ "$boot_sum" = "$root_sum" ]; then
        echo "initramfs on the boot partition: the root file system /boot/initrd.img (same SHA-256)"
      else
        echo "initramfs on the boot partition: differs from the root file system /boot/initrd.img"
      fi
      fstab=$(debugfs -R "cat /etc/fstab" "$root" 2>/dev/null)
      echo "boot partition: $(printf "%s\n" "$fstab" | awk "\$2 == \"/boot/firmware\" { print \$4 }")"
      printf "%s\n" "$fstab" | awk "\$3 == \"none\" { print \"bind mount: \" \$1 \" on \" \$2 \" (\" \$4 \")\" }"
      machine_id=$(debugfs -R "stat /etc/machine-id" "$root" 2>/dev/null | sed -n "s/.*Size: *\([0-9]*\).*/\1/p" | head -n 1)
      echo "/etc/machine-id size: ${machine_id:-missing}"
      for f in /usr/lib/systemd/system.conf.d/50-tinnox-watchdog.conf /usr/lib/systemd/journald.conf.d/50-tinnox-journal.conf \
               /usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-sandbox.conf \
               /usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-sandbox.conf; do
        debugfs -R "cat $f" "$root" 2>/dev/null | grep -E "^[A-Za-z]+=" | sed "s|^|$(basename "$(dirname "$f")")/$(basename "$f"): |"
      done
      for f in 50-tinnox-panic.conf 50-tinnox-kernel.conf 50-tinnox-network.conf; do
        debugfs -R "cat /usr/lib/sysctl.d/$f" "$root" 2>/dev/null | grep -E "^[a-z]" | sed "s|^|sysctl.d/$f: |"
      done
      kiosk_uid=$(debugfs -R "cat /etc/passwd" "$root" 2>/dev/null | awk -F: "\$1 == \"kiosk\" { print \$3 }")
      debugfs -R "cat /usr/lib/systemd/system/user@$kiosk_uid.service.d/50-tinnox-sandbox.conf" "$root" 2>/dev/null |
        grep -E "^[A-Za-z]+=" | sed "s|^|user@kiosk.service.d/50-tinnox-sandbox.conf: |"
      echo "firewall (/etc/nftables.conf, every line but comments and blank lines):"
      debugfs -R "cat /etc/nftables.conf" "$root" 2>/dev/null | sed -e "s/#.*//" -e "s/^[[:space:]]*//" -e "s/[[:space:]]*\$//" | grep -v "^\$" | sed "s/^/  /" || echo "  none"
      echo "firewall additions (/etc/tinnox/nftables.d):"
      adds=$(mktemp -d)
      debugfs -R "rdump /etc/tinnox $adds" "$root" > /dev/null 2>&1
      find "$adds/tinnox/nftables.d" -type f 2>/dev/null | sort | while read -r f; do echo "  file ${f#"$adds"/tinnox/nftables.d/}"; done
      cat "$adds"/tinnox/nftables.d/* 2>/dev/null | sed -e "s/#.*//" -e "s/^[[:space:]]*//" | grep -v "^\$" | sed "s/^/  /" || echo "  none"
      rm -rf "$adds"
      echo
      # The image never updates the bootloader (README.md section 13): the updater unit masked and
      # wanted by nothing, and no update staged where the bootloader looks for one (the top of
      # the boot partition).
      echo "== bootloader (EEPROM) updates"
      units=$(mktemp -d)
      debugfs -R "rdump /etc/systemd/system $units" "$root" > /dev/null 2>&1
      if [ "$(readlink "$units/system/rpi-eeprom-update.service")" = /dev/null ]; then
        echo "rpi-eeprom-update.service: masked"
      else
        echo "rpi-eeprom-update.service: not masked"
      fi
      wanted=$(cd "$units/system" && find . \( -path "*.wants/*" -o -path "*.requires/*" \) -name "rpi-eeprom-update*" | sed "s|^\./||")
      echo "rpi-eeprom-update.service enabled by: ${wanted:-none}"
      rm -rf "$units"
      staged=$(mdir -i "$image@@$(start 0)" -/ -b :: | grep -iE "^::/(pieeprom|recovery|vl805)[^/]*$" || true)
      echo "staged bootloader update on the boot partition: ${staged:-none}"
    } > /out/inspection.txt
    (cd /out && sha256sum "$(basename "$image")" > "$(basename "$image").sha256")
  ' &
wait $!
ran=no

# The test image holds the Wi-Fi password: readable by its owner only.
if [ "$variant" = test ]; then
  chmod 600 "$staging"/*.img
fi
rm -rf "$out"
mv "$staging" "$out"

elapsed=$(($(date +%s) - started))
echo
cat "$out/inspection.txt"
echo
echo "build.sh: done in $((elapsed / 60)) min $((elapsed % 60)) s. In $out:"
ls -lh "$out"
