#!/usr/bin/env bash
# Run by check-large-media.sh in the builder container (privileged, no network), with the image's
# directory at /img and this directory at /check. Starts the image's own kiosk-browser, as the
# kiosk user, in the image's root, and has the page read a 64 MiB body as a blob the way the device
# player reads an asset (README.md 17.5, board card CMS-62). Then starts kiosk-browser again as
# the device does when the setup refused the installer's file, with a lock left in the profile
# under the device's former name (README.md 17.6). Exits 0 when the page read the body whole and
# the not-set-up page stayed up.
#
# What stands in for the device: the image's root, read-only under an overlay in RAM; /data, a
# directory on the container's disk (the card); /run/user/<kiosk uid>, a tmpfs as logind makes it;
# a socket that listens where the compositor's would; server.py in place of the supervisor on
# 127.0.0.1:7421; and Chromium run headless and without its sandbox (the container gives the kiosk
# user no user namespaces) by a wrapper that drops the display and GPU flags and keeps every other
# flag kiosk-browser gives, the profile and the cache among them.
set -euo pipefail

image=$1
size=$((64 * 1024 * 1024))
fail() {
  echo "check-large-media: $*" >&2
  exit 1
}

start() { # partition index: its offset in bytes
  sfdisk --json "$image" | python3 -c "import json, sys; print(json.load(sys.stdin)['partitiontable']['partitions'][$1]['start'] * 512)"
}

mkdir -p /lower /upper /r /card
mount -o ro,loop,offset="$(start 1)" "$image" /lower
mount -t tmpfs -o size=1g tmpfs /upper
mkdir /upper/u /upper/w
mount -t overlay overlay -o lowerdir=/lower,upperdir=/upper/u,workdir=/upper/w /r

uid=$(awk -F: '$1 == "kiosk" { print $3 }' /r/etc/passwd)
gid=$(awk -F: '$1 == "kiosk" { print $4 }' /r/etc/passwd)
[[ -n $uid && -n $gid ]] || fail "the image has no kiosk user"

# /data as tinnox-data-dirs.service leaves it, with the image's own player.conf.
mkdir -p /card/kiosk /card/tinnox
chown "$uid:$gid" /card/kiosk
chmod 0700 /card/kiosk
debugfs -R "cat /tinnox/player.conf" "$image?offset=$(start 2)" > /card/tinnox/player.conf 2> /dev/null
grep -qx 'TINNOX_PLAYER_URL=http://127.0.0.1:7421/' /card/tinnox/player.conf ||
  fail "the image's player.conf is not the supervisor's address"
mount --bind /card /r/data

mount -t proc proc /r/proc
mount -t sysfs sys /r/sys
mount --rbind /dev /r/dev
mount -t tmpfs tmpfs /r/run
mkdir -p "/r/run/user/$uid"
# The size logind gives an 8 GB Pi 5 (10 % of RAM). With the profile here the read failed at
# 800 MiB and at 4 GiB alike, and with /data itself on a tmpfs too: the file system, not its size.
mount -t tmpfs -o "size=800m,mode=0700,uid=$uid,gid=$gid" tmpfs "/r/run/user/$uid"

# A kiosk-browser to try instead of the image's (check-large-media.sh's second argument).
if [[ -f /override/kiosk-browser ]]; then
  install -m 0755 /override/kiosk-browser /r/usr/libexec/tinnox/kiosk-browser
  echo "check-large-media: kiosk-browser from the working tree, not the image's"
fi

work=/r/srv/large-media
mkdir -p "$work"
cp /check/server.py /check/index.html "$work/"
head -c "$size" /dev/urandom > "$work/large.bin"
want=$(sha256sum "$work/large.bin" | cut -d' ' -f1)

mv /r/usr/lib/chromium/chromium /r/usr/lib/chromium/chromium.image
cat > /r/usr/lib/chromium/chromium << 'WRAPPER'
#!/bin/bash
# check-large-media: kiosk-browser's Chromium, headless. Keeps every flag but the display's and the
# GPU's, and records them.
args=()
for arg in "$@"; do
  case $arg in
    --ozone-platform=* | --kiosk | --use-angle=* | --enable-gpu-rasterization) ;;
    *) args+=("$arg") ;;
  esac
done
printf '%s\n' "$@" > /tmp/large-media-argv
exec /usr/lib/chromium/chromium.image --headless=new --no-sandbox "${args[@]}"
WRAPPER
chmod 0755 /r/usr/lib/chromium/chromium

chroot /r python3 /srv/large-media/server.py &
# The compositor's socket: kiosk-browser waits for one that a process listens on.
compositor() {
  rm -f "/r/run/user/$uid/wayland-0"
  chroot --userspec="$uid:$gid" /r python3 -c "
import socket, time
s = socket.socket(socket.AF_UNIX)
s.bind('/run/user/$uid/wayland-0')
s.listen()
time.sleep(600)
" &
}
compositor
chroot --userspec="$uid:$gid" /r env -i HOME=/data/kiosk PATH=/usr/bin:/bin LANG=C.UTF-8 \
  /usr/libexec/tinnox/kiosk-browser > /tmp/kiosk-browser.log 2>&1 &

report=''
for _ in $(seq 1 120); do
  report=$(cat "$work/report.txt" 2> /dev/null || true)
  [[ -n $report ]] && break
  sleep 1
done

profile=$(sed -n 's/^--user-data-dir=//p' /r/tmp/large-media-argv 2> /dev/null || true)
echo "check-large-media: Chromium's profile: ${profile:-none}"
if [[ -n $profile && -d /r$profile ]]; then
  echo "check-large-media: it holds $(du -sh "/r$profile" | cut -f1) after the read"
fi
if [[ $report != "read $size $want" ]]; then
  grep 'kiosk-browser:' /tmp/kiosk-browser.log | tail -n 5 | sed 's/^/check-large-media: /' >&2 || true
  fail "the page could not read a $((size / 1048576)) MiB asset as a blob (it reported: ${report:-nothing within 120 s})"
fi
echo "check-large-media: the page read a $((size / 1048576)) MiB asset as a blob, whole"

# The page that says the player is not set up (README.md 18.1), with a lock in the profile that
# Chromium left under the device's former name. The device takes another name when the setup
# refuses the installer's file, and Chromium refuses a profile locked on "another computer" (exit
# 21): on the Pi the screen stayed black instead (6 December 2026). The page must start all the
# same, and stay up.
chroot /r pkill -KILL -u "$uid" || true
sleep 1
rm -f /r/tmp/large-media-argv
compositor
mkdir -p /r/run/tinnox /card/kiosk/chromium
echo invalid > /r/run/tinnox/setup-status
chown "$uid:$gid" /card/kiosk/chromium
ln -sfn tinnox-former-name-867 /card/kiosk/chromium/SingletonLock
chroot --userspec="$uid:$gid" /r env -i HOME=/data/kiosk PATH=/usr/bin:/bin LANG=C.UTF-8 \
  /usr/libexec/tinnox/kiosk-browser > /tmp/kiosk-browser-setup.log 2>&1 &
started=''
for _ in $(seq 1 40); do
  if [[ $(tail -n 1 /r/tmp/large-media-argv 2> /dev/null) == data:text/html* ]]; then
    started=y
    break
  fi
  sleep 1
done
[[ -n $started ]] || fail "kiosk-browser did not start Chromium on the not-set-up page within 40 s"
sleep 10
if ! chroot /r pgrep -u "$uid" -f chromium.image > /dev/null; then
  grep -E 'kiosk-browser:|in use by another|SingletonLock' /tmp/kiosk-browser-setup.log | tail -n 5 |
    sed 's/^/check-large-media: /' >&2 || true
  fail "Chromium did not stay up on the not-set-up page with a lock from the device's former name in its profile"
fi
echo "check-large-media: the not-set-up page is up, with a lock from the device's former name left in the profile"
