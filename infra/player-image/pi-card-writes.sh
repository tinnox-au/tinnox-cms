#!/usr/bin/env bash
# Measures what a playing Raspberry Pi running the TEST image writes to its card, and who writes
# it (README.md 17.9 check 8, 17.10; board card CMS-77). Over SSH, in one session, as root.
# Separate from pi-checks.sh, which restarts the supervisor: this one leaves the player playing.
#
#   infra/player-image/pi-card-writes.sh [--minutes N] [--restarts N] [--lines N] <ssh destination>
#   infra/player-image/pi-card-writes.sh tinnox@tinnox-player.local | tee card-writes.txt
#   infra/player-image/pi-card-writes.sh --print-remote      the part that runs on the device
#
# The destination is the test image's user (tinnox, key-only SSH, sudo without a password). Pair
# the device, publish a playlist with a video of more than 50 MB, let it play ten minutes, and
# close every other SSH session (each one writes lines to the journal) before starting it.
#
# --minutes N   the window, in whole minutes (default 30)
# --restarts N  after the window, restart the browser N times, each time waiting up to 90 s for
#               the page to report "playing" and 30 s more, and print what the card took for each
#               (default 0). Each run lasts at least 65 s from "playing" to the next restart, so
#               kiosk-browser's crash-loop brake (three runs under 60 s) never adds its 30 s
#               (about 1.5 minutes a restart)
# --lines N     during the window, log N lines a minute with `logger -t tinnox-wear-probe`, to
#               measure what a line costs (default 0)
#
# What it changes on the device: `journalctl --sync` and `sync -f /data` before and after each
# reading, a stamp file in /run (gone at the next boot), and only with the options: the probe's
# lines in the journal, and the browser's restarts (a few seconds of a dark screen each).
#
# It prints first the image's commit and the sync interval journald's configuration sets, with
# when journald started (a file for the A/B of README.md 17.9 check 8 is read only at its start).
# Then, for the window: the card's writes in KiB a minute, as the kernel had sent them and
# after a flush; the bytes by group (Chromium's browser process, the kiosk's other processes,
# journald, the supervisor's user, everything else, and "no process": the card's count minus what
# the processes sent, mostly the ext4 journal); jbd2's transactions; the journal's lines by
# identifier; the files on /data changed in the window; and what the profile, the cache and the
# settings hold in RAM. Then "pass" or "FAIL" for each check, a summary naming this script's commit
# and the image's, and exits 1 when a check failed:
#   1 Chromium's profile, cache and settings are on the kiosk's runtime directory, a tmpfs of 256 MiB
#   2 the supervisor holds a file of at least 50,000,000 bytes (the case of CMS-62)
#   3 the card took under 512 KiB a minute in the window, flushed
#   4 nothing under /data/kiosk changed in the window
#   5 the supervisor read at least the largest file's size in the window (a video played from it)
#   6 the page said "playing" at both ends of the window, with the same browser process
# Never run on a device at a site: the test image is for the bench only. Runs on macOS's own bash
# 3.2; needs ssh.
set -euo pipefail

usage() {
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

minutes=30
restarts=0
lines=0
print_remote=n
while [ $# -gt 0 ]; do
  case $1 in
    --minutes | --restarts | --lines)
      [ $# -ge 2 ] || usage
      case $2 in '' | *[!0-9]*) usage ;; esac
      case $1 in
        --minutes) minutes=$2 ;;
        --restarts) restarts=$2 ;;
        --lines) lines=$2 ;;
      esac
      shift 2
      ;;
    --print-remote)
      print_remote=y
      shift
      ;;
    -*) usage ;;
    *) break ;;
  esac
done
# Decimal, whatever leading zeros were typed.
minutes=$((10#$minutes))
restarts=$((10#$restarts))
lines=$((10#$lines))
[ "$minutes" -ge 1 ] && [ "$minutes" -le 1440 ] || usage
[ "$restarts" -le 100 ] && [ "$lines" -le 600 ] || usage
here=$(cd "$(dirname "$0")" && pwd)
commit=$(git -C "$here" describe --always --dirty --abbrev=12 2> /dev/null || echo unknown)
case $commit in
  *[!0-9A-Za-z._-]*) commit=unknown ;;
esac

# What runs on the device, as root, in one SSH session. It reads its four arguments (the window in
# minutes, the restarts, the probe's lines a minute and this script's commit) and nothing else.
remote() {
  cat << 'REMOTE'
set -uo pipefail
export LC_ALL=C
minutes=$1
restarts=$2
lines=$3
script_commit=$4
passed=0 failed=0
pass() { echo "pass  $1"; passed=$((passed + 1)); }
fail() { echo "FAIL  $1: $2"; failed=$((failed + 1)); }
say() { echo "card-writes: $*"; }

if [ "$(id -u tinnox-supervisor 2> /dev/null || true)" != 942 ] || ! kiosk_uid=$(id -u kiosk 2> /dev/null); then
  echo "FAIL  0 this is not a TINNOX player image (no user tinnox-supervisor with uid 942, or no user kiosk)"
  exit 1
fi
if [ ! -x /usr/sbin/sshd ]; then
  echo "FAIL  0 this image has no SSH server: it is not the test image"
  exit 1
fi
info=$(cat /opt/tinnox/BUILD-INFO 2> /dev/null || true)
image_commit=$(printf '%s\n' "$info" | sed -n 's/^commit: //p' | head -n 1)
say "on $(hostname), image built from commit ${image_commit:-unknown}, $(printf '%s\n' "$info" | grep '^release: ' || echo 'no release line')"
say "window $minutes min, $restarts browser restarts, $lines probe lines a minute; script of commit $script_commit"
# Which side of the journal's A/B this run measures (README.md 17.9 check 8): the last
# SyncIntervalSec= of journald's configuration as systemd orders it, and when journald last
# started, since it reads the configuration only then.
sync_interval=$(systemd-analyze cat-config systemd/journald.conf 2> /dev/null | sed -n 's/^SyncIntervalSec=//p' | tail -n 1)
say "journald: SyncIntervalSec=${sync_interval:-5min (the default of systemd, set by no file)} as configured; journald started $(systemctl show -p ActiveEnterTimestamp --value systemd-journald.service 2> /dev/null || echo unknown)"

runtime=/run/user/$kiosk_uid
data_part=$(basename "$(findmnt -n -o SOURCE /data 2> /dev/null || echo none)")
# The whole disk: the partition's parent in sysfs, or the device itself when it has no partitions.
if [ -e "/sys/block/$data_part" ]; then
  disk=$data_part
else
  disk=$(basename "$(readlink -f "/sys/class/block/$data_part/..")")
fi
if [ ! -r "/sys/class/block/$data_part/stat" ] || [ ! -r "/sys/block/$disk/stat" ]; then
  echo "FAIL  0 no sectors-written count for /data ($data_part) or its disk ($disk)"
  exit 1
fi
jbd2=''
for j in /proc/fs/jbd2/"$data_part"-*; do
  [ -e "$j" ] && jbd2=$j
done
say "/data is $data_part on $disk ($(findmnt -n -o FSTYPE,OPTIONS /data)), jbd2 ${jbd2:-not found}"

# The readings.
sectors() { awk '{ print $7 }' "$1"; } # sectors written, 512 bytes each
card() { sectors "/sys/block/$disk/stat"; }
part() { sectors "/sys/class/block/$data_part/stat"; }
flush() {
  journalctl --sync 2> /dev/null || true
  sync -f /data
  sleep 5
}
lifetime_kib() { cat "/sys/fs/ext4/$data_part/lifetime_write_kbytes" 2> /dev/null || echo 0; }
# jbd2: its transactions so far. Its blocks per transaction are a lifetime average, cut to a
# whole number, so they cannot give a window's blocks: the journal's share is the card's count
# less what the processes sent ("no process", below).
journal_stats() {
  if [ -n "$jbd2" ]; then
    awk 'NR == 1 { print $1 + 0 }' "$jbd2/info"
  else
    echo 0
  fi
}
# Every process: pid, uid, name and the bytes it sent to storage that were not cancelled again
# (write_bytes less cancelled_write_bytes of /proc/<pid>/io).
processes() {
  local d comm
  for d in /proc/[0-9]*; do
    comm=$(cat "$d/comm" 2> /dev/null) || continue
    awk -v pid="${d#/proc/}" -v comm="${comm//[^A-Za-z0-9_.:\/-]/_}" \
      'FILENAME ~ /status$/ && $1 == "Uid:" { uid = $2 }
       FILENAME ~ /io$/ && $1 == "write_bytes:" { w = $2 }
       FILENAME ~ /io$/ && $1 == "cancelled_write_bytes:" { c = $2 }
       END { if (uid != "" && w != "") print pid, uid, comm, w - c }' "$d/status" "$d/io" 2> /dev/null
  done
}
supervisor_rchar() { # bytes the supervisor's user's processes have read, files and sockets
  local d total=0 r
  for d in /proc/[0-9]*; do
    [ "$(awk '$1 == "Uid:" { print $2 }' "$d/status" 2> /dev/null)" = 942 ] || continue
    r=$(awk '$1 == "rchar:" { print $2 }' "$d/io" 2> /dev/null || true)
    total=$((total + ${r:-0}))
  done
  echo "$total"
}
health() { wget -q -T 5 -t 1 -O - http://127.0.0.1:7421/local/health 2> /dev/null || true; }
alive_state() { health | sed -n 's/.*"alive":{[^}]*"state":"\([a-z_]*\)".*/\1/p'; }
alive_age_ms() { health | sed -n 's/.*"alive":{[^}]*"ageMs":\([0-9]*\).*/\1/p'; }
browser_pid() { systemctl show -p MainPID --value tinnox-browser.service; }
kib() { awk -v b="$1" 'BEGIN { printf "%.0f KiB", b / 1024 }'; }
per_min() { awk -v b="$1" -v m="$minutes" 'BEGIN { printf "%.1f KiB/min", b / 1024 / m }'; }

# 1. Chromium's profile, cache and settings in the kiosk's runtime directory, a tmpfs of 256 MiB.
check_profile() { # label, browser pid
  local label=$1 pid=$2 args env dir cfg where size what ok=y
  args=$(tr '\0' '\n' < "/proc/$pid/cmdline" 2> /dev/null || true)
  env=$(tr '\0' '\n' < "/proc/$pid/environ" 2> /dev/null || true)
  dir=$(printf '%s\n' "$args" | sed -n 's/^--user-data-dir=//p')
  cfg=$(printf '%s\n' "$env" | sed -n 's/^XDG_CONFIG_HOME=//p')
  what="profile ${dir:-none}, cache $(printf '%s\n' "$args" | sed -n 's/^--disk-cache-dir=//p'), settings ${cfg:-not set}"
  for where in "$dir" "$(printf '%s\n' "$args" | sed -n 's/^--disk-cache-dir=//p')" "$cfg"; do
    case $where in "$runtime"/*) ;; *) ok=n ;; esac
    [ "$(findmnt -n -o TARGET,FSTYPE -T "${where:-/nonexistent}" 2> /dev/null)" = "$runtime tmpfs" ] || ok=n
  done
  size=$(findmnt -bn -o SIZE "$runtime" 2> /dev/null || echo none)
  [ "$size" = 268435456 ] || ok=n
  if [ "$ok" = y ]; then
    pass "1 $label: Chromium's profile, cache and settings in $runtime, a tmpfs of 256 MiB"
  else
    fail "1 $label: Chromium's profile, cache and settings in $runtime, a tmpfs of 256 MiB" "$what; $runtime size ${size} bytes ($(findmnt -n -o FSTYPE "$runtime" 2> /dev/null || echo 'not a mount'))"
  fi
}
pid0=$(browser_pid)
check_profile "browser process $pid0" "$pid0"

# 2. A video large enough to be the case of CMS-62.
largest=$(find /data/player/media -type f -printf '%s %p\n' 2> /dev/null | sort -n | tail -n 1)
largest_size=${largest%% *}
case $largest_size in '' | *[!0-9]*) largest_size=0 ;; esac
if [ "$largest_size" -ge 50000000 ]; then
  pass "2 the supervisor holds a file of $largest_size bytes (at least 50,000,000)"
else
  fail "2 the supervisor holds a file of at least 50,000,000 bytes" "the largest is ${largest_size} bytes: publish the 58 MB video first"
fi

# The window.
flush
stamp=/run/tinnox-card-writes.stamp
touch "$stamp"
t0=$(date +%s)
card0=$(card) part0=$(part) life0=$(lifetime_kib) jbd0=$(journal_stats) rchar0=$(supervisor_rchar)
processes > /run/tinnox-card-writes.before
state0=$(alive_state)
say "window from $(date -d "@$t0" '+%H:%M:%S'), the page says ${state0:-nothing}"
probe=''
if [ "$lines" -gt 0 ]; then
  gap=$(awk -v l="$lines" 'BEGIN { printf "%.3f", 60 / l }')
  (
    end=$((t0 + minutes * 60))
    n=0
    while [ "$(date +%s)" -lt "$end" ]; do
      n=$((n + 1))
      logger -t tinnox-wear-probe "line $n of a measurement of the card's writes, $lines a minute"
      sleep "$gap"
    done
  ) &
  probe=$!
fi
sleep $((minutes * 60))
if [ -n "$probe" ]; then
  kill "$probe" 2> /dev/null || true
  wait "$probe" 2> /dev/null || true
fi
t1=$(date +%s)
card_raw=$(card) part_raw=$(part)
processes > /run/tinnox-card-writes.after
rchar1=$(supervisor_rchar)
state1=$(alive_state)
pid1=$(browser_pid)
flush
card1=$(card) part1=$(part) life1=$(lifetime_kib) jbd1=$(journal_stats)
minutes_measured=$(awk -v s=$((t1 - t0)) 'BEGIN { printf "%.2f", s / 60 }')
minutes=$minutes_measured

card_bytes=$(((card1 - card0) * 512))
echo
say "the card ($disk) took $(kib "$card_bytes") in $minutes min: $(per_min "$card_bytes") flushed, $(per_min $(((card_raw - card0) * 512))) as the kernel had sent it at the window's end"
say "/data ($data_part) took $(kib $(((part1 - part0) * 512))) flushed ($(kib $(((part_raw - part0) * 512))) at the window's end), ext4 counted $((life1 - life0)) KiB"
say "jbd2: $((jbd1 - jbd0)) transactions in the window (its share of the bytes is in \"no process\" below)"
# By group. A process that started in the window counts whole; one that ended in it is lost, and
# its bytes fall into "no process" with the ext4 journal's.
echo
say "the card's bytes by who sent them (write_bytes less cancelled_write_bytes):"
awk -v browser="$pid1" -v kiosk="$kiosk_uid" -v card="$card_bytes" -v m="$minutes" '
  FNR == NR { before[$1 " " $3] = $4; next }
  {
    d = $4 - ((($1 " " $3) in before) ? before[$1 " " $3] : 0)
    if (d <= 0) next
    if ($1 == browser) g = "Chromium browser process"
    else if ($2 == kiosk) g = "other kiosk processes"
    else if ($3 == "systemd-journal") g = "systemd-journald"
    else if ($2 == 942) g = "the supervisor (uid 942)"
    else g = "everything else"
    sum[g] += d; total += d
    if (g == "everything else" || g == "other kiosk processes") top[g " " $3 "[" $1 "]"] += d
  }
  END {
    n = split("Chromium browser process|other kiosk processes|systemd-journald|the supervisor (uid 942)|everything else", order, "|")
    for (i = 1; i <= n; i++) printf "  %-28s %9.1f KiB/min\n", order[i], sum[order[i]] / 1024 / m
    printf "  %-28s %9.1f KiB/min\n", "no process (card - the above)", (card - total) / 1024 / m
    for (k in top) if (top[k] >= 4096) printf "    %s: %.1f KiB/min\n", k, top[k] / 1024 / m
  }' /run/tinnox-card-writes.before /run/tinnox-card-writes.after
echo
say "the journal's lines in the window, by identifier:"
journalctl -q --no-pager --since "@$t0" --until "@$t1" -o json --output-fields=SYSLOG_IDENTIFIER,_COMM 2> /dev/null |
  sed -e 's/.*"SYSLOG_IDENTIFIER":"\([^"]*\)".*/\1/;t' -e 's/.*"_COMM":"\([^"]*\)".*/(\1)/;t' -e 's/.*/(unknown)/' |
  sort | uniq -c | sort -rn | sed 's/^/  /'
echo
say "files on /data changed in the window, largest first:"
find /data -xdev -type f -newer "$stamp" -printf '%s %p\n' 2> /dev/null | sort -rn | head -n 25 | sed 's/^/  /'
echo
say "in RAM ($runtime): $(du -sk "$runtime/chromium" "$runtime/chromium-cache" "$runtime/config" 2> /dev/null | awk '{ printf "%s %s KiB; ", $2, $1 }')the tmpfs uses $(df -k --output=used "$runtime" 2> /dev/null | tail -n 1 | tr -d ' ') KiB"
echo

# 3. Under 0.5 MiB a minute, flushed.
rate=$(awk -v b="$card_bytes" -v m="$minutes" 'BEGIN { printf "%d", b / 1024 / m }')
if [ "$rate" -lt 512 ]; then
  pass "3 the card took $(per_min "$card_bytes") in the window, under 512"
else
  fail "3 the card took under 512 KiB/min in the window" "$(per_min "$card_bytes")"
fi
# 4. Nothing of the kiosk's home on /data changed.
changed=$(find /data/kiosk -xdev -newer "$stamp" 2> /dev/null | head -n 10 | tr '\n' ' ')
if [ -z "$changed" ]; then pass "4 nothing under /data/kiosk changed in the window"; else fail "4 nothing under /data/kiosk changed in the window" "$changed"; fi
# 5. The videos played from the supervisor.
read_bytes=$((rchar1 - rchar0))
if [ "$largest_size" -gt 0 ] && [ "$read_bytes" -ge "$largest_size" ]; then
  pass "5 the supervisor read $(kib "$read_bytes") in the window, at least the largest file"
else
  fail "5 the supervisor read at least the largest file in the window" "$(kib "$read_bytes") read, the largest file $largest_size bytes"
fi
# 6. Playing throughout, with one browser process.
if [ "$state0" = playing ] && [ "$state1" = playing ] && [ "$pid0" = "$pid1" ]; then
  pass "6 the page said playing at both ends of the window, browser process $pid1 throughout"
else
  fail "6 the page said playing at both ends of the window, with one browser process" "${state0:-nothing} then ${state1:-nothing}, process $pid0 then $pid1"
fi

# The restarts: what one start of the browser costs the card.
if [ "$restarts" -gt 0 ]; then
  echo
  total=0
  i=0
  next=0
  while [ "$i" -lt "$restarts" ]; do
    i=$((i + 1))
    # kiosk-browser counts a run under 60 s as a quick exit and, after three in a row, waits 30 s
    # before each start: at least 65 s from "playing" (after its count was written) to the next
    # restart keeps that brake out of the measurement.
    while [ "$(date +%s)" -lt "$next" ]; do sleep 1; done
    flush
    before=$(card)
    started=$(date +%s)
    systemctl restart tinnox-browser.service
    up=no
    for _ in $(seq 90); do
      age=$(alive_age_ms)
      if [ "$(alive_state)" = playing ] && [ -n "$age" ] && [ "$age" -lt $((($(date +%s) - started) * 1000)) ]; then
        up=yes
        next=$(($(date +%s) + 65))
        break
      fi
      sleep 1
    done
    sleep 30
    flush
    took=$((($(card) - before) * 512))
    total=$((total + took))
    if [ "$up" = yes ]; then said='said playing again'; else said='did not say playing within 90 s'; fi
    say "restart $i: the page $said; the card took $(kib "$took")"
    check_profile "after restart $i, browser process $(browser_pid)" "$(browser_pid)"
    [ "$up" = yes ] || fail "6 restart $i: the page said playing within 90 s" "$(alive_state)"
  done
  say "restarts: $(kib $((total / restarts))) to the card per restart, on average"
fi

echo
echo "card-writes: $passed passed, $failed failed, script of commit $script_commit, image of commit ${image_commit:-unknown}"
if [ "$script_commit" != "${image_commit:-}" ]; then
  echo "card-writes: the script and the image are of different commits: run the script of the commit the image was built from"
fi
rm -f /run/tinnox-card-writes.before /run/tinnox-card-writes.after
[ "$failed" -eq 0 ]
REMOTE
}

if [ "$print_remote" = y ]; then
  [ $# -eq 0 ] || usage
  remote
  exit 0
fi
[ $# -eq 1 ] || usage
destination=$1
case $destination in
  -* | '') usage ;;
esac

echo "pi-card-writes.sh: on $destination, $minutes min, $restarts restarts, $lines probe lines a minute, script of commit $commit"
remote | ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30 "$destination" \
  "sudo -n bash -s -- $minutes $restarts $lines $commit"
