#!/usr/bin/env bash
# The checks of README.md section 19.9 that a script can run, against a Raspberry Pi running the
# TEST image on the bench, over SSH. The image build cannot run the supervisor's unit under
# systemd (its mounts, its filters, the firewall's output chain), so this is where the sandbox and
# the network path of the updates are checked. Record what it prints, for the commit the image was
# built from, before any card is flashed for a site (README.md 19.9).
#
#   infra/player-image/pi-checks.sh [--read-only] <ssh destination>
#   infra/player-image/pi-checks.sh tinnox@tinnox-player.local | tee pi-checks.txt
#
# The destination is the test image's user (tinnox, key-only SSH, sudo without a password). Start
# it at least three minutes after the device came up, paired, on a network that reaches the API.
# It prints "pass", "FAIL" or "skip" for each check, then a summary naming this script's commit
# and the commit the image says it was built from, and exits 1 when a check failed.
#
# What it changes on the device (nothing else, and nothing on the card's boot or root partition):
#   - check 6 makes one empty file in /data/update, hard-links it into /data/releases and removes
#     both, as the supervisor's user in the unit's own mount namespace; and tries to make a file
#     in /data/tinnox and in /etc, which must fail (one that got made is removed);
#   - check 7 sends one request to the API as the supervisor's user, and one to the router's port
#     80, which the firewall must drop: the drop counter of the chain supervisor_out rises; the
#     counter after it goes in /run/tinnox-pi-checks.router-drops, so that a later run on the same
#     boot does not count those drops as the supervisor's;
#   - checks 4 and 5, run last, stop and start tinnox-supervisor.service and then kill the
#     launcher: the screen shows the browser's waiting page for some seconds each time; the
#     pairing, the state and the media stay. The service is started again if the script ends
#     half-way.
# --read-only skips checks 4, 5 and 6 and the router request of check 7, and changes nothing but
# the one request to the API.
#
# Not covered, a person does them (README.md 19.9): the page pairs and plays (2), the window key
# on the card (8), the version in the portal (9, second half), the field image (10).
# Runs on macOS's own bash 3.2; needs ssh. Never run on a device at a site: the test image is for
# the bench only.
set -euo pipefail

usage() {
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

mode=all
if [ "${1:-}" = --read-only ]; then
  mode=read-only
  shift
fi
[ $# -eq 1 ] || usage
destination=$1
case $destination in
  -* | '') usage ;;
esac
here=$(cd "$(dirname "$0")" && pwd)
commit=$(git -C "$here" describe --always --dirty --abbrev=12 2> /dev/null || echo unknown)
case $commit in
  *[!0-9A-Za-z._-]*) commit=unknown ;;
esac

# What runs on the device, as root, in one SSH session. It reads its two arguments (the mode and
# this script's commit) and nothing else from here.
remote() {
  cat << 'REMOTE'
set -uo pipefail
export LC_ALL=C
mode=$1
script_commit=$2
unit=tinnox-supervisor.service
user=tinnox-supervisor
passed=0 failed=0 skipped=0
pass() { echo "pass  $1"; passed=$((passed + 1)); }
fail() { echo "FAIL  $1: $2"; failed=$((failed + 1)); }
skip() { echo "skip  $1: $2"; skipped=$((skipped + 1)); }
journal() { journalctl -b -u "$unit" -o cat --no-pager "$@" 2> /dev/null; }
# Lines of the journal that hold every given text (an event and its fields, in any order).
with() {
  local text=$1 part
  shift
  for part in "$@"; do text=$(printf '%s\n' "$text" | grep -F -- "$part" || true); done
  printf '%s' "$text"
}
main_pid() { systemctl show -p MainPID --value "$unit"; }
health() { wget -q -T 5 -t 1 -O /dev/null http://127.0.0.1:7421/local/health; }
as_supervisor() { setpriv --reuid=942 --regid=942 --clear-groups "$@"; }

uid=$(id -u "$user" 2> /dev/null || true)
if [ "$uid" != 942 ]; then
  echo "FAIL  0 this is not a TINNOX player image of step 15 (no user $user with uid 942)"
  exit 1
fi
if [ ! -x /usr/sbin/sshd ]; then
  echo "FAIL  0 this image has no SSH server: it is not the test image"
  exit 1
fi
info=$(cat /opt/tinnox/BUILD-INFO 2> /dev/null || true)
image_commit=$(printf '%s\n' "$info" | sed -n 's/^commit: //p' | head -n 1)
echo "pi-checks: on $(hostname), image built from commit ${image_commit:-unknown}, $(printf '%s\n' "$info" | grep '^release: ' || echo 'no release line'), trust_development_root $(printf '%s\n' "$info" | sed -n 's/^trust_development_root: //p')"

# 1. The launcher runs a release: the factory one, or one an update installed under /data/releases
# (README.md 19.9; after an update and every restart since, the journal names that one).
if [ "$(systemctl is-active "$unit")" = active ]; then pass "1 the unit is active"; else fail "1 the unit is active" "$(systemctl is-active "$unit")"; fi
log=$(journal)
for want in launcher_started 'keyset_in_use "source":"image"' 'release_checked "result":"ok"' \
  'child_started'; do
  # shellcheck disable=SC2086 # the event and its fields are separate words
  set -- $want
  event=$1
  shift
  if [ -n "$(with "$log" "\"event\":\"$event\"" "$@")" ]; then
    pass "1 the journal has $want"
  else
    fail "1 the journal has $want" "last: $(with "$log" "\"event\":\"$event\"" | tail -n 1 | cut -c1-200)"
  fi
done
bad=$(printf '%s\n' "$log" | grep -E '"event":"(data_mount_unsafe|data_mount_unknown|start_refused|start_failed|launcher_failed|release_damaged|repair_mode|test_limits_in_force|setting_not_passed|setting_refused|keyset_unusable|fallback_started|fallback_failed)"' | tail -n 3 || true)
if [ -z "$bad" ]; then pass "1 no failure of the launcher in the journal"; else fail "1 no failure of the launcher in the journal" "$(printf '%s' "$bad" | cut -c1-300)"; fi
pid=$(main_pid)
# By number: ps cuts a user name longer than eight characters short.
launcher_args=$(ps -o uid=,args= -p "$pid" 2> /dev/null | tr -s ' ' | sed 's/^ //' || true)
children=$(ps -o pid=,uid=,args= --ppid "$pid" 2> /dev/null | tr -s ' ' | sed 's/^ //' || true)
if [ "$launcher_args" = "942 /usr/bin/node /opt/tinnox/launcher/launcher.mjs" ]; then
  pass "1 the unit's main process is the launcher, as $user"
else
  fail "1 the unit's main process is the launcher, as $user" "$launcher_args"
fi
# The release the launcher last started: the factory one, or sequence N from /data/releases.
started=$(with "$log" '"event":"child_started"' | tail -n 1)
sequence=$(printf '%s' "$started" | sed -n 's/.*"sequence":\([0-9]*\).*/\1/p')
if printf '%s' "$started" | grep -qF '"factory":true'; then
  release_name="the factory release"
  release_main='/opt/tinnox/factory/supervisor/main\.js'
else
  release_name="release ${sequence:-?} (/data/releases)"
  release_main="/data/releases/${sequence:-x}-[0-9a-f]{12}/supervisor/main\\.js"
fi
if [ "$(printf '%s\n' "$children" | grep -c .)" = 1 ] &&
  printf '%s\n' "$children" | grep -Eq "^[0-9]+ 942 /usr/bin/node $release_main\$"; then
  pass "1 its one child is the supervisor of $release_name"
else
  fail "1 its one child is the supervisor of $release_name" "$(printf '%s' "$children" | tr '\n' ';')"
fi

# 2 (the part a script can see). The supervisor answers on the loopback port.
if health; then pass "2 the supervisor answers its health check on 127.0.0.1:7421"; else fail "2 the supervisor answers its health check on 127.0.0.1:7421" "no answer"; fi

# 3. The files.
for d in /data/releases /data/update /data/player; do
  got=$(stat -c '%U %a' "$d" 2> /dev/null || echo missing)
  if [ "$got" = "$user 700" ]; then pass "3 $d is $user's, 0700"; else fail "3 $d is $user's, 0700" "$got"; fi
done
missing=''
for d in state media log; do [ -d "/data/player/$d" ] || missing="$missing $d"; done
if [ -z "$missing" ]; then pass "3 /data/player holds state, media and log"; else fail "3 /data/player holds state, media and log" "missing:$missing"; fi
# watchdog/ holds only the armed flag, and the supervisor makes it at the first arming: a device
# that has had no trouble has none, and a missing flag reads as not armed (its README).
if [ ! -e /data/player/watchdog ]; then
  pass "3 /data/player has no watchdog directory yet (the watchdog has never armed)"
else
  got=$(stat -c '%F %U %a' /data/player/watchdog 2> /dev/null || echo unreadable)
  if [ "$got" = "directory $user 700" ]; then pass "3 /data/player/watchdog is $user's, 0700"; else fail "3 /data/player/watchdog is $user's directory, 0700" "$got"; fi
fi
old=''
for d in /data/supervisor /data/log/supervisor; do [ ! -e "$d" ] || old="$old $d"; done
if [ -z "$old" ]; then pass "3 step 11's directories are not there"; else fail "3 step 11's directories are not there" "$old"; fi
mount=$(findmnt -no FSTYPE,OPTIONS /data 2> /dev/null || true)
case " $mount," in
  *data=writeback* | *nobarrier* | *barrier=0*) fail "3 /data is ext4 with ordered data and barriers" "$mount" ;;
  ' ext4 '*) pass "3 /data is ext4 with ordered data and barriers ($mount)" ;;
  *) fail "3 /data is ext4 with ordered data and barriers" "${mount:-not mounted}" ;;
esac

# 6. Staging can link inside the unit's sandbox: one mount for /data/update and /data/releases.
if [ "$mode" = read-only ]; then
  skip "6 a hard link from /data/update into /data/releases inside the unit's mount namespace" "--read-only"
else
  name=.tinnox-pi-check-$$
  out=$(nsenter -t "$pid" -m -S 942 -G 942 sh -c "touch /data/update/$name && ln /data/update/$name /data/releases/$name && echo linked; rm -f /data/update/$name /data/releases/$name" 2>&1 || true)
  if [ "$out" = linked ]; then
    pass "6 a hard link from /data/update into /data/releases inside the unit's mount namespace"
  else
    fail "6 a hard link from /data/update into /data/releases inside the unit's mount namespace" "$out (\"Invalid cross-device link\" means two mounts: no update can ever install)"
  fi
  for f in /data/tinnox/$name /etc/$name; do
    if nsenter -t "$pid" -m -S 942 -G 942 touch "$f" 2> /dev/null; then
      nsenter -t "$pid" -m rm -f "$f"
      fail "6 the supervisor's user cannot write $(dirname "$f") from inside the unit" "it made a file there (removed)"
    else
      pass "6 the supervisor's user cannot write $(dirname "$f") from inside the unit"
    fi
  done
fi

# 7. The supervisor reaches the network, and only what it should.
api=$(sed -n 's/^Environment=TINNOX_LAUNCHER_ENVIRONMENT=//p' "/usr/lib/systemd/system/$unit" | head -n 1)
started=$(systemctl show -p ActiveEnterTimestampMonotonic --value "$unit")
now=$(awk '{ printf "%d", $1 * 1000000 }' /proc/uptime)
age=$(((now - started) / 1000000))
if [ "$age" -lt 150 ]; then
  echo "pi-checks: the supervisor has run for $age s; waiting $((150 - age)) s for the updater's first check"
  sleep $((150 - age))
  log=$(journal)
fi
first=$(printf '%s\n' "$log" | grep -E '"event":"(update_not_offered|update_target)"' | tail -n 1 || true)
pointer_failed=$(with "$log" '"event":"update_pointer_failed"' | tail -n 1)
# A device paired after the updater's first check (2 minutes after start) has only that check's
# no_token until the next one, an hour later (CHECK_EVERY_MS, apps/player-supervisor/src/update/
# schedule.ts): not a failure, but nothing shown yet either.
paired_after=$(printf '%s\n' "$log" | awk '/"event":"update_pointer_failed"/ { seen = 1; next }
  seen && /"route":"state_(put|replace)_registration"/ { found = 1 } END { exit !found }' && echo yes || true)
if [ -n "$first" ]; then
  pass "7 the updater's check got an answer from the API ($(printf '%s' "$first" | grep -o '"event":"[a-z_]*"'))"
elif [ -n "$pointer_failed" ] && [ -n "$paired_after" ] &&
  printf '%s' "$pointer_failed" | grep -qF '"reason":"no_token"'; then
  skip "7 the updater's check got an answer from the API" "its only check ran before the device was paired (no_token); run again after the next, within 70 minutes"
elif [ -n "$pointer_failed" ]; then
  fail "7 the updater's check got an answer from the API" "$(printf '%s' "$pointer_failed" | cut -c1-300) (its reason and cause say whether the sandbox, the firewall, the certificate or the network stopped it)"
else
  fail "7 the updater's check got an answer from the API" "no update_not_offered, update_target or update_pointer_failed yet; last update line: $(printf '%s\n' "$log" | grep '"event":"update_' | tail -n 1 | cut -c1-200) (is the device paired?)"
fi
cross=$(with "$log" '"event":"update_failed"' '"reason":"cross_device"' | tail -n 1)
if [ -z "$cross" ]; then pass "7 no update failed for a link between two mounts"; else fail "7 no update failed for a link between two mounts" "$(printf '%s' "$cross" | cut -c1-200)"; fi
off=$(printf '%s\n' "$log" | grep -E '"event":"(update_off|update_start_failed)"' | tail -n 1 || true)
if [ -z "$off" ]; then pass "7 the updater is not off"; else fail "7 the updater is not off" "$(printf '%s' "$off" | cut -c1-200)"; fi
bpf=$(journal | grep -iE 'bpf|not supported' | tail -n 2 || true)
if [ -z "$bpf" ]; then pass "7 systemd applied the unit's filters (no bpf or not-supported line)"; else fail "7 systemd applied the unit's filters" "$(printf '%s' "$bpf" | cut -c1-300)"; fi
dropped() { nft list chain inet tinnox supervisor_out 2> /dev/null | sed -n 's/.*counter packets \([0-9]*\) bytes [0-9]* drop.*/\1/p' | head -n 1; }
# The drops of this script's own request to the router (below), as an earlier run on this boot
# left them: the counter it read right after that request, kept in /run, which a restart empties.
# A counter below it means the firewall was loaded again since, and its count started from zero.
own_drops=/run/tinnox-pi-checks.router-drops
before=$(dropped)
ours=$(cat "$own_drops" 2> /dev/null || true)
case $ours in '' | *[!0-9]*) ours=0 ;; esac
if [ -n "$before" ] && [ "$before" -lt "$ours" ]; then ours=0; fi
if [ -z "$before" ]; then
  fail "7 the firewall has dropped nothing the supervisor's user sent" "no chain supervisor_out with a counted drop: the firewall is not loaded as reviewed"
elif [ "$before" = "$ours" ]; then
  if [ "$ours" = 0 ]; then
    pass "7 the firewall has dropped nothing the supervisor's user sent"
  else
    pass "7 the firewall has dropped nothing the supervisor's user sent but an earlier run's request to the router ($ours packets)"
  fi
else
  fail "7 the firewall has dropped nothing the supervisor's user sent" "$((before - ours)) packets dropped since the firewall was loaded, besides the $ours of an earlier run's request to the router"
fi
rc=0
as_supervisor wget -q -T 10 -t 1 -O /dev/null "$api/" 2> /dev/null || rc=$?
# wget's 8 is an error status from the server: the API was reached.
if [ "$rc" = 0 ] || [ "$rc" = 8 ]; then
  pass "7 the supervisor's user reaches the API over HTTPS"
else
  fail "7 the supervisor's user reaches the API over HTTPS" "wget exit $rc (4 the network, 5 the certificate)"
fi
out=$(as_supervisor timeout 30 /usr/bin/node -e 'fetch(process.argv[1]).then((r) => console.log("status " + r.status), (e) => { console.log("failed " + ((e.cause && e.cause.code) || e.message)); process.exit(1); });' "$api/" 2>&1 || true)
case $out in
  'status '*) pass "7 Node, as the supervisor's user, gets an answer from the API with the image's certificate store ($out)" ;;
  *) fail "7 Node, as the supervisor's user, gets an answer from the API with the image's certificate store" "$(printf '%s' "$out" | tail -n 1 | cut -c1-200)" ;;
esac
gateway=$(ip -4 route show default 2> /dev/null | awk '{ print $3; exit }')
if [ "$mode" = read-only ]; then
  skip "7 the firewall drops a request of the supervisor's user to the router's port 80" "--read-only"
elif [ -z "$gateway" ] || [ -z "$before" ]; then
  skip "7 the firewall drops a request of the supervisor's user to the router's port 80" "no default route, or no counter"
else
  rc=0
  as_supervisor wget -q -T 5 -t 1 -O /dev/null "http://$gateway/" 2> /dev/null || rc=$?
  after=$(dropped)
  case $after in '' | *[!0-9]*) ;; *) printf '%s\n' "$after" > "$own_drops" ;; esac
  if [ "$rc" != 0 ] && [ "$rc" != 8 ] && [ "${after:-0}" -gt "$before" ]; then
    pass "7 the firewall drops a request of the supervisor's user to the router's port 80"
  else
    fail "7 the firewall drops a request of the supervisor's user to the router's port 80" "wget exit $rc, dropped packets $before then ${after:-none}"
  fi
fi

# 8 (the part a script can see). The window file agrees with the setup file on the card.
window=$(sed -n 's/^TINNOX_UPDATE_WINDOW=//p' /boot/firmware/tinnox-setup.txt 2> /dev/null | tr -d '\r' | head -n 1)
file=$(cat /data/update/window.json 2> /dev/null || true)
if [ -n "$window" ]; then
  if [ "$file" = "{\"version\":1,\"start\":\"${window%-*}\",\"end\":\"${window#*-}\"}" ]; then
    pass "8 /data/update/window.json is the setup file's window $window"
  else
    fail "8 /data/update/window.json is the setup file's window $window" "${file:-no file} (a setup file that is not valid sets no window)"
  fi
elif [ -z "$file" ] && [ ! -e /data/update/window.json ]; then
  pass "8 no window in the setup file, and no /data/update/window.json"
else
  fail "8 no window in the setup file, and no /data/update/window.json" "$file"
fi

# 9 (first half). The status the page reads.
status_failed=$(with "$log" '"event":"update_status"' | tail -n 1)
if [ -z "$status_failed" ]; then pass "9 no update_status failure in the journal"; else fail "9 no update_status failure in the journal" "$(printf '%s' "$status_failed" | cut -c1-200)"; fi
status=$(wget -q -T 5 -t 1 -O - --header 'Origin: http://127.0.0.1:7421' --header 'Sec-Fetch-Site: same-origin' \
  --header 'X-Tinnox-Local: 1' http://127.0.0.1:7421/local/update/status 2> /dev/null || true)
case $status in
  *'"updater":"on"'*) pass "9 the update status says the updater is on ($(printf '%s' "$status" | grep -o '"release":{[^}]*}'))" ;;
  *) fail "9 the update status says the updater is on" "$(printf '%s' "${status:-no answer}" | cut -c1-200)" ;;
esac

# 4 and 5 change what runs, so they come last.
if [ "$mode" = read-only ]; then
  skip "4 a stop is a stop" "--read-only"
  skip "5 a killed launcher comes back alone" "--read-only"
else
  # 4. A stop is a stop: the launcher stops its child and both end cleanly.
  trap 'systemctl start "$unit"' EXIT
  since=$(date '+%Y-%m-%d %H:%M:%S')
  timeout 45 systemctl stop "$unit"
  stop_log=$(journal --since "$since")
  for want in stopping child_stopping 'child_exited "code":0' 'stopped "code":0'; do
    # shellcheck disable=SC2086 # the event and its fields are separate words
    set -- $want
    event=$1
    shift
    if [ -n "$(with "$stop_log" "\"event\":\"$event\"" "$@")" ]; then
      pass "4 the stop logged $want"
    else
      fail "4 the stop logged $want" "last: $(with "$stop_log" "\"event\":\"$event\"" | tail -n 1 | cut -c1-200)"
    fi
  done
  got="$(systemctl show -p KillMode --value "$unit") $(systemctl show -p Result --value "$unit")"
  if [ "$got" = 'mixed success' ]; then pass "4 the unit stopped with KillMode mixed and the result success"; else fail "4 the unit stopped with KillMode mixed and the result success" "$got"; fi
  left=$(pgrep -u "$user" -a node || true)
  if [ -z "$left" ]; then pass "4 no process of $user is left"; else fail "4 no process of $user is left" "$(printf '%s' "$left" | tr '\n' ';')"; fi
  systemctl start "$unit"
  trap - EXIT
  up=no
  for _ in $(seq 60); do
    if health; then up=yes; break; fi
    sleep 1
  done
  if [ "$up" = yes ]; then pass "4 started again, the supervisor answers within 60 s"; else fail "4 started again, the supervisor answers within 60 s" "no answer"; fi

  # 5. A killed launcher comes back alone, and takes no old child with it.
  old_pid=$(main_pid)
  old_child=$(pgrep -P "$old_pid" | head -n 1)
  kill -KILL "$old_pid"
  back=no
  for _ in $(seq 40); do
    new_pid=$(main_pid)
    if [ "$new_pid" != 0 ] && [ "$new_pid" != "$old_pid" ] && [ -n "$(pgrep -P "$new_pid" || true)" ]; then back=yes; break; fi
    sleep 1
  done
  if [ "$back" = yes ]; then pass "5 a new launcher with a child within 40 s of the kill"; else fail "5 a new launcher with a child within 40 s of the kill" "main pid $(main_pid)"; fi
  count=$(pgrep -u "$user" node | grep -c . || true)
  if [ "$count" = 2 ] && { [ -z "$old_child" ] || ! kill -0 "$old_child" 2> /dev/null; }; then
    pass "5 one launcher and one child, the old child gone"
  else
    fail "5 one launcher and one child, the old child gone" "$(pgrep -u "$user" -a node | tr '\n' ';')"
  fi
  up=no
  for _ in $(seq 60); do
    if health; then up=yes; break; fi
    sleep 1
  done
  if [ "$up" = yes ]; then pass "5 the supervisor answers again within 60 s"; else fail "5 the supervisor answers again within 60 s" "no answer"; fi
fi

echo
echo "pi-checks: $passed passed, $failed failed, $skipped skipped ($mode), script of commit $script_commit, image of commit ${image_commit:-unknown}"
if [ "$script_commit" != "${image_commit:-}" ]; then
  echo "pi-checks: the script and the image are of different commits: run the script of the commit the image was built from"
fi
[ "$failed" -eq 0 ]
REMOTE
}

echo "pi-checks.sh: $mode, on $destination, script of commit $commit"
remote | ssh -o BatchMode=yes -o ConnectTimeout=15 "$destination" "sudo -n bash -s -- $mode $commit"
