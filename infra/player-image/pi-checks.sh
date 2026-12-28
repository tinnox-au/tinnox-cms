#!/usr/bin/env bash
# The checks of README.md section 19.9 that a script can run, and two of 16.10, against a Raspberry Pi running the
# TEST image on the bench, over SSH. The image build cannot run the supervisor's and the fetcher's
# units under systemd (their mounts, their filters, the firewall's output chains), so this is
# where the sandbox and the network path of the updates are checked. Record what it prints, for the commit the image was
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
#   - check 7 asks the fetcher, through its socket, for the API's update route with no token (one
#     request to the API, answered 401) and for an address it must refuse; sends one request to
#     the API as root from inside the supervisor's control group, which the unit's packet filter
#     must drop; and, unless --read-only, one to the API as the supervisor's user and one to the
#     router's port 80 as the fetcher's user, which the firewall must drop: the drop counters of
#     the chains supervisor_out and fetcher_out rise; the supervisor's counter after it goes in
#     /run/tinnox-pi-checks.supervisor-drops, so that a later run on the same boot does not count
#     those drops as the supervisor's own;
#   - checks 4 and 5, run last, stop and start tinnox-supervisor.service and then kill the
#     launcher: the screen shows the browser's waiting page for some seconds each time; the
#     pairing, the state and the media stay. The service is started again if the script ends
#     half-way.
# --read-only skips checks 4, 5 and 6 and the two requests of check 7 the firewall must drop, and
# changes nothing: it sends the requests through the fetcher and the one from the control group.
#
# Checks 4 and 5 are also skipped, with the reason, while an update is under way or may start
# before they end: the launcher counts a trial cut by a stop or a kill as a deferral, and the
# release is held back for 20 hours. It is 30 minutes when the cut is that release's first
# deferral and the release that runs as current carries the rule of design 13.4 (CMS-83); a
# release built before it, the factory release of an older image among them, waits 20 hours
# after every cut (bench Pi, 10 December 2026, release 5). Skipped when the launcher's selection
# record names a trial, or a restored release still being judged after a failed one, or cannot
# be read; when the supervisor's request for a trial (request.json) is there; when the update
# status of check 9 says it is switching; and when a release waits, or downloads,
# and the device's clock is inside the update window or within 10 minutes of its opening (checks
# 4 and 5 take up to about 4 minutes), unless the schedule says it cannot switch (resting, no
# zone, a window file not valid). Only codes and sequence numbers are printed, never the record.
# No wait after the supervisor's start is needed: check 7 already waits until it has run 150 s,
# past its first check (2 minutes), and the supervisor that check 4 starts again is killed by
# check 5 well before its own first check. A status the supervisor does not give (check 9 failed)
# leaves only the record and the request to go by.
#
#   infra/player-image/pi-checks.sh --print-remote    prints the part that runs on the device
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
destination=''
if [ "$*" = --print-remote ]; then
  mode=print-remote
else
  if [ "${1:-}" = --read-only ]; then
    mode=read-only
    shift
  fi
  [ $# -eq 1 ] || usage
  destination=$1
  case $destination in
    -* | '') usage ;;
  esac
fi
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
# Matched on the command line, not the process name: Node 24 names its main thread "MainThread",
# so `pgrep node` finds no process of the launcher or the supervisor at all.
node_cmd='^/usr/bin/node '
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
as_fetcher() { setpriv --reuid=943 --regid=943 --clear-groups "$@"; }
fetcher_unit=tinnox-fetcher.service
socket=/run/tinnox-fetcher/fetcher.sock
# One request to the fetcher through its socket, as the supervisor's user in the fetcher's group
# (what the supervisor's unit is): prints "<status> <the host's status> <failure> <cause>".
ask_fetcher() {
  setpriv --reuid=942 --regid=942 --groups=943 timeout 60 /usr/bin/node -e '
    const [socketPath, url] = process.argv.slice(1);
    const r = require("node:http").request(
      { socketPath, path: url === "about" ? "/v1/about" : "/v1/get", agent: false, headers: url === "about" ? {} : { "tinnox-fetch-url": url } },
      (res) => { let body = ""; res.on("data", (c) => (body += c)); res.on("end", () => console.log([res.statusCode, res.headers["tinnox-fetcher-status"] || "-", res.headers["tinnox-fetcher-failure"] || "-", res.headers["tinnox-fetcher-cause"] || "-", url === "about" ? body.trim() : ""].join(" ").trim())); });
    r.on("error", (e) => console.log("error " + (e.code || e.message)));
    r.end();' "$socket" "$1" 2>&1 || true
}

uid=$(id -u "$user" 2> /dev/null || true)
if [ "$uid" != 942 ]; then
  echo "FAIL  0 this is not a TINNOX player image of step 15 (no user $user with uid 942)"
  exit 1
fi
if [ "$(id -u tinnox-fetcher 2> /dev/null || true)" != 943 ]; then
  echo "FAIL  0 this image has no fetcher (no user tinnox-fetcher with uid 943): it was built before board card CMS-63, and an older copy of this script checks it"
  exit 1
fi
if [ ! -x /usr/sbin/sshd ]; then
  echo "FAIL  0 this image has no SSH server: it is not the test image"
  exit 1
fi
info=$(cat /opt/tinnox/BUILD-INFO 2> /dev/null || true)
image_commit=$(printf '%s\n' "$info" | sed -n 's/^commit: //p' | head -n 1)
echo "pi-checks: on $(hostname), image built from commit ${image_commit:-unknown}, $(printf '%s\n' "$info" | grep '^release: ' || echo 'no release line')"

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

# 7. The updater reaches the network through the fetcher, and nothing else of the supervisor's
# does.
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
# The fetcher (README.md 19.11): its unit runs it as its own user; its socket is its user's and
# its group's; the supervisor says it asks the fetcher; and the fetcher, asked as the supervisor's
# unit asks it, names this image's two addresses, gets an answer from the API (so names, TLS with
# the image's Node's certificate authorities, its sandbox and the firewall's chain for its user all let it
# through) and refuses any other address.
if [ "$(systemctl is-active "$fetcher_unit")" = active ]; then pass "7 the fetcher's unit is active"; else fail "7 the fetcher's unit is active" "$(systemctl is-active "$fetcher_unit")"; fi
fetcher_args=$(ps -o uid=,args= -p "$(systemctl show -p MainPID --value "$fetcher_unit")" 2> /dev/null | tr -s ' ' | sed 's/^ //' || true)
if [ "$fetcher_args" = "943 /usr/bin/node /opt/tinnox/fetcher/fetcher.mjs" ]; then
  pass "7 the fetcher's main process is the fetcher, as tinnox-fetcher"
else
  fail "7 the fetcher's main process is the fetcher, as tinnox-fetcher" "$fetcher_args"
fi
got="$(stat -c '%F %u %g %a' "$socket" 2> /dev/null || echo missing); $(stat -c '%u %g %a' "$(dirname "$socket")" 2> /dev/null || echo missing)"
if [ "$got" = "socket 943 943 660; 943 943 750" ]; then
  pass "7 the fetcher's socket is its user's and its group's (0660, in a directory 0750)"
else
  fail "7 the fetcher's socket is its user's and its group's (0660, in a directory 0750)" "$got"
fi
fetcher_bad=$(journalctl -b -u "$fetcher_unit" -o cat --no-pager 2> /dev/null | grep -E '"event":"(start_refused|start_failed)"|bpf|not supported' | tail -n 2 || true)
if [ -z "$fetcher_bad" ]; then pass "7 no failure of the fetcher in the journal"; else fail "7 no failure of the fetcher in the journal" "$(printf '%s' "$fetcher_bad" | cut -c1-300)"; fi
if [ -n "$(with "$log" '"event":"update_network"' '"through":"fetcher"')" ]; then
  pass "7 the supervisor's updater asks the fetcher"
else
  fail "7 the supervisor's updater asks the fetcher" "no update_network line with through fetcher: $(with "$log" '"event":"update_network"' | tail -n 1 | cut -c1-200) (a release built before board card CMS-63 asks the network itself, which this image drops)"
fi
# The image's features (README.md 19.12, board card CMS-82): the file lists what an image of this
# kind has, root's 0644, and the supervisor read as many names from it at its start (a release
# built before CMS-82 does not log it). The kind is the image's own name, which its build wrote
# into os-release (build.sh names the touch images apart), never guessed from the list or from the
# web window's unit: a list that lost a name must fail here. Only a test image has SSH. An image
# with no list fails both checks: one built before CMS-82 is checked by the script of its commit.
image_id=$(sed -n 's/^IMAGE_ID="\(.*\)"$/\1/p' /etc/os-release 2> /dev/null)
case $image_id in
  tinnox-player-test) features_want='fetcher-1 web-frame-1 web-window-1' features_count=3 ;;
  tinnox-player-test-touch) features_want='fetcher-1' features_count=1 ;;
  tinnox-player-test-touch-bench) features_want='fetcher-1 touch-1' features_count=2 ;;
  *) features_want='' features_count='an unknown count' ;;
esac
features_check="7 /opt/tinnox/image-features lists $features_want alone, as $image_id does, root's 0644"
features_got="$(stat -c '%u %g %a' /opt/tinnox/image-features 2> /dev/null || echo missing); $(tr '\n' ' ' 2> /dev/null < /opt/tinnox/image-features)"
if [ -z "$features_want" ]; then
  fail "7 /opt/tinnox/image-features lists what the image's kind does" "IMAGE_ID in /etc/os-release names no test image: '$(printf '%s' "$image_id" | tr -c '[:print:]' '?' | cut -c1-120)'"
elif [ "$features_got" = "0 0 644; $features_want " ]; then
  pass "$features_check"
else
  fail "$features_check" "$(printf '%s' "$features_got" | tr -c '[:print:]' '?' | cut -c1-120)"
fi
features_line=$(with "$log" '"event":"update_image_features"' | tail -n 1)
if [ -z "$features_line" ]; then
  skip "7 the supervisor read the image's features" "no update_image_features line: the running release was built before board card CMS-82"
elif [ -e /opt/tinnox/image-features ] && [ -n "$(with "$features_line" '"source":"file"' "\"count\":$features_count" '"fault":null')" ]; then
  pass "7 the supervisor read the image's features from the file ($features_count, no fault)"
elif [ ! -e /opt/tinnox/image-features ]; then
  fail "7 the supervisor read the image's features" "missing: the image has no /opt/tinnox/image-features to read ($(printf '%s' "$features_line" | cut -c1-200))"
else
  fail "7 the supervisor read the image's features" "$(printf '%s' "$features_line" | cut -c1-200) (from the file, $features_count and no fault, was expected)"
fi
file_base=$(sed -n 's/^Environment=TINNOX_FETCHER_FILE_BASE=//p' "/usr/lib/systemd/system/$fetcher_unit" | head -n 1)
out=$(ask_fetcher about)
if [ "$out" = "200 - - - {\"format\":\"tinnox-fetcher\",\"version\":1,\"apiOrigin\":\"$api\",\"fileBase\":\"$file_base\"}" ]; then
  pass "7 the fetcher names the image's API origin and file host"
else
  fail "7 the fetcher names the image's API origin and file host" "$(printf '%s' "$out" | cut -c1-300)"
fi
out=$(ask_fetcher "$api/player/update")
case $out in
  '200 '[1-5][0-9][0-9]' - -') pass "7 the fetcher gets an answer from the API over HTTPS (status ${out#200 }, with no token)" ;;
  *) fail "7 the fetcher gets an answer from the API over HTTPS" "$out (its failure and cause say whether a name, the certificate, the firewall or the network stopped it)" ;;
esac
out=$(ask_fetcher "https://example.com/player/update")
if [ "$out" = '403 - destination -' ]; then
  pass "7 the fetcher refuses an address under neither of its two"
else
  fail "7 the fetcher refuses an address under neither of its two" "$out"
fi
out=$(as_supervisor timeout 30 /usr/bin/node -e 'require("node:http").request({ socketPath: process.argv[1], path: "/v1/about" }, () => console.log("opened")).on("error", (e) => console.log(e.code)).end();' "$socket" 2>&1 || true)
if [ "$out" = EACCES ]; then
  pass "7 the supervisor's user without the fetcher's group cannot open the socket"
else
  fail "7 the supervisor's user without the fetcher's group cannot open the socket" "$out"
fi
kiosk=$(id -u kiosk 2> /dev/null || true)
out=$(setpriv --reuid="$kiosk" --regid="$(id -g kiosk)" --init-groups timeout 30 /usr/bin/node -e 'require("node:http").request({ socketPath: process.argv[1], path: "/v1/about" }, () => console.log("opened")).on("error", (e) => console.log(e.code)).end();' "$socket" 2>&1 || true)
if [ "$out" = EACCES ]; then pass "7 the kiosk user cannot open the fetcher's socket"; else fail "7 the kiosk user cannot open the fetcher's socket" "$out"; fi

# The supervisor's packet filter (README.md 19.2): systemd says the unit has it, and a request to
# the API from inside the unit's control group gets nowhere. As root, which the firewall's chains
# for the two users do not name: what stops it is the unit's own filter. The same request from
# outside the control group must get through, or the first proves nothing.
words() { tr -s ' ' '\n' | grep . | sort | tr '\n' ' '; }
filter="$(systemctl show -p IPAddressDeny --value "$unit" | words)| $(systemctl show -p IPAddressAllow --value "$unit" | words)"
if [ "$filter" = '0.0.0.0/0 ::/0 | 127.0.0.0/8 ::1/128 ' ]; then
  pass "7 the supervisor's unit drops every packet but loopback (systemd: deny $filter allow)"
else
  fail "7 the supervisor's unit drops every packet but loopback" "IPAddressDeny | IPAddressAllow, as systemd shows them: $filter"
fi
group=/sys/fs/cgroup$(systemctl show -p ControlGroup --value "$unit")/cgroup.procs
rc=0
wget -q -T 10 -t 1 -O /dev/null "$api/" 2> /dev/null || rc=$?
if [ "$rc" != 0 ] && [ "$rc" != 8 ]; then
  skip "7 a request to the API from inside the supervisor's control group gets nowhere" "root cannot reach the API from outside it either (wget exit $rc)"
elif [ ! -w "$group" ]; then
  fail "7 a request to the API from inside the supervisor's control group gets nowhere" "no control group at $group"
else
  rc=0
  sh -c 'echo $$ > "$1" && exec wget -q -T 10 -t 1 -O /dev/null "$2/"' sh "$group" "$api" 2> /dev/null || rc=$?
  if [ "$rc" != 0 ] && [ "$rc" != 8 ]; then
    pass "7 a request to the API from inside the supervisor's control group gets nowhere (wget exit $rc)"
  else
    fail "7 a request to the API from inside the supervisor's control group gets nowhere" "wget exit $rc (0 or 8: the API answered, so the unit's packet filter is not in force)"
  fi
  if health; then pass "7 the supervisor still answers on loopback"; else fail "7 the supervisor still answers on loopback" "no answer"; fi
fi

# The firewall's two chains (README.md 16.5), a second layer: the supervisor's user sends on
# loopback only, the fetcher's user to port 53 and to TCP 443 or the API's port only.
dropped() { nft list chain inet tinnox "$1" 2> /dev/null | sed -n 's/.*counter packets \([0-9]*\) bytes [0-9]* drop.*/\1/p' | head -n 1; }
# The drops of this script's own request as the supervisor's user (below), as an earlier run on
# this boot left them: the counter it read right after that request, kept in /run, which a restart
# empties. A counter below it means the firewall was loaded again since, and its count started
# from zero.
own_drops=/run/tinnox-pi-checks.supervisor-drops
before=$(dropped supervisor_out)
ours=$(cat "$own_drops" 2> /dev/null || true)
case $ours in '' | *[!0-9]*) ours=0 ;; esac
if [ -n "$before" ] && [ "$before" -lt "$ours" ]; then ours=0; fi
if [ -z "$before" ]; then
  fail "7 the firewall has dropped nothing the supervisor's user sent" "no chain supervisor_out with a counted drop: the firewall is not loaded as reviewed"
elif [ "$before" = "$ours" ]; then
  if [ "$ours" = 0 ]; then
    pass "7 the firewall has dropped nothing the supervisor's user sent"
  else
    pass "7 the firewall has dropped nothing the supervisor's user sent but an earlier run's own request ($ours packets)"
  fi
else
  fail "7 the firewall has dropped nothing the supervisor's user sent" "$((before - ours)) packets dropped since the firewall was loaded, besides the $ours of an earlier run's own request: a supervisor asked the network itself"
fi
gateway=$(ip -4 route show default 2> /dev/null | awk '{ print $3; exit }')
fetcher_before=$(dropped fetcher_out)
if [ "$mode" = read-only ]; then
  skip "7 the firewall drops a request of the supervisor's user to the API" "--read-only"
  skip "7 the firewall drops a request of the fetcher's user to the router's port 80" "--read-only"
else
  if [ -z "$before" ]; then
    skip "7 the firewall drops a request of the supervisor's user to the API" "no counter"
  else
    rc=0
    as_supervisor wget -q -T 5 -t 1 -O /dev/null "$api/" 2> /dev/null || rc=$?
    after=$(dropped supervisor_out)
    case $after in '' | *[!0-9]*) ;; *) printf '%s\n' "$after" > "$own_drops" ;; esac
    if [ "$rc" != 0 ] && [ "$rc" != 8 ] && [ "${after:-0}" -gt "$before" ]; then
      pass "7 the firewall drops a request of the supervisor's user to the API"
    else
      fail "7 the firewall drops a request of the supervisor's user to the API" "wget exit $rc, dropped packets $before then ${after:-none}"
    fi
  fi
  if [ -z "$gateway" ] || [ -z "$fetcher_before" ]; then
    skip "7 the firewall drops a request of the fetcher's user to the router's port 80" "no default route, or no chain fetcher_out with a counted drop"
  else
    rc=0
    as_fetcher wget -q -T 5 -t 1 -O /dev/null "http://$gateway/" 2> /dev/null || rc=$?
    fetcher_after=$(dropped fetcher_out)
    if [ "$rc" != 0 ] && [ "$rc" != 8 ] && [ "${fetcher_after:-0}" -gt "$fetcher_before" ]; then
      pass "7 the firewall drops a request of the fetcher's user to the router's port 80"
    else
      fail "7 the firewall drops a request of the fetcher's user to the router's port 80" "wget exit $rc, dropped packets $fetcher_before then ${fetcher_after:-none}"
    fi
  fi
fi

# 16.10, checks 2 and 5 (the parts a script can see): the two controls that fail open. An overlay
# that could not be set up leaves the card's root writable, a rule set that did not load leaves
# every port open, and the device plays on in both cases.
root_type=$(findmnt -no FSTYPE / 2> /dev/null || true)
if [ "$root_type" = overlay ]; then pass "16.10 check 2: / is an overlay"; else fail "16.10 check 2: / is an overlay" "${root_type:-findmnt says nothing} (the card's own root, writable, unless cmdline.txt was changed to overlayroot=disabled by hand)"; fi
lower=$(findmnt -no FSTYPE,OPTIONS -M /media/root-ro 2> /dev/null | tr -s ' ' || true)
case ",${lower#* }," in
  *,ro,*) pass "16.10 check 2: the card's root, /media/root-ro, is mounted read-only" ;;
  *) fail "16.10 check 2: the card's root, /media/root-ro, is mounted read-only" "${lower:-not mounted}" ;;
esac
overlay_log=$(tail -n 1 /run/initramfs/overlayroot.log 2> /dev/null || true)
case $overlay_log in
  *'configured root with '*) pass "16.10 check 2: overlayroot's log ends with \"configured root\"" ;;
  *) fail "16.10 check 2: overlayroot's log ends with \"configured root\"" "$(printf '%s' "${overlay_log:-no /run/initramfs/overlayroot.log}" | cut -c1-200)" ;;
esac
# The kernel and the initramfs the firmware loads, the overlay's script in the second, are the ones
# the build recorded in the image.
if out=$(cd /boot/firmware && sha256sum --strict -c /usr/share/tinnox/image/boot.sha256 2>&1); then
  pass "16.10 check 2: the boot partition's kernel and initramfs are the ones the image records"
else
  fail "16.10 check 2: the boot partition's kernel and initramfs are the ones the image records" "$(printf '%s' "$out" | tr '\n' ' ' | cut -c1-200) (an image built before the record has none; a package installed by hand on the device may have made them again)"
fi
if out=$(nft list table inet tinnox 2>&1); then
  pass "16.10 check 5: the firewall's table inet tinnox is loaded"
else
  fail "16.10 check 5: the firewall's table inet tinnox is loaded" "$(printf '%s' "$out" | head -n 1 | cut -c1-200)"
fi
# The kernel's guard against planted links, FIFOs and files, as the kernel holds it now.
want='fs.protected_symlinks=1 fs.protected_hardlinks=1 fs.protected_fifos=1 fs.protected_regular=2'
got=''
for setting in $want; do
  key=${setting%=*}
  got="$got${got:+ }$key=$(cat "/proc/sys/${key%.*}/${key#*.}" 2> /dev/null || echo none)"
done
if [ "$got" = "$want" ]; then
  pass "16.10 check 5: the kernel's protections of links, FIFOs and files are on ($want)"
else
  fail "16.10 check 5: the kernel's protections of links, FIFOs and files are on" "$got, not $want"
fi
# The two IPv4 keys the image sets with a "*" (50-tinnox-network.conf), as the kernel holds them
# now. It keeps one value for "all", one for "default" and one for each interface, so every one
# is read: one that differs was changed after the boot, or the image's file did not reach it.
want='net.ipv4.conf.*.rp_filter=2 net.ipv4.conf.*.accept_source_route=0'
got='' names=''
for dir in /proc/sys/net/ipv4/conf/*/; do
  name=${dir%/}
  name=${name##*/}
  names="$names${names:+ }$name"
  for setting in rp_filter=2 accept_source_route=0; do
    value=$(cat "$dir${setting%=*}" 2> /dev/null || echo none)
    [ "$value" = "${setting#*=}" ] || got="$got${got:+ }net.ipv4.conf.$name.${setting%=*}=$value"
  done
done
if [ -z "$got" ]; then
  pass "16.10 check 5: IPv4's loose source check is on and source routes are refused on every interface ($want, read for: $names)"
else
  fail "16.10 check 5: IPv4's loose source check is on and source routes are refused on every interface" "$got, not $want (read for: $names)"
fi
# The card's own resolver file. Under the overlay /media/root-ro is the card's root as it was
# written: its /etc/resolv.conf is what every boot starts with, and every program's lookups go to
# the name servers that file holds until a network gives others. The build leaves comments only
# (cleanup10-resolv-conf); a card built before that carries its build machine's name server.
# Without the overlay / is the card itself and NetworkManager has written the file there.
card=/media/root-ro/etc/resolv.conf
if [ "$root_type" != overlay ]; then
  skip "16.10 check 5: the card's own /etc/resolv.conf names no name server" "/ is not an overlay, so the card's file is the one NetworkManager writes"
elif [ -f "$card" ] && [ ! -L "$card" ] && ! grep -qvE '^(#.*)?$' "$card"; then
  pass "16.10 check 5: the card's own /etc/resolv.conf names no name server"
else
  fail "16.10 check 5: the card's own /etc/resolv.conf names no name server" "$(if [ -f "$card" ] && [ ! -L "$card" ]; then echo "$(grep -cvE '^(#.*)?$' "$card") line(s) that are not comments"; else echo 'not a regular file'; fi) (an image built before the build wrote this file carries its build machine's name server, and a card that ran with the overlay off carries its last network's: write the card again)"
fi
# The name servers the firewall lets the two browsers ask (tinnox-firewall-sets) are the ones
# NetworkManager names in its files in /run: one missing and the player cannot find the API, one
# more and port 53 is open to a host the network did not name. Counts only, never an address.
named=$(cat /run/NetworkManager/resolv.conf /run/NetworkManager/no-stub-resolv.conf 2> /dev/null | awk '$1 == "nameserver" { sub(/%.*/, "", $2); print $2 }' | sort -u || true)
held=$(for set in resolvers4 resolvers6; do nft list set inet tinnox "$set" 2> /dev/null | tr -d ' \n\t' | sed -n 's/.*elements={\([^}]*\)}.*/\1\n/p' | tr ',' '\n'; done | grep . | sort -u || true)
if [ "$named" != "$held" ]; then
  fail "16.10 check 5: the firewall lets port 53 out to NetworkManager's name servers and no other" "NetworkManager names $(printf '%s' "$named" | grep -c . || true), the sets hold $(printf '%s' "$held" | grep -c . || true), and they are not the same (journalctl -u tinnox-firewall-sets)"
elif [ -z "$named" ]; then
  skip "16.10 check 5: the firewall lets port 53 out to NetworkManager's name servers and no other" "the network gave no name server, and the sets hold none"
else
  pass "16.10 check 5: the firewall lets port 53 out to NetworkManager's name servers and no other"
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

# Whether an update is under way, or may start while checks 4 and 5 run (the header says why and
# from what). Prints "none" or the reason; nothing if it could not run.
update_busy() {
  timeout 30 /usr/bin/node -e '
    const fs = require("node:fs");
    const { createHash } = require("node:crypto");
    const [dir, statusText, now] = process.argv.slice(1);
    const say = (reason) => { console.log(reason); process.exit(0); };
    // One generation of the selection (apps/player-supervisor/src/update/selection-files.ts):
    // "absent", null when it cannot be read, or the object of its second line.
    const generation = (name) => {
      let bytes;
      try { bytes = fs.readFileSync(dir + "/" + name); } catch (e) { return e.code === "ENOENT" ? "absent" : null; }
      const end = bytes.indexOf(10);
      if (end < 0 || bytes[bytes.length - 1] !== 10) return null;
      try {
        const header = JSON.parse(bytes.subarray(0, end).toString());
        const body = bytes.subarray(end + 1, bytes.length - 1);
        if (header.format !== "tinnox-player-selection" || header.version !== 1 || header.bytes !== body.length ||
          createHash("sha256").update(body).digest("hex") !== header.sha256) return null;
        const value = JSON.parse(body.toString());
        return value !== null && typeof value === "object" && "trial" in value && "pending" in value ? value : null;
      } catch { return null; }
    };
    // The file, or its previous generation when the file cannot be read or is lost, as the launcher reads it.
    const first = generation("selection.json");
    const selection = first !== null && first !== "absent" ? first : generation("selection.json.previous");
    if (selection === null || (selection === "absent" && first === null)) {
      say("the selection record of the launcher cannot be read, so whether a trial runs is not known: see the journal");
    }
    const sequence = (entry) => entry.release?.sequence ?? "?";
    if (selection !== "absent" && selection.trial) {
      say(`a trial of release ${sequence(selection.trial)} is running: run again after it ends (trial_confirmed, trial_failed, trial_inconclusive in the journal)`);
    }
    if (selection !== "absent" && selection.pending) {
      say(`the trial of release ${sequence(selection.pending)} failed and the restored release is judged in its healthy window: run again in a few minutes`);
    }
    if (fs.existsSync(dir + "/request.json")) say("the supervisor has asked the launcher for a trial: run again after it ends");
    let status = null;
    try { status = JSON.parse(statusText); } catch {}
    const schedule = status?.schedule ?? null;
    if (schedule === null) say("none");
    if (schedule.state === "switching") say("the supervisor is switching to the release that waits: run again after its trial ends");
    const download = status.download;
    const next = status.waiting?.sequence ?? (["working", "retrying"].includes(download?.phase) ? download.sequence : null);
    if (next === null || ["resting", "zone_not_set", "zone_unknown", "window_invalid"].includes(schedule.state)) say("none");
    const window = schedule.window ?? { start: "02:00", end: "05:00" };
    const minute = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const [n, s, e] = [now, window.start, window.end].map(minute);
    const open = (n - s + 1440) % 1440 < (e - s + 1440) % 1440;
    if (open || (s - n + 1440) % 1440 <= 10) {
      say(`release ${next} ${status.waiting ? "waits" : "downloads"} and the update window ${window.start}-${window.end} is ${open ? "open" : "about to open"}, when a check may switch to it: run again outside the window`);
    }
    say("none");' /data/update "$status" "$(date +%H:%M)" 2> /dev/null || true
}

# 4 and 5 change what runs, so they come last.
busy=none
[ "$mode" = read-only ] || busy=$(update_busy)
if [ "$mode" = read-only ]; then
  skip "4 a stop is a stop" "--read-only"
  skip "5 a killed launcher comes back alone" "--read-only"
elif [ "$busy" != none ]; then
  busy=${busy:-whether an update is under way could not be read: see the journal}
  skip "4 a stop is a stop" "$busy"
  skip "5 a killed launcher comes back alone" "$busy"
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
  left=$(pgrep -u "$user" -a -f "$node_cmd" || true)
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
  count=$(pgrep -u "$user" -f "$node_cmd" | grep -c . || true)
  if [ "$count" = 2 ] && { [ -z "$old_child" ] || ! kill -0 "$old_child" 2> /dev/null; }; then
    pass "5 one launcher and one child, the old child gone"
  else
    fail "5 one launcher and one child, the old child gone" "$(pgrep -u "$user" -a -f "$node_cmd" | tr '\n' ';')"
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

if [ "$mode" = print-remote ]; then
  remote
  exit 0
fi
echo "pi-checks.sh: $mode, on $destination, script of commit $commit"
remote | ssh -o BatchMode=yes -o ConnectTimeout=15 "$destination" "sudo -n bash -s -- $mode $commit"
