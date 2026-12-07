#!/usr/bin/env bash
# Run by check-large-media.sh in the builder container (privileged, no network), with the image's
# directory at /img and this directory at /check. Starts the image's own supervisor and the
# image's own kiosk-browser, as their users, in the image's root, and has a page do with a 64 MiB
# media file what the device player does with a video (README.md 17.6, board cards CMS-62 and
# CMS-59):
#   1. read it whole as a blob, as a download is held before it is stored. With Chromium's
#      profile in RAM this failed on the Pi;
#   2. store it through the supervisor's asset interface;
#   3. play it three times from the supervisor's media address, each time to the end.
# The writes to the card are measured between the steps: playing must write next to nothing.
# When the player gave the element a blob of the file instead, Chromium wrote the whole file to
# its profile at every play (77 GB a day on the bench Pi, 7 December 2026).
# Then starts kiosk-browser again as the device does when the setup refused the installer's file,
# with a lock left in the profile under the device's former name (README.md 17.6). Exits 0 when
# all of that held.
#
# What stands in for the device: the image's root, read-only under an overlay in RAM; /data, an
# ext4 file system of its own (the card), so that what is written to it can be counted as on the
# Pi, from the device's sectors written; /run/user/<kiosk uid>, a tmpfs as logind makes it; a
# socket that listens where the compositor's would; the supervisor of the image's factory
# release, started by hand on 127.0.0.1:7421 with index.html here as its bundle, in place of the
# player's; and Chromium run headless and without its sandbox (the container gives the kiosk user
# no user namespaces) by a wrapper that drops the display and GPU flags, sends the page's console
# to the log, and keeps every other flag kiosk-browser gives, the profile and the cache among them.
#
# What it does not show: the player's own code (apps/player-web/src/platform/no-playback-blob.test.ts
# holds that playback asks for no blob), a video codec (the file is PCM sound, which the builder
# can make with no encoder; to the browser's loader, cache and blob store a media file is bytes),
# and the Pi's own rate, which README.md 17.10 records.
set -euo pipefail

image=$1
size=$((64 * 1024 * 1024))
plays=3
# The most the three plays may write to the card: a quarter of one copy of the file. The profile's
# own housekeeping in that time was under 1 MiB; one blob of the file is 64 MiB.
play_limit=$((16 * 1024 * 1024))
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
sup_uid=$(awk -F: '$1 == "tinnox-supervisor" { print $3 }' /r/etc/passwd)
sup_gid=$(awk -F: '$1 == "tinnox-supervisor" { print $4 }' /r/etc/passwd)
[[ -n $sup_uid && -n $sup_gid ]] || fail "the image has no tinnox-supervisor user"

# The card: a file system of its own on a loop device, whose count of sectors written is what
# /sys/block/mmcblk0/stat counts on the Pi. Its inode tables and journal are written at once, so
# that nothing of making it is written later, between two readings. 16 GiB, in a sparse file:
# Chromium refuses to hold a large body as a blob at all (the read fails, "Failed to fetch") when
# the file system of its profile has less than some 4 to 5 GiB free. Step 1 failed here, for 32 MiB
# as for 64, on a file system of 4 GiB and on one of 32 GiB with 2 GiB left, and passed with 5 GiB;
# that, and no property of a RAM file system, is why the profile could not stay in the session's
# runtime directory (CMS-62; README.md 17.5).
truncate -s 16G /card.img
mkfs.ext4 -q -F -N 65536 -E lazy_itable_init=0,lazy_journal_init=0 /card.img
mount -o loop /card.img /card
card_dev=$(findmnt -n -o SOURCE /card)
card_stat=/sys/block/${card_dev#/dev/}/stat
[[ -r $card_stat ]] || fail "no $card_stat to count the card's writes from"
written() { # bytes written to the card so far, everything dirty included
  sync -f /card
  awk '{ print $7 * 512 }' "$card_stat"
}
mib() { echo "$((($1 + 524288) / 1048576)) MiB"; }

# /data as tinnox-data-dirs.service leaves it, with the image's own player.conf.
mkdir -p /card/kiosk /card/tinnox /card/supervisor
chown "$uid:$gid" /card/kiosk
chmod 0700 /card/kiosk /card/supervisor
chown "$sup_uid:$sup_gid" /card/supervisor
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
# 800 MiB and at 4 GiB alike, and with /data itself on a tmpfs too: too little free space for
# Chromium to keep a large blob (see the card above).
mount -t tmpfs -o "size=800m,mode=0700,uid=$uid,gid=$gid" tmpfs "/r/run/user/$uid"

# A kiosk-browser to try instead of the image's (check-large-media.sh's second argument).
if [[ -f /override/kiosk-browser ]]; then
  install -m 0755 /override/kiosk-browser /r/usr/libexec/tinnox/kiosk-browser
  echo "check-large-media: kiosk-browser from the working tree, not the image's"
fi

# The page and the file, as the supervisor's bundle: in RAM, so only what the browser and the
# supervisor do with them reaches the card.
work=/r/srv/large-media
mkdir -p "$work"
cp /check/index.html "$work/"
python3 /check/make-wav.py "$work/large.bin" "$size"
want=$(sha256sum "$work/large.bin" | cut -d' ' -f1)

mv /r/usr/lib/chromium/chromium /r/usr/lib/chromium/chromium.image
cat > /r/usr/lib/chromium/chromium << 'WRAPPER'
#!/bin/bash
# check-large-media: kiosk-browser's Chromium, headless, with the page's console on stderr. Keeps
# every flag but the display's and the GPU's, and records them.
args=()
for arg in "$@"; do
  case $arg in
    --ozone-platform=* | --kiosk | --use-angle=* | --enable-gpu-rasterization) ;;
    *) args+=("$arg") ;;
  esac
done
printf '%s\n' "$@" > /tmp/large-media-argv
exec /usr/lib/chromium/chromium.image --headless=new --no-sandbox --enable-logging=stderr "${args[@]}"
WRAPPER
chmod 0755 /r/usr/lib/chromium/chromium

# The supervisor of the image's factory release, as its own user, with its data on the card as on
# the device and the page above as its bundle. Its log is the journal's part: not on the card here.
supervisor=/opt/tinnox/factory/supervisor/main.js
[[ -f /r$supervisor ]] || fail "the image has no $supervisor"
chroot /r setpriv --reuid="$sup_uid" --regid="$sup_gid" --clear-groups env -i \
  PATH=/usr/bin:/bin TINNOX_SUPERVISOR_PORT=7421 TINNOX_SUPERVISOR_DATA_DIR=/data/supervisor \
  TINNOX_SUPERVISOR_BUNDLE_DIR=/srv/large-media \
  /usr/bin/node "$supervisor" > /tmp/supervisor.log 2>&1 &
# chroot, setpriv and env each become the next: this is Node.
supervisor_pid=$!
for _ in $(seq 1 100); do
  grep -q '"event":"media_opened"' /tmp/supervisor.log && break
  sleep 0.1
done
grep -q '"event":"media_opened"' /tmp/supervisor.log || {
  sed 's/^/check-large-media: supervisor: /' /tmp/supervisor.log >&2
  fail "the image's supervisor did not start"
}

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
at_start=$(written)
chroot --userspec="$uid:$gid" /r env -i HOME=/data/kiosk PATH=/usr/bin:/bin LANG=C.UTF-8 \
  /usr/libexec/tinnox/kiosk-browser > /tmp/kiosk-browser.log 2>&1 &

# The page's report: its lines on Chromium's console. Waits for one that starts with $1 (or says
# that the page failed), for at most $2 seconds, and prints it.
said() {
  local line=''
  for _ in $(seq 1 "$2"); do
    line=$(sed -n 's/.*CHECK-LARGE-MEDIA \(\('"$1"'\|failed\)[^"]*\)".*/\1/p' /tmp/kiosk-browser.log | head -n 1)
    [[ -n $line ]] && break
    sleep 1
  done
  printf '%s\n' "$line"
}
# The bytes the supervisor has read so far. It logs no read that goes well, so this is how the
# plays are seen to come from it: each streams the file from the supervisor's own copy.
supervisor_read() {
  awk '$1 == "rchar:" { print $2 }' "/proc/$supervisor_pid/io"
}

# 1. The blob.
report=$(said read 120)
profile=$(sed -n 's/^--user-data-dir=//p' /r/tmp/large-media-argv 2> /dev/null || true)
echo "check-large-media: Chromium's profile: ${profile:-none}"
if [[ $report != "read $size $want" ]]; then
  grep 'kiosk-browser:' /tmp/kiosk-browser.log | tail -n 5 | sed 's/^/check-large-media: /' >&2 || true
  tail -n 5 /tmp/supervisor.log | sed 's/^/check-large-media: supervisor: /' >&2
  fail "the page could not read a $((size / 1048576)) MiB asset as a blob (it reported: ${report:-nothing within 120 s})"
fi
after_read=$(written)
echo "check-large-media: the page read a $((size / 1048576)) MiB asset as a blob, whole; the card took $(mib $((after_read - at_start))) meanwhile"
if [[ -n $profile && -d /r$profile ]]; then
  echo "check-large-media: the profile holds $(du -sh "/r$profile" | cut -f1) after the read"
fi
# The control of step 3's measure: Chromium keeps a blob this large in a file of its profile, so
# the count must have seen about one copy of it. If it has not, the count is blind (the profile
# is not on the card, or Chromium keeps blobs elsewhere now) and step 3 would prove nothing.
((after_read - at_start >= size / 2)) ||
  fail "the card's count did not see the blob's copy in the profile ($(mib $((after_read - at_start))) for a $((size / 1048576)) MiB blob): the measure of the plays would be blind"

# 2. The store.
touch "$work/go-store.txt"
report=$(said stored 120)
[[ $report == stored ]] ||
  fail "the page could not store the asset through the supervisor (it reported: ${report:-nothing within 120 s})"
after_store=$(written)
echo "check-large-media: the supervisor stored it; the card took $(mib $((after_store - after_read)))"

# 3. The plays.
read_before=$(supervisor_read)
touch "$work/go-play.txt"
report=$(said played 420)
after_plays=$(written)
streamed=$(($(supervisor_read) - read_before))
refused=$(grep -c '"code":"fetch_\(site\|dest\)_refused"' /tmp/supervisor.log || true)
((refused == 0)) ||
  fail "the supervisor refused $refused requests of the page's media elements: this Chromium does not send the Sec-Fetch-Site and Sec-Fetch-Dest the media address requires"
[[ $report == "played $plays "* ]] || {
  tail -n 5 /tmp/supervisor.log | sed 's/^/check-large-media: supervisor: /' >&2
  fail "the page could not play the asset $plays times from the supervisor's media address (it reported: ${report:-nothing within 420 s})"
}
took=$((after_plays - after_store))
echo "check-large-media: the page played it $plays times to the end (${report##* } s each), streaming $(mib "$streamed") from the supervisor's media address; the card took $(mib "$took") meanwhile"
((took <= play_limit)) ||
  fail "playing a stored $((size / 1048576)) MiB asset $plays times wrote $(mib "$took") to the card (at most $(mib "$play_limit")): the browser keeps a copy of what it plays"
((streamed >= plays * size)) ||
  fail "the supervisor read $(mib "$streamed") for $plays plays of a $((size / 1048576)) MiB asset: a play did not stream the file from it"
if [[ -n $profile && -d /r$profile ]]; then
  echo "check-large-media: the profile holds $(du -sh "/r$profile" | cut -f1) after the plays"
fi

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
