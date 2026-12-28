#!/bin/bash
# The probe of test-boot.sh: runs inside the booted image, as root, started by a unit that
# in-container.sh's initramfs script leaves in /run (so nothing is written to the image's root
# or to its overlay). It waits for the boot to finish, writes down what it finds as one line
# per fact, prints those lines to the serial port between two marker lines, and the unit then
# powers the machine off.
#
# Every line is judged (boot/judge.sh) against boot/expected-*.txt, as an exact line, but:
#   info ...      what a person wants beside a failure (versions, times, counts); not judged
#   warning: ...  one line per different warning of this boot's journal, digits masked; each
#                 must be listed in boot/expected-warnings.txt
# So a fact added here needs its expected line, and a value that changes from one boot to the
# next (an identifier, a time, a count of restarts) belongs on an info line.
#
# It reads no password and prints no file's content but the ones named below; the setup file
# the test plants holds made-up values only (in-container.sh).
set -u
# The locale a service of this image gets, before this script sets its own.
service_locale="$(locale 2>&1 | grep -E '^(LANG|LANGUAGE|LC_ALL)=' | tr '\n' ' ')charmap $(locale charmap 2>&1)"
export LC_ALL=C

here=/run/test-boot
report=$here/report
serial=/dev/ttyAMA0
# What in-container.sh planted: mode, setup_name, setup_zone, setup_ssid, and wait_until, the
# second since the kernel started at which this probe stops waiting (the budget is there).
mode='' setup_name='' setup_zone='' setup_ssid='' wait_until=0
# shellcheck source=/dev/null
. "$here/params"

say() { printf '%s\n' "$*" >> "$report"; }
# Whole seconds since the kernel started: the clock of the two waits.
up() { cut -d. -f1 /proc/uptime; }

# A mount's device as a partition of the one disk: "ext4 /dev/loop0p3[/log] rw" becomes
# "ext4 partition 3 [/log] rw".
where() { sed -E 's| /dev/[a-z0-9]+p([0-9])| partition \1|; s|\[| [|'; }
# A unit's state in one fixed form.
state() {
  systemctl show -p LoadState,ActiveState,SubState,Result "$1" |
    awk -F= '{v[$1] = $2} END {printf "%s, %s (%s), result %s", v["LoadState"], v["ActiveState"], v["SubState"], v["Result"]}'
}

# What a bind to a port of 127.0.0.1 (the last argument) does: "bound", or the error's name.
bind_program='import errno, socket, sys
s = socket.socket()
try:
    s.bind(("127.0.0.1", int(sys.argv[-1])))
    print("bound")
except OSError as e:
    print(errno.errorcode.get(e.errno, str(e.errno)))'

# The rule set as nft lists it (standard input), without what differs from one network or one
# boot to the next: the packet counters, and the elements of the four sets that
# firewall-sets fills from the network (the connected prefixes, the name servers), whole,
# over as many lines as nft gives them and with their own line. So the text is the same with
# no name server, one or five, whatever name servers a network gives.
# The elements of special4 and special6 stay: those lists are the policy.
firewall_text() {
  awk '
    /^\tset (local4|local6|resolvers4|resolvers6) \{$/ { filled = 1 }
    /^\t\}$/ { filled = 0 }
    filled && /elements = \{/ { inside = 1 }
    inside { if (/\}/) inside = 0; next }
    { sub(/counter packets [0-9]+ bytes [0-9]+/, "counter"); print }'
}
set_text() { # the elements of one of the firewall's sets, or "none"
  nft list set inet tinnox "$1" 2> /dev/null | tr -d '\n\t' | sed -n 's/.*elements = { \([^}]*\) }.*/\1/p' | grep . || echo none
}
name_servers() { echo "resolvers4 $(set_text resolvers4), resolvers6 $(set_text resolvers6)"; }
set_size() { # the number of elements of one of the firewall's sets, or "none"
  local n
  n=$(set_text "$1" | grep -vx none | tr ',' '\n' | grep -c . || true)
  if [ "${n:-0}" = 0 ]; then echo none; else echo "$n"; fi
}

collect() {
  say "mode: $mode"

  # The boot is finished when systemd says so; the supervisor is a plain service, so its
  # health address comes later still. Both waits end at one second of the kernel's clock,
  # $wait_until, and the supervisor's also two minutes after the boot's: a boot that never
  # finishes is reported as it stands, with a system state other than "running" among its
  # lines, inside the time the unit gives this probe. The supervisor is asked once at least.
  local system=''
  while :; do
    system=$(systemctl is-system-running 2> /dev/null)
    case $system in running | degraded | maintenance) break ;; esac
    [ "$(up)" -lt "$wait_until" ] || break
    sleep 2
  done
  local finished
  finished=$(up)
  case $system in
    running | degraded | maintenance) say "info the boot finished $finished s after the kernel started" ;;
    *) say "info the boot had not finished $finished s after the kernel started, and the probe waits no longer" ;;
  esac
  local health=''
  while :; do
    health=$(python3 -c 'import urllib.request; print(urllib.request.urlopen("http://127.0.0.1:7421/local/health", timeout=5).read().decode())' 2> /dev/null) && break
    health=''
    [ "$(up)" -lt "$wait_until" ] && [ "$(up)" -lt $((finished + 120)) ] || break
    sleep 2
  done
  if [ -n "$health" ]; then
    say "info the supervisor answered $(($(up) - finished)) s after that"
  else
    say "info the supervisor gave no answer in $(($(up) - finished)) s after that"
  fi
  # A service that starts and then falls over does so within seconds, and a restart loop
  # shows in its state: the facts are taken a little after the boot, not at its last instant.
  sleep 15

  # 1. The kernel that runs is the image's, with the Pi 5's page size.
  local release dirs
  release=$(uname -r)
  dirs=$(find /usr/lib/modules -mindepth 1 -maxdepth 1 -type d -printf '%f ' | sed 's/ $//')
  say "info kernel release $release"
  if [ "$release" = "$dirs" ]; then
    say "kernel: the release that runs is the one directory of /usr/lib/modules"
  else
    say "kernel: runs $release, and /usr/lib/modules holds: $dirs"
  fi
  say "kernel: page size $(getconf PAGESIZE)"

  # 2. The read-only root, as it is and as it behaves.
  say "overlay root: / is $(findmnt -rno FSTYPE,SOURCE,OPTIONS -M / | where)"
  local landed='nowhere (the write failed)'
  if : 2> /dev/null > /test-boot-write; then
    if [ -e /media/root-rw/overlay/test-boot-write ] && [ ! -e /media/root-ro/test-boot-write ]; then
      landed="in RAM (/media/root-rw is $(findmnt -rno FSTYPE -M /media/root-rw)), not on the card"
    elif [ "$(findmnt -rno FSTYPE -M /)" = ext4 ]; then
      landed="on the card ($(findmnt -rno FSTYPE,SOURCE -M / | where))"
    else
      landed='somewhere this probe does not know'
    fi
    rm -f /test-boot-write
  fi
  say "overlay write: a file written to / lands $landed"
  if findmnt -rno TARGET -M /media/root-ro > /dev/null 2>&1; then
    local refused='is not refused'
    : 2> /dev/null > /media/root-ro/test-boot-write || refused='is refused'
    rm -f /media/root-ro/test-boot-write 2> /dev/null
    say "overlay lower: /media/root-ro is $(findmnt -rno FSTYPE,SOURCE,OPTIONS -M /media/root-ro | where); a write to it $refused"
  else
    say "overlay lower: no /media/root-ro"
  fi
  say "overlay log: $(tail -n 1 /run/initramfs/overlayroot.log 2> /dev/null || echo 'no /run/initramfs/overlayroot.log')"
  if grep -q '^overlay ' /proc/modules; then say "overlay module: loaded"; else say "overlay module: not loaded"; fi
  # Under the overlay this unit must not run (a drop-in of the image: README.md 16.1); with
  # the overlay off it remounts the root as /etc/fstab says.
  say "overlay remount: systemd-remount-fs.service is $(state systemd-remount-fs.service)"
  local m
  for m in /boot/firmware /data /var/log/journal /var/lib/systemd/timesync /data/kiosk; do
    say "mount $m: $(findmnt -rno FSTYPE,SOURCE,OPTIONS -M "$m" | where || true)"
  done

  # 3. The data partition and its file system, in the disk's own numbers (the harness knows
  # what they must be), and what the grow said.
  local disk part
  part=$(findmnt -rno SOURCE -M /data)
  part=${part#/dev/}
  disk=$(basename "$(dirname "$(readlink -f "/sys/class/block/$part")")")
  say "disk: $(cat "/sys/class/block/$disk/size") sectors; the data partition from $(cat "/sys/class/block/$part/start"), $(cat "/sys/class/block/$part/size") sectors"
  say "data file system: $(dumpe2fs -h "/dev/$part" 2> /dev/null | awk -F': *' '$1 == "Block count" {count = $2} $1 == "Block size" {size = $2} END {print count " blocks of " size " bytes"}')"
  say "grow: $(journalctl -b -u tinnox-grow-data.service -o cat --no-pager 2> /dev/null | grep '^grow-data-partition:' | tail -n 1 | sed -E 's|/dev/[a-z0-9]*p([0-9])|partition \1|; s|/dev/[a-z0-9]*|the disk|')"

  # 4. Units, by name: load state, active state, sub-state, result. A unit the build does
  # not have reads "not-found, inactive (dead), result success".
  local u
  for u in tinnox-setup.service tinnox-data-dirs.service tinnox-grow-data.service \
    systemd-growfs@data.service nftables.service tinnox-firewall-sets.service \
    tinnox-supervisor.service tinnox-fetcher.service tinnox-wifi-backstop.service \
    NetworkManager.service wpa_supplicant.service systemd-timesyncd.service \
    tinnox-journal-trim.service tinnox-web-request.path \
    systemd-journald.service systemd-udevd.service systemd-logind.service dbus.service \
    ssh.service tinnox-ssh-hostkeys.service avahi-daemon.service; do
    say "unit $u: $(state "$u")"
  done
  say "system state: $(systemctl is-system-running 2> /dev/null)"
  local failed
  failed=$(systemctl list-units --failed --no-legend --plain | awk '{print $1}' | sort | tr '\n' ' ' | sed 's/ $//')
  say "failed units: ${failed:-none}"
  for u in tinnox-compositor.service tinnox-browser.service; do
    say "info $u (no display here): $(state "$u"), $(systemctl show -p NRestarts --value "$u") restarts"
  done

  # 5. The firewall, loaded by the image's own nft into the image's own kernel modules:
  # the line count and the SHA-256 of its text as firewall_text leaves it.
  local rules
  rules=$(nft list ruleset 2>&1 | firewall_text)
  say "firewall: $(printf '%s\n' "$rules" | wc -l) lines, SHA-256 $(printf '%s\n' "$rules" | sha256sum | cut -d' ' -f1)"
  # The resolver file as the device has it with no network (there is no network card here), and
  # the two sets firewall-sets fills from NetworkManager's files: counts only, never an address.
  local settings
  settings=$(grep -cvE '^(#.*)?$' /etc/resolv.conf 2> /dev/null || true)
  say "resolver file: /etc/resolv.conf is a $(stat -c '%F, %U:%G, mode %a' /etc/resolv.conf 2> /dev/null || echo 'missing file'), with $(if [ "${settings:-0}" = 0 ]; then echo 'no setting'; else echo "$settings setting(s)"; fi)"
  say "firewall name servers: resolvers4 $(set_size resolvers4), resolvers6 $(set_size resolvers6)"
  local loaded
  loaded=$(awk '{print $1}' /proc/modules | sort)
  for m in nf_tables nft_ct nf_conntrack nfnetlink nf_defrag_ipv4 nf_defrag_ipv6; do
    if printf '%s\n' "$loaded" | grep -qx "$m"; then say "module $m: loaded"; else say "module $m: not loaded"; fi
  done
  say "info modules ($(printf '%s\n' "$loaded" | wc -l)): $(printf '%s\n' "$loaded" | tr '\n' ' ')"

  # 6. What listens.
  local tcp
  tcp=$(ss -Hltn | awk '{print $4}' | sort | tr '\n' ' ' | sed 's/ $//')
  say "tcp listeners: ${tcp:-none}"
  # A UDP port the kernel chose (32768 and above) differs at every boot: avahi's on the test
  # build. It is named, not numbered.
  local udp
  udp=$(ss -Hlun | awk '{print $4}' | sed -E 's/:(3276[89]|327[7-9][0-9]|32[89][0-9]{2}|3[3-9][0-9]{3}|[4-6][0-9]{4})$/:(a port the kernel chose)/' | sort -u | tr '\n' ' ' | sed 's/ $//')
  say "udp sockets: ${udp:-none}"

  # 7. The memory controller, the supervisor, the machine identity.
  if grep -qw memory /sys/fs/cgroup/cgroup.controllers; then
    say "cgroup memory controller: there"
  else
    say "cgroup memory controller: missing ($(cat /sys/fs/cgroup/cgroup.controllers))"
  fi
  case $health in
    *'"status":"ok"'*) say "supervisor health: ok" ;;
    *) say "supervisor health: no answer with status ok" ;;
  esac
  say "info supervisor health: $health"
  if grep -Eqx '[0-9a-f]{32}' /etc/machine-id && ! grep -qx '0\{32\}' /etc/machine-id; then
    say "machine identity: set"
  else
    say "machine identity: not set"
  fi
  say "info machine identity: $(journalctl -b -t tinnox-machine-id -o cat --no-pager 2> /dev/null | tail -n 1)"

  # 8. Every key of the image's 50-tinnox-*.conf, as the kernel holds it now.
  local key path f
  while read -r key; do
    path=/proc/sys/$(printf '%s' "$key" | tr . /)
    for f in $path; do
      if [ -r "$f" ]; then
        say "sysctl $(printf '%s' "${f#/proc/sys/}" | tr / .) = $(tr '\t' ' ' < "$f")"
      else
        say "sysctl $key: not there"
      fi
    done
  done < <(cat /usr/lib/sysctl.d/50-tinnox-*.conf | sed -n 's/^\([a-z][^ =]*\) *=.*/\1/p' | sort -u)

  # 9. The sandboxes, as numbers: systemd's exposure of every TINNOX service (a template as
  # the instance "x"), and what the kernel says of the two long-running ones.
  local pid
  while read -r u; do
    case $u in *@.service) u=${u%.service}x.service ;; esac
    say "exposure $u: $(systemd-analyze security --no-pager "$u" 2> /dev/null | sed -n 's/.*Overall exposure level for .*: \([0-9.]*\) .*/\1/p')"
  done < <(systemctl list-unit-files --no-legend --plain 'tinnox-*.service' | awk '{print $1}' | sort)
  for u in tinnox-supervisor.service tinnox-fetcher.service; do
    pid=$(systemctl show -p MainPID --value "$u")
    say "process $u: $(grep -E '^(NoNewPrivs|Seccomp):' "/proc/$pid/status" 2> /dev/null | tr -s '\t\n' ' ' | sed 's/ $//')"
  done

  # 10. What libbpf is for: systemd's socket bind filter must have an effect. Port 7999 is
  # nobody's. Then the fetcher's own filter (SocketBindDeny=any), on a helper placed in its
  # control group.
  # systemd-run, and nmcli below, wait for the D-Bus daemon without an end. In a boot that is
  # stuck before basic.target its socket can be open while it does not run, and the probe must
  # go on: hence the half minute each (in-container.sh has the budget). systemctl, as root,
  # asks systemd itself.
  local with without
  with=$(timeout 30 systemd-run --quiet --wait --pipe --collect -p SocketBindDeny=tcp:7999 python3 -c "$bind_program" 7999 2>&1 | tr '\n' ' ' | sed 's/ $//')
  without=$(timeout 30 systemd-run --quiet --wait --pipe --collect python3 -c "$bind_program" 7999 2>&1 | tr '\n' ' ' | sed 's/ $//')
  say "socket bind filter: a unit with SocketBindDeny=tcp:7999 binding port 7999: $with; without it: $without"
  local group=/sys/fs/cgroup/system.slice/tinnox-fetcher.service inside
  inside=$(python3 -c 'import os, sys
open(sys.argv[1] + "/cgroup.procs", "w").write(str(os.getpid()))
exec(sys.argv[2])' "$group" "$bind_program" 7999 2>&1 | tail -n 1)
  say "socket bind filter: a process placed in tinnox-fetcher.service binding port 7999: $inside"

  # 11. The planted setup file, applied by the real unit before NetworkManager started.
  say "setup: status $(cat /run/tinnox/setup-status 2> /dev/null)"
  if [ "$(cat /proc/sys/kernel/hostname)" = "$setup_name" ] && [ "$(cat /etc/hostname)" = "$setup_name" ]; then
    say "setup: the host name is the file's"
  else
    say "setup: the host name is $(cat /proc/sys/kernel/hostname), /etc/hostname says $(cat /etc/hostname)"
  fi
  if [ "$(readlink /etc/localtime)" = "/usr/share/zoneinfo/$setup_zone" ]; then
    say "setup: /etc/localtime points at the file's zone"
  else
    say "setup: /etc/localtime points at $(readlink /etc/localtime)"
  fi
  local profile=/run/NetworkManager/system-connections/tinnox-setup-wifi.nmconnection
  if [ -f "$profile" ] && grep -qx "ssid=$setup_ssid" "$profile"; then
    say "setup: the Wi-Fi profile is in /run, owner $(stat -c '%U:%G' "$profile"), mode $(stat -c '%a' "$profile")"
  else
    say "setup: no Wi-Fi profile for the file's network in /run"
  fi
  local manager=''
  if timeout 30 nmcli -t -f NAME connection show 2> /dev/null | grep -qx tinnox-setup-wifi; then
    manager=answers
    say "setup: NetworkManager has the profile"
  else
    say "setup: NetworkManager does not have the profile"
  fi

  # 12. The locale of a service.
  say "locale: $service_locale"

  # For a person who compares two images: every unit there is, with its states.
  systemctl list-units --all --no-legend --plain --type=service,socket,timer,path,mount,target |
    awk '{print "info unit", $1, $2, $3, $4}' | sort >> "$report"

  # 13. Whose name servers the firewall lets the browsers ask: NetworkManager's, from its files
  # in /run, and nobody else's. First two in /etc/resolv.conf alone, as a card whose overlay is
  # off keeps them from its last network: three looks of firewall-sets later (it looks every 2 s)
  # the sets must still be empty. Then a network, of this image's own NetworkManager: a device
  # of the kernel's dummy kind, since there is no card, on a profile kept in RAM, with two name
  # servers. The sets must hold those two, /etc/resolv.conf, which every lookup starts from, must
  # name the same, and with the network gone the sets are empty again. The addresses are
  # documentation's. Asked only of a NetworkManager that answered above, and with limits.
  local servers='resolvers4 192.0.2.53, resolvers6 2001:db8:1::53' end
  if [ -n "$manager" ]; then
    printf 'nameserver 192.0.2.66\nnameserver 2001:db8::66\n' > /etc/resolv.conf
    sleep 7
    say "firewall name servers, with $(grep -c '^nameserver ' /etc/resolv.conf) in /etc/resolv.conf alone: $(name_servers)"
    timeout 10 nmcli connection add save no autoconnect no type dummy ifname boot-test con-name boot-test \
      ipv4.method manual ipv4.addresses 192.0.2.10/24 ipv4.dns 192.0.2.53 \
      ipv6.method manual ipv6.addresses 2001:db8:1::10/64 ipv6.dns 2001:db8:1::53 > /dev/null 2>&1
    timeout 20 nmcli connection up boot-test > /dev/null 2>&1
    end=$(($(up) + 20))
    while [ "$(name_servers)" != "$servers" ] && [ "$(up)" -lt "$end" ]; do sleep 1; done
    say "firewall name servers, on a network of NetworkManager's with two: $(name_servers); /etc/resolv.conf names $(sed -n 's/^nameserver //p' /etc/resolv.conf | tr '\n' ' ' | sed 's/ $//')"
    timeout 10 nmcli connection delete boot-test > /dev/null 2>&1
    end=$(($(up) + 20))
    while [ "$(name_servers)" != 'resolvers4 none, resolvers6 none' ] && [ "$(up)" -lt "$end" ]; do sleep 1; done
    say "firewall name servers, that network gone: $(name_servers)"
  else
    say "firewall name servers, on a network: not tried, NetworkManager did not answer"
  fi

  # 14. This boot's warnings and errors, digits masked, each different message once.
  say "info memory in MiB (total used free shared cache available): $(free -m 2> /dev/null | awk 'NR==2{print $2, $3, $4, $5, $6, $7}')"
  say "info $(systemd-analyze 2>&1 | head -n 1)"
  local warnings
  warnings=$(journalctl -b -p warning -o cat --no-pager | sed 's/[0-9][0-9]*/N/g' | sort | uniq -c | sort -k1,1nr -k2)
  say "info warnings, counted:"
  printf '%s\n' "$warnings" | sed 's/^/info   /' >> "$report"
  printf '%s\n' "$warnings" | sed -E 's/^ *[0-9]+ //' | grep . | sort -u | sed 's/^/warning: /' >> "$report"
}

: > "$report"
collect
# Only this script may write to the serial port now: no kernel message, no status line of
# systemd in the middle of a line.
dmesg -n 1 2> /dev/null
kill -s RTMIN+21 1 2> /dev/null
sleep 2
{
  printf '\nTINNOX-BOOT-REPORT-BEGIN\n'
  cat "$report"
  printf 'TINNOX-BOOT-REPORT-END lines=%s sha256=%s\n' "$(wc -l < "$report")" "$(sha256sum < "$report" | cut -d' ' -f1)"
} > "$serial"
sleep 1
