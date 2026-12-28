#!/usr/bin/env bash
# Starts the web window's units under a real systemd (CMS-18; README.md section 20.14), which the
# build guard and the inspection never do: they read the units as text. Two faults reached the
# bench Pi that way on 14 December 2026: a directory a unit's sandbox needed before the command
# that made it, and root's helpers writing where their own unit's file system was read-only.
#
#   infra/player-image/test-web-units.sh
#
# A debian:trixie container (the image's release, so its systemd 257) boots systemd as process 1
# with, from this checkout and unchanged: every tinnox-web* unit, the two drop-ins, the tmpfiles
# file, root's helper web-root, the unit's memory check web-memory and `web-display serve`.
# Stand-ins, because the container has no compositor, no Chromium and no network: the compositor
# (its unit is "Started" at once and it listens 3 s later, as labwc on the Pi; it answers only
# what `serve` asks), the supervisor (a sleep, as its user with the real drop-in), `web-display
# show` and `player` (they do nothing) and web-window (check wants root's copy readable and the
# socket there, and fails for the address https://fails.example.org/; run says to the journal
# whether it could write either of root's directories, then sleeps, or, for two addresses, takes
# memory until the kernel kills it). The test then plays the supervisor, as its user, through the
# files of apps/player-supervisor/src/web/root-files.ts.
#
# It proves: both directories exist with their owners and modes before any unit needs them; the
# restricted socket's unit starts with the compositor, waits for its socket without failing, and
# comes back with the compositor; a prepare reaches `ready`, a show `showing`, a stop `none` with
# the unit `inactive`, not `failed`; a failed check, a browser killed or crashed, a page over the
# memory limit (the unit `failed` with the result `oom-kill`), a lapsed lease and a compositor
# that went each leave `failed`; a newer prepare replaces a window; the web user finds
# root's directories read-only and its copy of the request readable; a helper that fails says so
# in the journal at the units' LogLevelMax (web-root, and `web-display serve` when no compositor
# comes); a browser that died while wanted is in web-root's lines; and no unit ever failed to set
# up its sandbox. And the
# memory limit (README.md 20.2): web-memory, as uid 944 under the unit's sandbox, finds the
# unit's limit in the kernel's own file and lets the window start; with the limit lifted by a
# drop-in, and with the memory controller kept from the unit's control group (what the bench Pi
# had on 15 December 2026, there for want of cgroup_enable=memory), no window starts, the state
# is `failed` and the journal says why in one line. And the bind filter (README.md 20.2,
# SocketBindDeny=any): a process placed in the window's control group, as uid 944, is refused
# every bind, where the same process outside the group binds. systemd attaches that filter only
# with libbpf.so.1, and starts the unit without it and without a word otherwise, so the container
# has libbpf1, as the image has.
#
# Not covered: the real compositor (labwc's protocol beyond the registry and sync), Chromium, the
# launcher's own checks, the firewall, the cgroup packet filters' effect (IPAddressDeny=), the
# Pi's kernel: whether cgroup_enable=memory turns its memory controller on, and web-memory's
# words for a kernel without one (this container's kernel has it, and the test fails without it).
# Those are the bench's (README.md 20.11). Nor, and no bench check asks for them: this unit's bind
# filter on the Pi's kernel, and the bind filters of the socket's, show's and player's units,
# which hold no page and which RestrictAddressFamilies=AF_UNIX keeps from any IP socket.
# ci.sh check runs it. Needs Docker, and a daemon that lets a privileged container run systemd.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
layer=$here/recipe/layer/tinnox-supervisor.d
# debian:trixie, as the Dockerfile pins it.
base=debian:trixie@sha256:3cda3ca472ce45507a5109c6a3907093e24d9ae67d55954c9a07a45665dafba2
image=tinnox-web-units-test:local

work=$(mktemp -d)
container=
cleanup() {
  # TINNOX_KEEP_CONTAINER=1 leaves the container for a look inside (docker exec, then docker rm -f).
  if [ -n "$container" ] && [ -n "${TINNOX_KEEP_CONTAINER:-}" ]; then
    echo "test-web-units: container $container kept" >&2
  elif [ -n "$container" ]; then
    docker rm -f "$container" > /dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

# The id that `docker build` prints is run, not the name, which another checkout can give to its
# own container at any moment (build.sh says more).
# libbpf1, as on the image (recipe/policy/packages.rules): systemd opens libbpf.so.1 to attach a
# unit's SocketBindDeny=, and without it starts the unit with no bind filter and no failure.
image=$(
  BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker build -q -t "$image" - << EOF
FROM $base
RUN apt-get update && apt-get install -y --no-install-recommends systemd python3 libbpf1 && rm -rf /var/lib/apt/lists/*
EOF
)

# What runs before systemd: the image's users and directories, the units under test, the stand-ins.
cat > "$work/prepare.sh" << 'PREPARE'
#!/bin/bash
set -euo pipefail
overlay=/src/customize.overlay
units=/usr/lib/systemd/system

groupadd -g 989 kiosk && useradd -u 989 -g 989 -M -d /nonexistent -s /usr/sbin/nologin kiosk
groupadd -g 942 tinnox-supervisor && useradd -u 942 -g 942 -M -d /nonexistent -s /usr/sbin/nologin tinnox-supervisor
groupadd -g 944 tinnox-web && useradd -u 944 -g 944 -M -d /nonexistent -s /usr/sbin/nologin tinnox-web
mkdir -p /data /var/lib/tinnox-web /usr/share/tinnox/web/policy /etc/chromium/policies/managed /usr/libexec/tinnox

# From the checkout, unchanged.
cp "$overlay$units"/tinnox-web* "$units/"
mkdir -p "$units/tinnox-supervisor.service.d" "$units/tinnox-compositor.service.d"
sed 's/@TINNOX_OWN_DOMAIN@/tinnox.invalid/' "$overlay$units/tinnox-supervisor.service.d/50-tinnox-web.conf" \
  > "$units/tinnox-supervisor.service.d/50-tinnox-web.conf"
cp "$overlay$units/tinnox-compositor.service.d/50-tinnox-web.conf" "$units/tinnox-compositor.service.d/"
if [ -d "$overlay/usr/lib/tmpfiles.d" ]; then cp "$overlay"/usr/lib/tmpfiles.d/* /usr/lib/tmpfiles.d/; fi
install -m 0755 "$overlay/usr/libexec/tinnox/web-root" /usr/libexec/tinnox/web-root
install -m 0755 "$overlay/usr/libexec/tinnox/web-memory" /usr/libexec/tinnox/web-memory
mkdir -p /etc/systemd/system/paths.target.wants /etc/systemd/system/multi-user.target.wants
ln -s "$units/tinnox-web-request.path" /etc/systemd/system/paths.target.wants/

# Stand-ins.
# The compositor: Type=simple as the kiosk's unit is, so systemd says "Started" at once, and its
# socket comes 3 s later, as labwc's does on the Pi (15 December 2026: web-display failed 0.2 s
# after the compositor's "Started"). It answers what web-display serve asks: the registry with the
# security-context manager, and every wl_display.sync. logind's runtime directory of the kiosk's
# session is the unit's own here.
cat > "$units/tinnox-compositor.service" << 'EOF'
[Unit]
Description=Stand-in for the compositor
[Service]
User=kiosk
RuntimeDirectory=user/989
RuntimeDirectoryMode=0700
ExecStart=/usr/local/bin/compositor
EOF
cat > /usr/local/bin/compositor << 'EOF'
#!/usr/bin/python3 -I
import os, select, socket, struct, time
time.sleep(3)
path = "/run/user/%d/wayland-0" % os.getuid()
listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
listener.bind(path)
listener.listen(8)
def text(value):
    data = value.encode() + b"\0"
    return struct.pack("<I", len(data)) + data + b"\0" * (-len(data) % 4)
def event(obj, opcode, args):
    return struct.pack("<II", obj, ((8 + len(args)) << 16) | opcode) + args
clients, kept = {}, []
while True:
    ready, _, _ = select.select([listener, *clients], [], [])
    for sock in ready:
        if sock is listener:
            clients[listener.accept()[0]] = b""
            continue
        try:
            data, fds, _, _ = socket.recv_fds(sock, 65536, 8)
        except OSError:
            data, fds = b"", []
        kept += fds  # the restricted socket's listener and pipe, held as labwc holds them
        if not data:
            sock.close()
            del clients[sock]
            continue
        buffer = clients[sock] + data
        while len(buffer) >= 8:
            obj, word = struct.unpack_from("<II", buffer)
            size, opcode = word >> 16, word & 0xFFFF
            if len(buffer) < size:
                break
            args, buffer = buffer[8:size], buffer[size:]
            if (obj, opcode) == (1, 1):  # wl_display.get_registry
                registry = struct.unpack_from("<I", args)[0]
                sock.sendall(event(registry, 0, struct.pack("<I", 1) + text("wp_security_context_manager_v1") + struct.pack("<I", 1)))
            elif (obj, opcode) == (1, 0):  # wl_display.sync
                sock.sendall(event(struct.unpack_from("<I", args)[0], 0, struct.pack("<I", 0)))
        clients[sock] = buffer
EOF
chmod 0755 /usr/local/bin/compositor
cat > "$units/tinnox-supervisor.service" << 'EOF'
[Unit]
Description=Stand-in for the supervisor
[Service]
User=tinnox-supervisor
ExecStart=/usr/bin/sleep infinity
EOF
ln -s "$units/tinnox-compositor.service" "$units/tinnox-supervisor.service" /etc/systemd/system/multi-user.target.wants/

# web-display: `serve` is the checkout's own, against the stand-in compositor; `show` and
# `player` need windows, which nothing here has, and do nothing.
install -m 0755 "$overlay/usr/libexec/tinnox/web-display" /usr/libexec/tinnox/web-display.checkout
cat > /usr/libexec/tinnox/web-display << 'EOF'
#!/bin/sh
if [ "$1" = serve ]; then exec /usr/libexec/tinnox/web-display.checkout serve; fi
exit 0
EOF
cat > /usr/libexec/tinnox/web-window << 'EOF'
#!/bin/sh
say() { printf '<%s>web-window stand-in: %s\n' "$1" "$2" >&2; }
request=/run/tinnox-web/request
[ -r "$request" ] || { say 3 "root's copy of the request is not readable"; exit 64; }
if [ "$1" = check ]; then
  tries=0
  until [ -S "${WAYLAND_DISPLAY:-}" ]; do
    tries=$((tries + 1))
    [ "$tries" -le 50 ] || { say 3 "no restricted socket"; exit 69; }
    sleep 0.1
  done
  if grep -qx 'url https://fails.example.org/' "$request"; then say 3 "the page does not answer"; exit 75; fi
  exit 0
fi
for dir in /run/tinnox-web /run/tinnox-web-display; do
  if touch "$dir/probe" 2> /dev/null; then say 3 "WRITABLE $dir"; else say 5 "read-only $dir"; fi
done
# Everything in its /run, two levels down, but the contents of the two directories.
say 5 "sees in /run: $(find /run -mindepth 1 -maxdepth 2 ! -path '/run/tinnox-web/*' ! -path '/run/tinnox-web-display/*' | sort | tr '\n' ' ')"
# A page that takes more memory than the unit's MemoryMax: in the browser's own process, or in a
# process of its (a renderer, as Chromium's would be).
grow='b = []
while True:
    b.append(bytearray(64 << 20))'
if grep -qx 'url https://heavy.example.org/' "$request"; then exec /usr/bin/python3 -I -c "$grow"; fi
if grep -qx 'url https://heavy-renderer.example.org/' "$request"; then /usr/bin/python3 -I -c "$grow" & fi
# For as long as it lives it reads root's copy, as a page that took the browser over could: it
# must never find another preparation's request there. Every 2 ms: root's copy of the next
# request is its alone until this window is gone, and a slower reader would miss a copy that was
# opened a few milliseconds too early.
exec /usr/bin/python3 -I -c '
import re, sys, time
def ticket():
    try:
        with open("/run/tinnox-web/request", "rb") as copy:
            found = re.search(rb"^ticket (\d+)$", copy.read(), re.M)
            return found.group(1) if found else None
    except OSError:
        return None
mine = ticket()
while True:
    now = ticket()
    if now is not None and now != mine:
        print("<3>web-window stand-in: READ ANOTHER REQUEST", file=sys.stderr, flush=True)
        mine = now
    time.sleep(0.002)
'
EOF
chmod 0755 /usr/libexec/tinnox/web-display /usr/libexec/tinnox/web-window

# The supervisor's writes, as root-files.ts makes them: a temporary file, then a rename.
cat > /usr/local/bin/sup << 'EOF'
#!/bin/bash
set -euo pipefail
dir=/run/tinnox-web-request
put() { printf '%s' "$2" > "$dir/$1.tmp" && mv "$dir/$1.tmp" "$dir/$1"; }
case $1 in
  request) put request "$(printf 'tinnox-web-request 1\nseq %s\naction %s\nticket %s\nwidth %s\nurl %s\n.' "$2" "$3" "$4" "$5" "$6")"
           # $(...) strips trailing newlines: the dot kept them, and goes here
           truncate -s -1 "$dir/request"; /usr/bin/touch "$dir/trigger" ;;
  lease) put lease "$(printf 'tinnox-web-lease 1\nticket %s\nphase %s\nbeat %s\n.' "$2" "$3" "$4")"; truncate -s -1 "$dir/lease" ;;
  beat) # ticket: beats once a second, in the phase /tmp/phase names, until /tmp/beating is gone
        beat=1
        while [ -e /tmp/beating ]; do
          "$0" lease "$2" "$(cat /tmp/phase)" "$beat"; beat=$((beat + 1)); sleep 1
        done ;;
esac
EOF
chmod 0755 /usr/local/bin/sup
exec /lib/systemd/systemd
PREPARE

# The test itself, inside the container once systemd is up.
cat > "$work/drive.sh" << 'DRIVE'
#!/bin/bash
set -uo pipefail
failures=0
ok() { echo "ok    $1"; }
bad() { echo "FAIL  $1"; failures=$((failures + 1)); }
check() { # name, command...
  local name=$1; shift
  if "$@" > /dev/null 2>&1; then ok "$name"; else bad "$name"; fi
}
as_sup() { setpriv --reuid 942 --regid 942 --clear-groups "$@"; }
state() { cat /run/tinnox-web/state 2> /dev/null || echo absent; }
wait_for() { # seconds, command...
  local left=$(($1 * 5)); shift
  until "$@" > /dev/null 2>&1; do
    left=$((left - 1)); [ "$left" -gt 0 ] || return 1; sleep 0.2
  done
}
state_is() { [ "$(state)" = "$1" ]; }
expect_state() { # state, seconds, name
  if wait_for "$2" state_is "$1"; then ok "$3: state $1"; else bad "$3: state is '$(state)', expected '$1'"; fi
}
seq=0
request() { seq=$((seq + 1)); as_sup sup request "$seq" "$@"; }
prepare() { # ticket, address: a lease that beats, then the request
  echo prepared > /tmp/phase; chmod 644 /tmp/phase; touch /tmp/beating
  as_sup sup lease "$1" prepared 1
  as_sup sup beat "$1" & beater=$!
  request prepare "$1" 1920 "${2:-https://page.example.org/}"
}
show() { # ticket: the lease says shown first, as the supervisor writes it, then the request
  echo shown > /tmp/phase
  wait_for 5 grep -qx 'phase shown' /run/tinnox-web-request/lease
  request show "$1" 0 -
}
stop_beating() { rm -f /tmp/beating; wait "$beater" 2> /dev/null; }
stop() { request stop 0 0 -; stop_beating; }
journal() { journalctl -b --no-pager -o cat "$@"; }

wait_for 60 systemctl is-active --quiet multi-user.target || bad "systemd did not reach multi-user.target"
version=$(systemctl --version | sed -n '1s/^systemd \([0-9]*\).*/\1/p')
echo "      $(systemctl --version | head -n 1)"
[ "$version" = 257 ] && ok "systemd 257" || bad "systemd is $version, not the image's 257"

# 1. The directories and the restricted socket's unit.
check "the socket's directory is 2750 kiosk:tinnox-web" test "$(stat -c '%a %U %G' /run/tinnox-web-display)" = "2750 kiosk tinnox-web"
check "root's directory is 755 root:root" test "$(stat -c '%a %U %G' /run/tinnox-web)" = "755 root root"
wait_for 15 systemctl is-active --quiet tinnox-web-display.service
check "tinnox-web-display.service is running" systemctl is-active --quiet tinnox-web-display.service
# It started with the compositor, 3 s before the compositor's socket was there, and waited for it.
check "the socket's helper waited for the compositor: no restart" test "$(systemctl show -p NRestarts --value tinnox-web-display.service)" = 0
check "the socket's helper waited for the compositor: no failure" sh -c "! journalctl -b -o cat -u tinnox-web-display.service | grep -E 'status=|Failed with result'"
wait_for 5 test -S /run/tinnox-web-display/wayland
check "the restricted socket is there, group tinnox-web" test "$(stat -c '%G' /run/tinnox-web-display/wayland)" = tinnox-web
check "the supervisor's directory is 700 tinnox-supervisor" test "$(stat -c '%a %U' /run/tinnox-web-request)" = "700 tinnox-supervisor"
# A failure of `serve`, at the units' LogLevelMax: as a user with no compositor it waits its 15 s
# and fails. Looked at in section 9, so the wait costs nothing.
systemd-run --quiet --unit=web-display-fails -p User=tinnox-supervisor -p LogLevelMax=notice \
  /usr/libexec/tinnox/web-display.checkout serve

# 2. A window: prepare, ready, show, stop. The memory check let it start, as uid 944 under the
# unit's sandbox, because the kernel holds the unit's limit.
check "this container's kernel has the memory controller (the rest needs it)" grep -qw memory /sys/fs/cgroup/cgroup.controllers
prepare 1
expect_state "ready 1" 20 "a prepare"
check "the window's memory limit is in force: memory.max is 1610612736" test "$(cat /sys/fs/cgroup/system.slice/tinnox-web.service/memory.max)" = 1610612736
check "the unit ran the memory check first" test "$(systemctl show -p ExecStartPre tinnox-web.service | grep -o 'path=[^ ]*' | head -n 1)" = "path=/usr/libexec/tinnox/web-memory"
check "tinnox-web.service is running as tinnox-web" test "$(stat -c %U "/proc/$(systemctl show -p MainPID --value tinnox-web.service)")" = tinnox-web
check "root's copy is 640 root:tinnox-web" test "$(stat -c '%a %U %G' /run/tinnox-web/request)" = "640 root tinnox-web"
wait_for 5 sh -c "journalctl -b -o cat -u tinnox-web.service | grep -q 'sees in /run'"
check "the web user cannot write root's directory" sh -c "journalctl -b -o cat -u tinnox-web.service | grep -q 'read-only /run/tinnox-web$'"
check "the web user cannot write the socket's directory" sh -c "journalctl -b -o cat -u tinnox-web.service | grep -q 'read-only /run/tinnox-web-display$'"
check "nothing of root's is writable to the web user" sh -c "! journalctl -b -o cat -u tinnox-web.service | grep -q WRITABLE"
# And systemd's own empty directory for mounts made later, which it puts in every such /run.
check "the web user's /run holds the two directories only" sh -c "journalctl -b -o cat -u tinnox-web.service | grep -q 'sees in /run: /run/systemd /run/systemd/incoming /run/tinnox-web /run/tinnox-web-display *$'"
# The unit's bind filter (SocketBindDeny=any) is in force. Asked the way check 7 of README.md
# 20.11 asks for the packet filter: by a process placed in the unit's control group, as uid 944,
# with the same process outside the group as the control. It is not under the unit's sandbox, so what
# refuses it is the control group's filter and nothing else. The supervisor's port, which nothing
# holds here, on IPv4 and IPv6, TCP and UDP.
binds() { # a control group's directory, or nothing: where this script runs
  python3 -I -c 'import errno, os, socket, sys
if sys.argv[1]:
    with open(sys.argv[1] + "/cgroup.procs", "w") as procs:
        procs.write(str(os.getpid()))
os.setgroups([])
os.setgid(944)
os.setuid(944)
said = []
for name, family, kind, address in (
    ("tcp4", socket.AF_INET, socket.SOCK_STREAM, "127.0.0.1"),
    ("udp4", socket.AF_INET, socket.SOCK_DGRAM, "127.0.0.1"),
    ("tcp6", socket.AF_INET6, socket.SOCK_STREAM, "::"),
    ("udp6", socket.AF_INET6, socket.SOCK_DGRAM, "::"),
):
    try:
        with socket.socket(family, kind) as bound:
            bound.bind((address, 7421))
        said.append(name + " bound")
    except OSError as error:
        said.append(name + " " + errno.errorcode.get(error.errno, str(error.errno)))
print(", ".join(said))' "$1" 2>&1 | tail -n 1
}
outside=$(binds "")
inside=$(binds /sys/fs/cgroup/system.slice/tinnox-web.service)
if [ "$outside" = "tcp4 bound, udp4 bound, tcp6 bound, udp6 bound" ]; then
  ok "the control: uid 944 outside the window's control group binds port 7421"
else
  bad "the control: uid 944 outside the window's control group binding port 7421: '$outside', not bound four times"
fi
if [ "$inside" = "tcp4 EPERM, udp4 EPERM, tcp6 EPERM, udp6 EPERM" ]; then
  ok "the window's bind filter is in force: uid 944 in its control group binds no port"
else
  bad "the window's bind filter does not refuse every bind (it is in force only with libbpf.so.1 and a kernel that takes systemd's program): uid 944 in its control group binding port 7421: '$inside', not EPERM four times"
fi
show 1
expect_state "showing 1" 10 "a show"
stop
expect_state "none 0" 10 "a stop"
wait_for 5 sh -c '! systemctl is-active --quiet tinnox-web.service'
check "the window's unit is gone after a stop" sh -c '! systemctl is-active --quiet tinnox-web.service'
wait_for 5 sh -c '! systemctl is-active --quiet tinnox-web-lease.service'
check "root's lease is gone after a stop" sh -c '! systemctl is-active --quiet tinnox-web-lease.service'
check "root's copy is gone after a stop" test ! -e /run/tinnox-web/request
# A stop is the unit's own KillSignal=SIGKILL, which SuccessExitStatus= counts as a clean end.
unit_end() { echo "$(systemctl show -p ActiveState --value tinnox-web.service) $(systemctl show -p Result --value tinnox-web.service)"; }
check "a stop ends the window's unit inactive, not failed" test "$(unit_end)" = "inactive success"
check "a stop leaves nothing in systemctl --failed" sh -c '! systemctl --failed --no-legend | grep -q tinnox-web'
# And says nothing at the unit's LogLevelMax: systemd logs a clean end below notice.
check "a stop writes no line of systemd's about the kill" sh -c "! journalctl -b -o cat -u tinnox-web.service | grep -E 'status=9/KILL|Failed with result'"

# 3. A page that does not answer.
prepare 2 https://fails.example.org/
expect_state "failed 2" 20 "a failed check"
check "root's copy is gone after a failure" test ! -e /run/tinnox-web/request
stop_beating

# 3b. No memory limit in force, no window (README.md 20.2). First the limit lifted by a drop-in:
# the kernel's file says max. Then the memory controller kept from the unit's control group: no
# memory.max there at all, which is what a kernel without the controller leaves too.
memory_said() { journalctl -b -o cat -p err -u tinnox-web.service | grep -qxF -- "$1"; }
no_window_without_limit() { # ticket, name, the journal's line
  local before
  before=$(journalctl -b -o cat -p err -u tinnox-web.service | grep -c 'web-memory: ')
  prepare "$1"
  expect_state "failed $1" 20 "$2"
  stop_beating
  check "$2: no window" sh -c '! systemctl is-active --quiet tinnox-web.service'
  check "$2: root's copy is gone" test ! -e /run/tinnox-web/request
  check "$2: the journal says why" memory_said "web-memory: $3; no web window"
  check "$2: in one line" test "$(journalctl -b -o cat -p err -u tinnox-web.service | grep -c 'web-memory: ')" = "$((before + 1))"
  check "$2: the launcher never ran" sh -c "! journalctl -b -o cat _SYSTEMD_INVOCATION_ID=\$(systemctl show -p InvocationID --value tinnox-web.service) | grep -q 'web-window stand-in'"
}
mkdir -p /run/systemd/system/tinnox-web.service.d
printf '[Service]\nMemoryMax=infinity\n' > /run/systemd/system/tinnox-web.service.d/zz-test.conf
systemctl daemon-reload
no_window_without_limit 20 "a unit with its memory limit lifted" "the unit's memory limit in force is not its MemoryMax (memory.max does not hold 1610612736)"
rm -r /run/systemd/system/tinnox-web.service.d
mkdir -p /run/systemd/system/system.slice.d
printf '[Slice]\nDisableControllers=memory\n' > /run/systemd/system/system.slice.d/zz-test.conf
systemctl daemon-reload
no_window_without_limit 21 "a unit without the memory controller" "the memory controller is not on for the unit's control group, so its memory limit is not in force"
check "it had no memory.max, as on the bench Pi" test ! -e /sys/fs/cgroup/system.slice/tinnox-web.service/memory.max
rm -r /run/systemd/system/system.slice.d
systemctl daemon-reload

# 4. A browser that dies. Root's state is `failed` whatever systemd makes of the end: it is
# decided by whether the window was still wanted (web-root ended), not by the unit's result.
# SIGTERM to the main process is a clean end to systemd, before SuccessExitStatus=SIGKILL too;
# SIGKILL is one now; a crash by another signal is not.
# And web-root says so in the journal, whatever the unit's result: after a SIGKILL its own line
# is all there is, since systemd logs a clean end below the unit's LogLevelMax.
root_warnings() { journalctl -b -o cat -p warning -u tinnox-web-lease.service | grep -c '^web-root: '; }
root_warnings_above() { [ "$(root_warnings)" -gt "$1" ]; }
browser_dies() { # ticket, signal, systemd's word for the end, name
  local before
  prepare "$1"
  expect_state "ready $1" 20 "a prepare"
  before=$(root_warnings)
  systemctl kill --signal="$2" tinnox-web.service
  expect_state "failed $1" 10 "$4"
  check "$4: the unit is $3" test "$(unit_end)" = "$3"
  wait_for 5 root_warnings_above "$before"
  check "$4: web-root says the window ended, at notice or above" root_warnings_above "$before"
  stop_beating
}
browser_dies 3 SIGTERM "inactive success" "a browser killed by SIGTERM"
browser_dies 10 SIGKILL "inactive success" "a browser killed by SIGKILL, not by the OOM killer"
browser_dies 13 SIGUSR1 "failed signal" "a browser that crashed on a signal"

# 4b. A page over the memory limit: the kernel's OOM killer sends SIGKILL, and systemd still says
# so (OOMPolicy=stop: the whole unit ends, its result oom-kill), whichever process it killed.
heavy() { # ticket, address, name
  prepare "$1" "$2"
  expect_state "failed $1" 30 "$3"
  stop_beating
  check "$3: the unit is failed (oom-kill)" test "$(unit_end)" = "failed oom-kill"
  check "$3: systemctl --failed lists it" sh -c 'systemctl --failed --no-legend | grep -q tinnox-web.service'
  check "$3: no process of the window is left" sh -c '[ -z "$(find /proc -mindepth 1 -maxdepth 1 -user 944 -name "[0-9]*")" ]'
}
heavy 11 https://heavy.example.org/ "the browser over the memory limit"
heavy 12 https://heavy-renderer.example.org/ "a renderer over the memory limit"
check "the journal says the OOM killer ended it, at the unit's LogLevelMax" sh -c "journalctl -b -o cat -u tinnox-web.service | grep -c 'killed by the OOM killer' | grep -qx 2"

# 5. A lease that lapses while shown (5 s).
prepare 4
expect_state "ready 4" 20 "a third prepare"
show 4
expect_state "showing 4" 10 "its show"
stop_beating
expect_state "failed 4" 15 "a lapsed lease"
check "the lease's end is in the journal" sh -c "journalctl -b -o cat -u tinnox-web-lease.service | grep -q 'the lease ended'"

# 6. A newer prepare replaces a window.
prepare 5
expect_state "ready 5" 20 "a fourth prepare"
stop_beating
prepare 6
expect_state "ready 6" 20 "a prepare over a window"
check "the window is the newer one" grep -qx 'ticket 6' /run/tinnox-web/request
check "the window before it never read the newer request" sh -c "! journalctl -b -o cat -u tinnox-web.service | grep -q 'READ ANOTHER REQUEST'"

# 7. The compositor goes: the window with it, and the socket comes back.
systemctl restart tinnox-compositor.service
expect_state "failed 6" 10 "the compositor restarted"
# systemd starts the window's unit again by itself then, with the same request: it must not stay.
sleep 3
check "no window comes back by itself after the compositor restarted" sh -c '! systemctl is-active --quiet tinnox-web.service'
check "the state is still failed" state_is "failed 6"
stop_beating
wait_for 15 test -S /run/tinnox-web-display/wayland
check "the restricted socket is back after the compositor restarted" systemctl is-active --quiet tinnox-web-display.service
prepare 7
expect_state "ready 7" 20 "a prepare after the compositor restarted"
stop
expect_state "none 0" 10 "its stop"

# 7b. The same preparation asked again: a new window of the same ticket, not a failure.
prepare 7
expect_state "ready 7" 20 "a prepare"
first=$(systemctl show -p InvocationID --value tinnox-web.service)
stop_beating
prepare 7
wait_for 10 sh -c '[ "$(systemctl show -p InvocationID --value tinnox-web.service)" != "'"$first"'" ] && systemctl is-active --quiet tinnox-web.service'
expect_state "ready 7" 20 "the same prepare again"
check "it is a new start of the unit" test "$(systemctl show -p InvocationID --value tinnox-web.service)" != "$first"
stop
expect_state "none 0" 10 "its stop"

# 8. A helper that fails says so, at the units' LogLevelMax. The state file is made a directory,
# which no write can replace.
rm -f /run/tinnox-web/state && mkdir /run/tinnox-web/state
prepare 8
wait_for 10 sh -c "journalctl -b -o cat -p err -u tinnox-web-request.service | grep -q 'web-root: request failed'"
check "a failing helper's error reaches the journal" sh -c "journalctl -b -o cat -p err -u tinnox-web-request.service | grep -q 'web-root: request failed'"
stop_beating
wait_for 5 sh -c '! systemctl is-active --quiet tinnox-web.service'
check "no window is left by a helper that failed" sh -c '! systemctl is-active --quiet tinnox-web.service'
check "a write that failed left no temporary file" sh -c '! ls /run/tinnox-web | grep -q tmp'
rmdir /run/tinnox-web/state
prepare 9
expect_state "ready 9" 20 "a prepare after the fault is gone"
stop
expect_state "none 0" 10 "its stop"

# 9. The failure of `serve` started in section 1 is in the journal as an error.
fails_said() { journalctl -b -o cat -p err -u web-display-fails.service | grep -qxF 'web-display: no compositor at /run/user/942/wayland-0: No such file or directory'; }
wait_for 20 fails_said
check "a failure of web-display serve reaches the journal as an error, at the units' LogLevelMax" fails_said

# 10. Nothing failed to set up its sandbox, and no line holds an address.
check "no unit failed at its sandbox (226/NAMESPACE)" sh -c "! journalctl -b -o cat | grep -E 'status=226|NAMESPACE|Failed to set up mount namespacing'"
check "no journal line holds an address" sh -c "! journalctl -b -o cat | grep -F 'example.org'"

if [ "$failures" -gt 0 ]; then
  echo "--- the journal of the web window's units"
  journalctl -b --no-pager -u 'tinnox-web*' | tail -n 200
  systemctl status --no-pager 'tinnox-web*' | head -n 80
  echo "test-web-units: $failures check(s) failed"
  exit 1
fi
echo "test-web-units: every check passed"
DRIVE
chmod 0755 "$work/prepare.sh" "$work/drive.sh"

container=$(docker run -d --privileged --network none --cgroupns private \
  --tmpfs /run --tmpfs /run/lock --tmpfs /tmp \
  -v "$layer:/src:ro" -v "$work:/t:ro" -e container=docker \
  --stop-signal SIGRTMIN+3 "$image" /t/prepare.sh)

tries=0
# Any answer: `starting` too, which a unit that restarts for ever keeps it at.
until case $(docker exec "$container" systemctl is-system-running 2> /dev/null || true) in starting | running | degraded) true ;; *) false ;; esac; do
  tries=$((tries + 1))
  if [ "$tries" -gt 60 ]; then
    echo "test-web-units: systemd did not start in the container" >&2
    docker logs "$container" 2>&1 | tail -n 40 >&2
    exit 1
  fi
  sleep 1
done
docker exec "$container" /t/drive.sh
