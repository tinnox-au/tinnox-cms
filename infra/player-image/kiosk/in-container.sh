#!/usr/bin/env bash
# Run by test-kiosk.sh in the tests container (privileged, no network), with the image's directory
# read-only at /img, this directory read-only at /kiosk and the results directory at /results.
# Starts the image's own labwc on an in-memory screen and the image's own Chromium on it, as the
# user kiosk, in the image's root, and has the page kiosk/index.html say what that browser can do:
#
#   kiosk mode        the image's kiosk-browser itself, with its own command line and
#                     environment, on the address its player.conf names on the device,
#                     http://127.0.0.1:7421/, where kiosk/serve.py answers here;
#   web-window mode   on an image whose feature list names the web window: Chromium with the
#                     command line of the image's web-window launcher (no GPU), read from the
#                     launcher's text, on the same page.
#
# In each mode: both programs must still run once the page has reported; every file a process of
# the kiosk has mapped must exist; and the report (the page's, the colours of the screenshot's
# four quarters, the libraries mapped) must equal kiosk/expected.json's for the mode, key by key
# (kiosk/judge.py). One line for each of these goes to /results/kiosk.tests.txt and to stdout,
# "ok    ..." or "FAIL  ..."; exits 0 when none failed.
#
# What stands in for the device: the image's root, read-only under an overlay in RAM; /dev with
# five nodes and no display, GPU or input device, so labwc runs its headless backend with the
# pixman renderer (WLR_BACKENDS, WLR_RENDERER) and Mesa gives Chromium llvmpipe, the software
# driver in libgallium (and with it libLLVM and libz3), where the Pi gives V3D; /run/user/<kiosk>,
# a tmpfs as logind makes it; /data, a tmpfs with the kiosk's home and player.conf; and Chromium
# without its sandbox (the container gives the kiosk user no user namespaces), through a wrapper
# that adds --no-sandbox, records the arguments and changes nothing else.
#
# What it does not show: V3D, hardware video decoding, a real display or its modes, input
# devices, sound, the units themselves (logind, PAM, the sandboxes, the restarts), and of the web
# window anything but Chromium's flags: its own user, its restricted compositor socket, its
# https-only policy and its limits are test-web-units.sh's and the Pi's. A library that a process
# opens and closes again is not in its maps.
set -euo pipefail

name=$1
image=/img/tinnox-player-$name.img
results=/results
port=7421
url=http://127.0.0.1:$port/
# How long the page may take to report. It gives up on its clip by itself after 40 s.
report_wait=120

fail() {
  echo "test-kiosk: $*" >&2
  exit 1
}

lines=$results/kiosk.tests.txt
: > "$lines"
failures=0
verdict() { # mode, ok or FAIL, what
  [[ $2 == ok ]] || failures=$((failures + 1))
  printf '%-4s  %s mode: %s\n' "$2" "$1" "$3" | tee -a "$lines"
}
# What the results directory holds belongs to whoever ran the test, also when it stops early.
trap '[[ -z ${OWNER:-} ]] || chown -R "$OWNER" "$results"' EXIT

start() { # partition index: its offset in bytes
  sfdisk --json "$image" | python3 -c "import json, sys; print(json.load(sys.stdin)['partitiontable']['partitions'][$1]['start'] * 512)"
}

mkdir -p /lower /upper /r
mount -o ro,loop,offset="$(start 1)" "$image" /lower
mount -t tmpfs -o size=1g tmpfs /upper
mkdir /upper/u /upper/w /upper/work
mount -t overlay overlay -o lowerdir=/lower,upperdir=/upper/u,workdir=/upper/w /r
work=/upper/work

mount -t proc proc /r/proc
mount -t sysfs -o ro sysfs /r/sys
mount -t tmpfs -o mode=0755 tmpfs /r/dev
for node in null:3 zero:5 full:7 random:8 urandom:9; do
  mknod -m 666 "/r/dev/${node%:*}" c 1 "${node#*:}"
done
# /dev/shm of its own and small, as on a Pi 5 of up to 8 GB: kiosk-browser then gives Chromium
# --disable-dev-shm-usage as it does on the device, whatever memory this machine has.
mkdir /r/dev/shm
mount -t tmpfs -o size=1g,mode=1777 tmpfs /r/dev/shm
ln -s /proc/self/fd /r/dev/fd
mount -t tmpfs -o mode=0755 tmpfs /r/run
mount -t tmpfs -o mode=1777 tmpfs /r/tmp

uid=$(awk -F: '$1 == "kiosk" { print $3 }' /r/etc/passwd)
gid=$(awk -F: '$1 == "kiosk" { print $4 }' /r/etc/passwd)
home=$(awk -F: '$1 == "kiosk" { print $6 }' /r/etc/passwd)
[[ -n $uid && -n $gid && $home == /data/* ]] || fail "the image has no kiosk user with a home on /data"
runtime=/run/user/$uid

# /data as tinnox-data-dirs.service leaves it: the kiosk's home, and player.conf with the
# supervisor's address, which is where kiosk/serve.py listens.
mount -t tmpfs -o mode=0755 tmpfs /r/data
mkdir -p "/r$home" /r/data/tinnox
chown "$uid:$gid" "/r$home"
chmod 0700 "/r$home"
echo "TINNOX_PLAYER_URL=$url" > /r/data/tinnox/player.conf

# What systemd gives a unit of the image, read from the image: the Environment= lines of the unit
# and its drop-ins, and the locale of /etc/locale.conf, which the manager hands to every service.
unit_env() { # unit: the NAME=value words of its Environment= lines, in $words
  local file
  words=
  for file in "/r/usr/lib/systemd/system/$1" "/r/usr/lib/systemd/system/$1.d"/*.conf \
    "/r/etc/systemd/system/$1.d"/*.conf; do
    [[ ! -f $file ]] || words+=" $(sed -n 's/^Environment=//p' "$file")"
  done
  [[ $words != *[\"\'\\]* ]] ||
    fail "an Environment= line of $1 has a quote or a backslash, which this test does not read"
}
unit_env tinnox-compositor.service
read -r -d '' -a compositor_env <<< "$words" || true
unit_env tinnox-browser.service
read -r -d '' -a browser_env <<< "$words" || true
mapfile -t locale < <(grep -E '^[A-Z_]+=[A-Za-z0-9_.@-]+$' /r/etc/locale.conf 2> /dev/null || true)
read -r -a compositor < <(sed -n 's/^ExecStart=//p' /r/usr/lib/systemd/system/tinnox-compositor.service)
[[ ${compositor[0]:-} == /usr/bin/labwc ]] ||
  fail "tinnox-compositor.service does not start /usr/bin/labwc (ExecStart=${compositor[*]:-nothing})"
browser=$(sed -n 's/^ExecStart=//p' /r/usr/lib/systemd/system/tinnox-browser.service)
[[ $browser == /usr/libexec/tinnox/kiosk-browser ]] ||
  fail "tinnox-browser.service does not start /usr/libexec/tinnox/kiosk-browser (ExecStart=${browser:-nothing})"

# As the user kiosk in the image's root, with what systemd gives every unit of that user; then
# NAME=value ... and the command.
as_kiosk=(chroot --userspec="$uid:$gid" /r env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin
  USER=kiosk LOGNAME=kiosk HOME="$home" "${locale[@]}")

# Chromium without its sandbox, and its arguments recorded. The image's binary keeps its place
# for the processes it starts from itself (/proc/self/exe): it is bound, not copied, to the name
# beside it, and the wrapper is bound over its own name.
cat > /upper/chromium << 'WRAPPER'
#!/bin/sh
# test-kiosk: the image's Chromium with --no-sandbox, which a container needs.
printf '%s\n' "$@" > /tmp/test-kiosk-argv
exec /usr/lib/chromium/chromium.image --no-sandbox "$@"
WRAPPER
chmod 0755 /upper/chromium
[[ -x /lower/usr/lib/chromium/chromium ]] || fail "the image has no /usr/lib/chromium/chromium"
: > /r/usr/lib/chromium/chromium.image
mount --bind /lower/usr/lib/chromium/chromium /r/usr/lib/chromium/chromium.image
mount --bind /upper/chromium /r/usr/lib/chromium/chromium

# A fault planted by hand, to see the test fail for it (test-kiosk.sh's second argument): a shell
# file, run in the image's root before anything of the image starts.
if [[ -f /fault.sh ]]; then
  echo "note  a fault was planted in the image's root: this run shows what the test catches, not what the image is" | tee -a "$lines"
  (cd /r && bash /fault.sh)
fi

modes=(kiosk)
if grep -q '^web-window-' /r/opt/tinnox/image-features; then
  modes+=(web-window)
  [[ -f /r/usr/libexec/tinnox/web-window ]] ||
    fail "the image's feature list names the web window, and it has no /usr/libexec/tinnox/web-window"
fi

# The arguments of the one `exec /usr/lib/chromium/chromium` of the web-window launcher, as its
# own shell expands them with the three variables the line uses: no scaling, the unit's own file
# system for what Chromium writes, and this test's page for the site's address. The launcher
# itself cannot run here: it refuses an address that is not https, asks the compositor through
# the restricted socket, and requires the unit's memory limit.
web_window_argv() {
  local launcher=/r/usr/libexec/tinnox/web-window block
  [[ $(grep -c '^exec /usr/lib/chromium/chromium \\$' "$launcher") == 1 ]] ||
    fail "web-window does not have one line 'exec /usr/lib/chromium/chromium \\'"
  block=$(awk 'on { print; if ($0 !~ /\\$/) exit } /^exec \/usr\/lib\/chromium\/chromium \\$/ { on = 1 }' "$launcher")
  # shellcheck disable=SC2016 # the launcher's own text, not this script's variable
  [[ $(tail -n 1 <<< "$block") == '  -- "$address"' ]] ||
    fail "web-window's Chromium line does not end with the address after --"
  {
    printf 'home=/var/lib/tinnox-web scale=1 address=%s\n' "$url"
    printf 'set -- \\\n%s\n' "$block"
    printf 'printf "%%s\\n" "$@"\n'
  } > /r/tmp/web-window-argv.sh
  # -u: a variable the line gained since this was written stops the test, with its name.
  chroot --userspec="$uid:$gid" /r /bin/sh -u /tmp/web-window-argv.sh
}

kiosk_pids() { # every process of the user kiosk
  local status
  for status in /proc/[0-9]*/status; do
    if [[ $(awk '$1 == "Uid:" { print $2 }' "$status" 2> /dev/null) == "$uid" ]]; then
      status=${status#/proc/}
      echo "${status%/status}"
    fi
  done
}
runs() { # process id, the end of its program's path
  [[ $(readlink "/proc/$1/exe" 2> /dev/null) == *"$2" ]]
}
stop_mode() {
  local pid
  for _ in 1 2 3 4 5; do
    for pid in $(kiosk_pids); do kill -KILL "$pid" 2> /dev/null || true; done
    sleep 0.5
    [[ -n $(kiosk_pids) ]] || break
  done
  kill "$server" 2> /dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if ! kill -0 "$server" 2> /dev/null && umount "/r$runtime" 2> /dev/null; then break; fi
    sleep 0.5
  done
  ! mountpoint -q "/r$runtime" || fail "could not unmount $runtime after the $mode mode"
  if mountpoint -q /r/var/lib/tinnox-web; then umount /r/var/lib/tinnox-web; fi
}

run_mode() {
  local mode=$1 out=$results/kiosk-$1 page=$work/$1.page.json labwc chromium server waited pid path
  local missing line argv judged

  # The session's runtime directory as logind makes it for the kiosk: a tmpfs of its own, of the
  # size kiosk-browser needs free to keep Chromium's profile in RAM, empty at each start.
  mkdir -p "/r$runtime"
  mount -t tmpfs -o "size=256m,mode=0700,uid=$uid,gid=$gid" tmpfs "/r$runtime"
  rm -f /r/tmp/test-kiosk-argv
  python3 /kiosk/serve.py "$port" /kiosk/index.html "$page" &
  server=$!
  for _ in $(seq 1 50); do
    (exec 3<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null && break
    sleep 0.1
  done

  # labwc as tinnox-compositor.service starts it, on wlroots' headless backend: one output in
  # memory, drawn by the pixman renderer, and no input device.
  "${as_kiosk[@]}" "${compositor_env[@]}" XDG_RUNTIME_DIR="$runtime" WLR_BACKENDS=headless WLR_RENDERER=pixman \
    WLR_HEADLESS_OUTPUTS=1 WLR_LIBINPUT_NO_DEVICES=1 "${compositor[@]}" > "$out.labwc.log" 2>&1 &
  labwc=$!
  for _ in $(seq 1 150); do
    if [[ -S /r$runtime/wayland-0 ]] || ! kill -0 "$labwc" 2> /dev/null; then break; fi
    sleep 0.1
  done
  if [[ ! -S /r$runtime/wayland-0 ]]; then
    tail -n 5 "$out.labwc.log" | sed 's/^/test-kiosk: labwc: /' >&2
    verdict "$mode" FAIL "labwc made no Wayland socket (it has 15 s)"
    stop_mode
    return
  fi

  if [[ $mode == kiosk ]]; then
    "${as_kiosk[@]}" "${browser_env[@]}" "$browser" > "$out.chromium.log" 2>&1 &
  else
    # What the launcher gives Chromium beside its arguments: a home, settings, a cache and a
    # runtime directory on the unit's own file system in RAM, and no Google keys. The compositor's
    # socket by its full path, as the unit names the restricted one.
    mkdir -p /r/var/lib/tinnox-web
    mount -t tmpfs -o "size=256m,mode=0700,uid=$uid,gid=$gid" tmpfs /r/var/lib/tinnox-web
    web_window_argv > "$work/web-window.argv" ||
      fail "the image's shell could not expand web-window's Chromium line (its message is above)"
    mapfile -t argv < "$work/web-window.argv"
    install -d -m 0700 -o "$uid" -g "$gid" /r/var/lib/tinnox-web/{config,cache,run}
    "${as_kiosk[@]}" HOME=/var/lib/tinnox-web XDG_CONFIG_HOME=/var/lib/tinnox-web/config \
      XDG_CACHE_HOME=/var/lib/tinnox-web/cache XDG_RUNTIME_DIR=/var/lib/tinnox-web/run \
      WAYLAND_DISPLAY="$runtime/wayland-0" GOOGLE_API_KEY=no GOOGLE_DEFAULT_CLIENT_ID=no \
      GOOGLE_DEFAULT_CLIENT_SECRET=no /usr/lib/chromium/chromium "${argv[@]}" > "$out.chromium.log" 2>&1 &
  fi
  chromium=$!
  # Out of the shell's job table, so that it does not report each job stop_mode kills.
  disown -a

  waited=0
  until [[ -f $page ]] || ((waited >= report_wait)) || ! kill -0 "$chromium" 2> /dev/null; do
    sleep 1
    waited=$((waited + 1))
  done
  # The clip's last frame and the panel are on the screen a moment after the report is sent.
  sleep 2
  cp /r/tmp/test-kiosk-argv "$out.argv.txt" 2> /dev/null || true

  if runs "$labwc" /usr/bin/labwc && runs "$chromium" /usr/lib/chromium/chromium.image; then
    verdict "$mode" ok "labwc and Chromium are running after the page's report"
  else
    grep -v 'dbus' "$out.chromium.log" | tail -n 8 | sed 's/^/test-kiosk: chromium: /' >&2 || true
    tail -n 5 "$out.labwc.log" | sed 's/^/test-kiosk: labwc: /' >&2
    verdict "$mode" FAIL "labwc or Chromium is not running after the page's report"
  fi
  if [[ -f $page ]]; then
    verdict "$mode" ok "the page reported"
  else
    grep -v 'dbus' "$out.chromium.log" | tail -n 8 | sed 's/^/test-kiosk: chromium: /' >&2 || true
    verdict "$mode" FAIL "the page sent no report (it has $report_wait s, and Chromium must still run)"
  fi

  # The screen, as the compositor holds it.
  XDG_RUNTIME_DIR=/r$runtime WAYLAND_DISPLAY=wayland-0 timeout 30 grim -t ppm "$work/$mode.ppm" 2> "$work/grim.log" ||
    sed 's/^/test-kiosk: grim: /' "$work/grim.log" >&2

  # Every file the kiosk's processes have mapped, by the name it has in the image's root. What
  # is on the file systems made above for the run (the profile, shared memory) is not the image's.
  # When no process of the kiosk is left (labwc ended and Chromium with it), grep has nothing to
  # pass on and says so with status 1: the list is then empty, which fails below, and the mode is
  # judged to its end. Any other status of grep stops the test.
  for pid in $(kiosk_pids); do
    sed -n 's|^[^ ]* [^ ]* [^ ]* [^ ]* [^ ]* *\(/.*\)$|\1|p' "/proc/$pid/maps" 2> /dev/null || true
  done | sed -n 's|^/r/|/|p' |
    { grep -Ev '^/(run|tmp|data|dev|proc|sys|var/lib/tinnox-web)/' || [[ $? == 1 ]]; } |
    sort -u > "$out.maps.txt"
  missing=0
  while IFS= read -r path; do
    if [[ ! -e /r$path ]]; then
      missing=$((missing + 1))
      echo "test-kiosk: mapped and not there: $path" >&2
    fi
  done < "$out.maps.txt"
  if [[ ! -s $out.maps.txt ]]; then
    verdict "$mode" FAIL "no process of the kiosk is left with a file of the image mapped"
  elif ((missing == 0)); then
    verdict "$mode" ok "every file of the image that a process of the kiosk has mapped exists"
  else
    verdict "$mode" FAIL "$missing of the $(wc -l < "$out.maps.txt") files of the image that a process of the kiosk has mapped do not exist"
  fi
  echo "test-kiosk: $mode mode: $(wc -l < "$out.maps.txt") mapped files of the image, listed in kiosk-$mode.maps.txt"

  # The report, key by key. A judge that stops before it has judged is a failure of its own.
  judged=0
  python3 /kiosk/judge.py "$mode" /kiosk/expected.json "$page" "$out.maps.txt" "$work/$mode.ppm" \
    "$out.report.json" "$out.png" > "$work/$mode.judged" 2> "$work/judge.log" || judged=$?
  while IFS= read -r line; do
    verdict "$mode" "${line%% *}" "report: ${line#* }"
  done < "$work/$mode.judged"
  if [[ ! -s $work/$mode.judged ]] || { ((judged != 0)) && ! grep -q '^FAIL ' "$work/$mode.judged"; }; then
    sed 's/^/test-kiosk: judge.py: /' "$work/judge.log" >&2
    verdict "$mode" FAIL "kiosk/judge.py did not judge the report (exit status $judged)"
  fi

  stop_mode
}

for mode in "${modes[@]}"; do
  run_mode "$mode"
done
if ((${#modes[@]} == 1)); then
  echo "note  web-window mode: not run, the image's feature list names no web window" | tee -a "$lines"
fi

if ((failures > 0)); then
  fail "$name: $failures of $(grep -c '^\(ok  \|FAIL\)  ' "$lines") assertions FAILED (the reports, screenshots, logs and map lists are in out/tests/$name/)"
fi
echo "test-kiosk: $name: passed, $(grep -c '^ok    ' "$lines") assertions in ${#modes[@]} mode(s): ${modes[*]}"
