#!/usr/bin/env bash
# Run by check-large-media.sh in the builder container (privileged, no network), with the image's
# directory at /img and this directory at /check. Starts the image's own supervisor and the
# image's own kiosk-browser, as their users, in the image's root, and has a page do with a 64 MiB
# media file what the device player does with a video (README.md 17.6, board cards CMS-62, CMS-59
# and CMS-77):
#   1. the start: kiosk-browser must give Chromium its profile, its disk cache and its settings
#      (XDG_CONFIG_HOME) in the session's runtime directory, a tmpfs of the size the image's logind
#      drop-in gives it, and must have emptied what an earlier start left, on the card and in RAM;
#   2. download the file to the supervisor in parts as it arrives, as the player does: the card
#      must take one copy of the file, the supervisor's, and the profile's blob store none. This is
#      also the control of the card's count: it must see at least half of the stored file, or the
#      measure of step 3 would be blind;
#   3. play it three times from the supervisor's media address, each time to the end: neither the
#      card nor the runtime directory may grow by more than a quarter of the file;
#   then, for the record and not for the verdict, which of 1, 4, 16 and 64 MiB Chromium still holds
#      as a blob read from a response with its profile in RAM (until CMS-59 the player read every
#      asset so, and with the profile in RAM a 58 MB video never played on the Pi: CMS-62);
#   4. with the card filled until only the supervisor's reserve (the image's own setting) and
#      96 MiB are free: download a second 64 MiB file in parts, which must be stored, again as
#      one copy; and ask to store one more, which the supervisor must refuse (507).
# The writes to the card are measured between the steps: playing must write next to nothing.
# When the player gave the element a blob of the file instead, Chromium wrote the whole file to
# its profile at every play (77 GB a day on the bench Pi, 7 December 2026).
# Then the fallback: with the runtime directory remounted at 64 MiB, kiosk-browser must put the
# profile and the cache on the card, say so in the journal, and the page must still start. Then
# starts kiosk-browser again as the device does when the setup refused the installer's file, with
# a lock left in the profile under the device's former name (README.md 17.6). Exits 0 when all of
# that held.
#
# What stands in for the device: the image's root, read-only under an overlay in RAM; /data, an
# ext4 file system of its own (the card), so that what is written to it can be counted as on the
# Pi, from the device's sectors written; /run/user/<kiosk uid>, a tmpfs as logind makes it, of the
# size the image's logind drop-in sets; a socket that listens where the compositor's would; the
# supervisor of the image's factory release, started by hand on 127.0.0.1:7421 with index.html
# here as its bundle, in place of the player's; and Chromium run headless and without its sandbox
# (the container gives the kiosk user no user namespaces) by a wrapper that drops the display and
# GPU flags, sends the page's console to the log, and keeps every other flag kiosk-browser gives,
# the profile and the cache among them.
#
# What it does not show: the player's own code (apps/player-web/src/platform/no-playback-blob.test.ts
# holds that playback asks for no blob and that the device's store takes a download in parts;
# device-stores.contract.test.ts runs that store against a real supervisor), a video codec (the file is PCM sound, which the builder
# can make with no encoder; to the browser's loader, cache and blob store a media file is bytes),
# the GPU, logind sizing the directory itself, and the Pi's own rate, which pi-card-writes.sh
# measures (README.md 17.9, 17.10).
set -euo pipefail

image=$1
size=$((64 * 1024 * 1024))
plays=3
# The most the three plays may write to the card, and the most the runtime directory (the
# profile, the cache and the settings, in RAM) may grow by meanwhile: a quarter of one copy of the
# file. The profile's own housekeeping in that time was under 1 MiB; one blob of the file is 64 MiB.
play_limit=$((16 * 1024 * 1024))
# The most a download may write to the card beyond the file itself (the supervisor's one copy):
# the same quarter. A second copy, in the profile's blob store, is 64 MiB more.
download_slack=$((16 * 1024 * 1024))
# The parts of a download: the page sends 4 MiB at a time, as the player does.
parts=$((size / (4 * 1024 * 1024)))
# What step 4 leaves free on the card beyond the supervisor's reserve: room for the second file
# and not for a third.
full_headroom=$((96 * 1024 * 1024))
# The record after step 3: the sizes, in MiB, the page tries to read whole as a blob.
ladder='1 4 16'
# The runtime directory's size for the fallback: under the 128 MiB free kiosk-browser asks of it.
fallback_size=64m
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
# that nothing of making it is written later, between two readings. 16 GiB, in a sparse file, the
# size of a small card (step 4 fills it). Until CMS-77 the check's first step read a blob into a
# profile on this file system, and Chromium refuses to hold a large body as a blob at all (the read
# fails, "Failed to fetch") when the file system of its profile has less than some 4 to 5 GiB free:
# that read failed here, for 32 MiB as for 64, on a file system of 4 GiB and on one of 32 GiB with
# 2 GiB left, and passed with 5 GiB; that, and no property of a RAM file system, is why the profile
# could not stay in the runtime directory while the player read blobs (CMS-62; README.md 17.5).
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
card_free() { # bytes of the card an unprivileged process may still use, as statfs says
  df --output=avail -B1 /card | tail -n 1 | tr -d ' '
}
ram_used() { # bytes taken in the runtime directory, the kiosk's tmpfs
  df --output=used -B1 "/r/run/user/$uid" | tail -n 1 | tr -d ' '
}
blob_store() { # bytes in the blob store of Chromium's profile; 0 when it has none
  local dir=/r$profile/Default/blob_storage
  if [[ -n $profile && -d $dir ]]; then du -sb "$dir" | cut -f1; else echo 0; fi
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
# The size the image's logind drop-in gives the runtime directory (RuntimeDirectorySize, CMS-77):
# the profile, the cache and the settings must fit in it.
runtime_size=$(sed -n 's/^RuntimeDirectorySize=\([0-9][0-9]*[KMG]\)$/\1/p' \
  /r/usr/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf)
[[ -n $runtime_size ]] || fail "the image's logind drop-in sets no fixed RuntimeDirectorySize"
mount -t tmpfs -o "size=$runtime_size,mode=0700,uid=$uid,gid=$gid" tmpfs "/r/run/user/$uid"
echo "check-large-media: the runtime directory /run/user/$uid is a tmpfs of $runtime_size, as the image's logind drop-in sets"

# A kiosk-browser to try instead of the image's (check-large-media.sh's second argument).
if [[ -f /override/kiosk-browser ]]; then
  install -m 0755 /override/kiosk-browser /r/usr/libexec/tinnox/kiosk-browser
  echo "check-large-media: kiosk-browser from the working tree, not the image's"
fi
# A supervisor to try instead of the image's (its third argument): a release's supervisor directory.
if [[ -f /override/supervisor/main.js ]]; then
  rm -rf /r/opt/tinnox/factory/supervisor
  cp -r /override/supervisor /r/opt/tinnox/factory/supervisor
  echo "check-large-media: supervisor from the working tree, not the image's"
fi

# The page and the file, as the supervisor's bundle: in RAM, so only what the browser and the
# supervisor do with them reaches the card.
work=/r/srv/large-media
mkdir -p "$work"
cp /check/index.html "$work/"
python3 /check/make-wav.py "$work/large.bin" "$size"
want=$(sha256sum "$work/large.bin" | cut -d' ' -f1)
# The smaller files of the blob record, cut from the first: blob-<MiB>.bin.
for mib_size in $ladder; do
  head -c $((mib_size * 1024 * 1024)) "$work/large.bin" > "$work/blob-$mib_size.bin"
done
# The second file, for the nearly full card; and each file's SHA-256, which the player has from
# the manifest and the page reads here, since a download in parts names its hash before its bytes.
python3 /check/make-wav.py "$work/second.bin" "$size"
want_second=$(sha256sum "$work/second.bin" | cut -d' ' -f1)
echo "$want" > "$work/large.bin.sha256"
echo "$want_second" > "$work/second.bin.sha256"

mv /r/usr/lib/chromium/chromium /r/usr/lib/chromium/chromium.image
cat > /r/usr/lib/chromium/chromium << 'WRAPPER'
#!/bin/bash
# check-large-media: kiosk-browser's Chromium, headless, with the page's console on stderr. Keeps
# every flag but the display's and the GPU's, and records them and the settings directory
# (XDG_CONFIG_HOME) kiosk-browser gives it.
args=()
for arg in "$@"; do
  case $arg in
    --ozone-platform=* | --kiosk | --use-angle=* | --enable-gpu-rasterization) ;;
    *) args+=("$arg") ;;
  esac
done
printf '%s\n' "$@" > /tmp/large-media-argv
printf '%s\n' "${XDG_CONFIG_HOME:-}" > /tmp/large-media-config
exec /usr/lib/chromium/chromium.image --headless=new --no-sandbox --enable-logging=stderr "${args[@]}"
WRAPPER
chmod 0755 /r/usr/lib/chromium/chromium

# The supervisor of the image's factory release, as its own user, with its data on the card as on
# the device, the page above as its bundle, and the free space its unit in the image tells it to
# leave on /data. Its log is the journal's part: not on the card here.
supervisor=/opt/tinnox/factory/supervisor/main.js
[[ -f /r$supervisor ]] || fail "the image has no $supervisor"
reserve=$(sed -n 's/^Environment=TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES=\([0-9][0-9]*\)$/\1/p' \
  /r/usr/lib/systemd/system/tinnox-supervisor.service)
[[ -n $reserve ]] || fail "the image's tinnox-supervisor.service names no media reserve"
chroot /r setpriv --reuid="$sup_uid" --regid="$sup_gid" --clear-groups env -i \
  PATH=/usr/bin:/bin TINNOX_SUPERVISOR_PORT=7421 TINNOX_SUPERVISOR_DATA_DIR=/data/supervisor \
  TINNOX_SUPERVISOR_BUNDLE_DIR=/srv/large-media TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES="$reserve" \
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
# What an earlier start left, on the card and in RAM: kiosk-browser must empty all of it.
stale=(/card/kiosk/chromium /card/kiosk/chromium-cache "/r/run/user/$uid/chromium" "/r/run/user/$uid/chromium-cache"
  "/r/run/user/$uid/config")
for dir in "${stale[@]}"; do
  mkdir -p "$dir"
  touch "$dir/stale"
  chown -R "$uid:$gid" "$dir"
done
at_start=$(written)
log=/tmp/kiosk-browser.log
chroot --userspec="$uid:$gid" /r env -i HOME=/data/kiosk PATH=/usr/bin:/bin LANG=C.UTF-8 \
  /usr/libexec/tinnox/kiosk-browser > "$log" 2>&1 &

# The page's report: its lines on Chromium's console, in $log. Waits for one that starts with $1
# (or says that the page failed), for at most $2 seconds, and prints it.
said() {
  local line=''
  for _ in $(seq 1 "$2"); do
    line=$(sed -n 's/.*CHECK-LARGE-MEDIA \(\('"$1"'\|failed\)[^"]*\)".*/\1/p' "$log" | head -n 1)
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

# 1. The start: the profile, the cache and the settings in the runtime directory, in RAM, and
# nothing left of an earlier start.
report=$(said ready 120)
argv=$(cat /r/tmp/large-media-argv 2> /dev/null || true)
profile=$(printf '%s\n' "$argv" | sed -n 's/^--user-data-dir=//p')
cache=$(printf '%s\n' "$argv" | sed -n 's/^--disk-cache-dir=//p')
config=$(cat /r/tmp/large-media-config 2> /dev/null || true)
echo "check-large-media: Chromium's profile: ${profile:-none}, cache: ${cache:-none}, settings: ${config:-not set}"
kiosk_lines() { # kiosk-browser's own lines of a log
  grep 'kiosk-browser:' "$1" | tail -n 5 | sed 's/^/check-large-media: /' >&2 || true
}
if [[ $report != ready ]]; then
  kiosk_lines "$log"
  tail -n 5 /tmp/supervisor.log | sed 's/^/check-large-media: supervisor: /' >&2
  fail "the page did not start (it reported: ${report:-nothing within 120 s})"
fi
in_ram() { # path: whether it is in the runtime directory's own tmpfs
  [[ $(findmnt -n -o TARGET,FSTYPE -T "/r$1" 2> /dev/null) == "/r/run/user/$uid tmpfs" ]]
}
for pair in "profile:$profile:/run/user/$uid/chromium" "cache:$cache:/run/user/$uid/chromium-cache" \
  "settings:$config:/run/user/$uid/config"; do
  IFS=: read -r what got expected <<< "$pair"
  if [[ $got != "$expected" ]] || ! in_ram "$got"; then
    kiosk_lines "$log"
    fail "Chromium's $what is ${got:-not set}, not $expected in the runtime directory's tmpfs: it is not in RAM"
  fi
done
for dir in "${stale[@]}"; do
  [[ ! -e $dir/stale ]] || fail "kiosk-browser did not empty ${dir#/r} before Chromium started: $dir/stale is still there"
done
after_start=$(written)
echo "check-large-media: Chromium started with its profile, cache and settings in RAM, what an earlier start left emptied; for the record, the card took $(mib $((after_start - at_start))) during the start, and the runtime directory holds $(mib "$(ram_used)")"

# 2. The download, in parts. Also the control of the card's count, now that no step writes a blob
# to the card: the count must see at least half of the stored file, or the measure of the plays
# would be blind.
stored_as() { # store, hash: the size of the file the supervisor keeps for it, or nothing
  stat -c %s "/card/supervisor/media/$1/$2.mp4" 2> /dev/null || true
}
store=$(sed -n "s/.*const STORE = '\([^']*\)'.*/\1/p" /check/index.html)
[[ -n $store ]] || fail "index.html names no store"
blobs_before=$(blob_store)
touch "$work/go-store.txt"
report=$(said stored 120)
[[ $report == "stored $parts $want" ]] || {
  tail -n 5 /tmp/supervisor.log | sed 's/^/check-large-media: supervisor: /' >&2
  fail "the page could not download the asset to the supervisor in $parts parts (it reported: ${report:-nothing within 120 s})"
}
[[ $(stored_as "$store" "$want") == "$size" ]] ||
  fail "the supervisor does not hold the downloaded asset whole under its SHA-256"
after_store=$(written)
took=$((after_store - after_start))
grew=$(($(blob_store) - blobs_before))
echo "check-large-media: the page downloaded it to the supervisor in $parts parts; the card took $(mib "$took"), the profile's blob store $(mib $((grew > 0 ? grew : 0)))"
((took >= size / 2)) ||
  fail "the card's count saw $(mib "$took") for a stored $((size / 1048576)) MiB asset: the supervisor's data is not on the card"
((took <= size + download_slack)) ||
  fail "a download of $((size / 1048576)) MiB wrote $(mib "$took") to the card (at most $(mib $((size + download_slack)))): something keeps a second copy of it"
((grew <= download_slack)) ||
  fail "the profile's blob store grew by $(mib "$grew") during a download in parts: the browser keeps a copy of it"

# 3. The plays.
read_before=$(supervisor_read)
ram_before=$(ram_used)
touch "$work/go-play.txt"
report=$(said played 420)
after_plays=$(written)
ram_grew=$(($(ram_used) - ram_before))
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
echo "check-large-media: the runtime directory grew by $(mib $((ram_grew > 0 ? ram_grew : 0))) during the plays"
((ram_grew <= play_limit)) ||
  fail "playing a stored $((size / 1048576)) MiB asset $plays times took $(mib "$ram_grew") more of the runtime directory (at most $(mib "$play_limit")): the browser keeps a copy of what it plays in RAM"
((streamed >= plays * size)) ||
  fail "the supervisor read $(mib "$streamed") for $plays plays of a $((size / 1048576)) MiB asset: a play did not stream the file from it"
if [[ -n $profile && -d /r$profile ]]; then
  echo "check-large-media: the profile holds $(du -sh "/r$profile" | cut -f1) after the plays"
fi

# For the record, not for the verdict: which sizes Chromium still holds as a blob read from a
# response, with its profile in RAM. Until CMS-59 the player read every asset so; with the profile
# in RAM a 58 MB video never played on the Pi (CMS-62), and the reason was the free space of the
# profile's file system (README.md 17.5). Nothing of the player reads a blob now; this shows the
# margin if something ever does again.
touch "$work/go-blobs.txt"
report=$(said blobs 120)
[[ $report == blobs* ]] ||
  fail "the page did not say which blobs it could read (it reported: ${report:-nothing within 120 s})"
echo "check-large-media: for the record: read whole as a blob, with the profile in RAM: ${report#blobs }"

# 4. The nearly full card. A file takes what is free down to the supervisor's reserve and the
# headroom, as media would; its blocks are set aside, not written.
take=$(($(card_free) - reserve - full_headroom))
((take > 0)) || fail "the card has less free than the supervisor's reserve and $(mib "$full_headroom")"
fallocate -l "$take" /card/filler
free_now=$(card_free)
echo "check-large-media: the card filled until $(mib "$free_now") are free (the supervisor's reserve is $(mib "$reserve"))"
before_full=$(written)
blobs_before=$(blob_store)
touch "$work/go-full.txt"
report=$(said full-stored 120)
[[ $report == "full-stored $parts $want_second" ]] || {
  tail -n 5 /tmp/supervisor.log | sed 's/^/check-large-media: supervisor: /' >&2
  fail "the page could not download a $((size / 1048576)) MiB asset in parts with $(mib "$free_now") free on the card (it reported: ${report:-nothing within 120 s})"
}
[[ $(stored_as "$store" "$want_second") == "$size" ]] ||
  fail "the supervisor does not hold the second asset whole under its SHA-256"
took=$((($(written)) - before_full))
grew=$(($(blob_store) - blobs_before))
echo "check-large-media: with that little free, the page downloaded a second $((size / 1048576)) MiB asset in $parts parts; the card took $(mib "$took"), the profile's blob store $(mib $((grew > 0 ? grew : 0)))"
((took <= size + download_slack)) ||
  fail "a download of $((size / 1048576)) MiB to the nearly full card wrote $(mib "$took") (at most $(mib $((size + download_slack)))): something keeps a second copy of it"
((grew <= download_slack)) ||
  fail "the profile's blob store grew by $(mib "$grew") during a download in parts to the nearly full card"
report=$(said full-over 60)
[[ $report == 'full-over 507 quota_exceeded' ]] ||
  fail "the supervisor did not refuse an asset that would leave less than its reserve free (the page reported: ${report:-nothing within 60 s})"
echo "check-large-media: a third asset, which would leave less than the reserve free, is refused (507)"

# The fallback (CMS-77): with less than 128 MiB free in the runtime directory, kiosk-browser puts
# the profile and the cache on the card, says so in the journal, and the page starts all the same.
# Out of the shell's job table first, so that it does not report each killed job.
disown -a
chroot /r pkill -KILL -u "$uid" || true
sleep 1
rm -f /card/filler "$work"/go-*.txt /r/tmp/large-media-argv /r/tmp/large-media-config
rm -rf "/r/run/user/$uid/chromium" "/r/run/user/$uid/chromium-cache" "/r/run/user/$uid/config"
mount -o remount,size=$fallback_size "/r/run/user/$uid"
compositor
log=/tmp/kiosk-browser-fallback.log
chroot --userspec="$uid:$gid" /r env -i HOME=/data/kiosk PATH=/usr/bin:/bin LANG=C.UTF-8 \
  /usr/libexec/tinnox/kiosk-browser > "$log" 2>&1 &
report=$(said ready 120)
if [[ $report != ready ]]; then
  kiosk_lines "$log"
  fail "with the runtime directory at $fallback_size, the page did not start (it reported: ${report:-nothing within 120 s})"
fi
argv=$(cat /r/tmp/large-media-argv 2> /dev/null || true)
if ! printf '%s\n' "$argv" | grep -qx -- '--user-data-dir=/data/kiosk/chromium' ||
  ! printf '%s\n' "$argv" | grep -qx -- '--disk-cache-dir=/data/kiosk/chromium-cache'; then
  kiosk_lines "$log"
  fail "with the runtime directory at $fallback_size, Chromium's profile and cache are not /data/kiosk/chromium and /data/kiosk/chromium-cache"
fi
said_card=$(grep -F "Chromium's profile is on the card, not in RAM" "$log" | head -n 1 || true)
[[ -n $said_card ]] || fail "with the runtime directory at $fallback_size, kiosk-browser did not say that the profile is on the card"
[[ -d /card/kiosk/chromium/Default ]] ||
  fail "with the runtime directory at $fallback_size, Chromium's profile is not on the card (no /data/kiosk/chromium/Default)"
echo "check-large-media: with the runtime directory at $fallback_size, the page started with the profile and the cache on the card, and kiosk-browser said so: ${said_card#*kiosk-browser: }"

# The page that says the player is not set up (README.md 18.1), with a lock in the profile that
# Chromium left under the device's former name. The device takes another name when the setup
# refuses the installer's file, and Chromium refuses a profile locked on "another computer" (exit
# 21): on the Pi the screen stayed black instead (6 December 2026). The page must start all the
# same, and stay up.
disown -a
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
