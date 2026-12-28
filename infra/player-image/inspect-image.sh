#!/bin/bash
# What a finished player image holds, read from the image file itself (README.md sections 4, 12
# and 19.7). build.sh runs it in the build container once the image is built and keeps what it
# prints as inspection.txt; ci.sh holds that file line by line.
#
#   inspect-image.sh <image file> <package manifest> <test|field> <new directory>
#
# It changes nothing in the image. The new directory gets the image's /opt/tinnox (the launcher,
# the trust files, the image's features, the factory release and BUILD-INFO) as the image file
# holds it, for the image check build.sh runs on it. Needs sfdisk, debugfs, mtools and python3, as the builder image has.
set -euo pipefail

[ $# -eq 4 ] || { echo "usage: inspect-image.sh <image file> <package manifest> <test|field> <new directory>" >&2; exit 64; }
here=$(cd "$(dirname "$0")" && pwd)
image=$1
manifest=$2
variant=$3
extract=$4
[ -f "$image" ] && [ -f "$manifest" ] || { echo "inspect-image.sh: no image $image or manifest $manifest" >&2; exit 1; }
[ ! -e "$extract" ] || { echo "inspect-image.sh: $extract exists; give a new directory" >&2; exit 1; }

# The byte offset of a partition (0 boot, 1 root, 2 data), from the image's partition table.
start() {
  sfdisk --json "$image" | python3 -c 'import json, sys; print(json.load(sys.stdin)["partitiontable"]["partitions"][int(sys.argv[1])]["start"] * 512)' "$1"
}
root="$image?offset=$(start 1)"
data="$image?offset=$(start 2)"

echo "== partition table"
sfdisk --list "$image"
echo
echo "== /etc/fstab"
debugfs -R "cat /etc/fstab" "$root" 2>/dev/null
echo
echo "== cmdline.txt"
mtype -i "$image@@$(start 0)" ::cmdline.txt
# WPA3 (SAE) in the Wi-Fi driver: off on the test build only (README.md section 15).
if mtype -i "$image@@$(start 0)" ::cmdline.txt | tr -s " " "\n" | grep -qx "brcmfmac.feature_disable=0x2282000"; then
  echo "Wi-Fi WPA3 (SAE): off (brcmfmac.feature_disable=0x2282000)"
else
  echo "Wi-Fi WPA3 (SAE): driver default"
fi
# The kernel's memory controller, which Raspberry Pi's kernel leaves off unless asked: the web
# window's memory limit needs it (README.md 20.2).
if [ "$(mtype -i "$image@@$(start 0)" ::cmdline.txt | tr -s " " "\n" | grep -c "^cgroup_")" = 1 ] &&
  mtype -i "$image@@$(start 0)" ::cmdline.txt | tr -s " " "\n" | grep -qx "cgroup_enable=memory"; then
  echo "kernel memory controller: asked for (cgroup_enable=memory)"
else
  echo "kernel memory controller: not asked for, or a second cgroup_ word"
fi
echo
echo "== file systems"
for p in root data; do
  eval "dev=\$$p"
  debugfs -R stats "$dev" 2>/dev/null | grep -E "^(Filesystem volume name|Filesystem UUID|Block count|Block size):"
done
echo
echo "== variant $variant"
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
debugfs -R "cat /etc/chromium/policies/managed/tinnox-kiosk.json" "$root" 2> /dev/null | python3 "$here/inspect-policy.py"
# Where Chromium keeps its profile, cache and settings for the supervisor address (README.md 17.5,
# CMS-77): in the session's runtime directory in RAM, and the fallback on the card when that
# directory is not a RAM file system of its own with room to spare. The lines as kiosk-browser
# has them, unexpanded.
browser_lines=$(debugfs -R "cat /usr/libexec/tinnox/kiosk-browser" "$root" 2>/dev/null |
  grep -E "^    (profile|cache|XDG_CONFIG_HOME)=" || true)
printf "%s\n" "$browser_lines" | grep -E "^    [A-Za-z_]+=[$]XDG_RUNTIME_DIR/" |
  sed "s|^    |kiosk-browser loopback, in RAM: |" || echo "kiosk-browser loopback, in RAM: no line"
printf "%s\n" "$browser_lines" | grep -E "^    [A-Za-z_]+=/data/" |
  sed "s|^    |kiosk-browser loopback, fallback on the card: |" || echo "kiosk-browser loopback, fallback on the card: no line"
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
# One file of the root file system. debugfs answers 0 whatever it finds and says what went wrong on
# stderr, below its version line: a file that cannot be read ends the inspection here.
read_root() { # its path
  local said
  { said=$(debugfs -R "cat $1" "$root" 2>&1 >&3 | sed 1d); } 3>&1
  [ -z "$said" ] || { echo "inspect-image.sh: cannot read $1: $said" >&2; return 1; }
}
list_root() { # a folder of the root: the names in it, one a line; one that cannot be read ends the inspection
  local listed
  listed=$(debugfs -R "ls -p $1" "$root" 2>&1 | sed "/^debugfs [0-9]/d; /^$/d")
  ! printf "%s\n" "$listed" | grep -vE "^(/[0-9]+/.*)?$" >&2 || { echo "inspect-image.sh: cannot read $1" >&2; return 1; }
  # Each line is /<inode>/<mode>/<uid>/<gid>/<name>/<size>/
  printf "%s\n" "$listed" | awk -F / 'NF && $6 != "." && $6 != ".." { print $6 }'
}
# How big the image is and how its file systems were made. ci.sh holds the boot volume's kind and the
# ext4 features, which come from the build container's /etc/mke2fs.conf; check-size.sh judges the
# sizes against recipe/policy/size.budget. Free space is with root's reserve, which neither
# `mke2fs -d` nor root's own writes stop at; the `root file system:` line above leaves the reserve out.
echo "== size"
mib() { awk -v bytes="$1" 'BEGIN { printf "%.1f", bytes / 1048576 }'; }
partition_mib() { # 0 boot, 1 root, 2 data
  mib "$(sfdisk --json "$image" | python3 -c 'import json, sys; print(json.load(sys.stdin)["partitiontable"]["partitions"][int(sys.argv[1])]["size"] * 512)' "$1")"
}
figure() { # what `debugfs -R stats` said, the name of one of its lines; a missing one ends the inspection
  printf "%s\n" "$1" | awk -F ": +" -v name="$2" '$1 == name { print $2; found = 1 } END { exit !found }' ||
    { echo "inspect-image.sh: a file system's statistics have no line '$2:'" >&2; return 1; }
}
echo "image file: $(mib "$(stat -c %s "$image")") MiB"
# mdir's last two lines: "<n> files <bytes> bytes" and "<bytes> bytes free", the digits in threes.
listed=$(mdir -a -/ -i "$image@@$(start 0)" :: | sed "1,/^Total files listed:/d; s/^.* files* //; s/ bytes.*$//; s/ //g")
printf "%s\n" "$listed" | tr "\n" " " | grep -qxE "[0-9]+ [0-9]+ " || { echo "inspect-image.sh: mdir gives no totals for the boot partition" >&2; exit 1; }
echo "boot partition size: $(partition_mib 0) MiB, files $(mib "${listed%%$'\n'*}") MiB, free $(mib "${listed##*$'\n'}") MiB"
n=0
for p in root data; do
  eval "dev=\$$p"
  n=$((n + 1))
  fs_stats=$(debugfs -R stats "$dev" 2>/dev/null)
  block=$(figure "$fs_stats" "Block size")
  blocks=$(figure "$fs_stats" "Block count")
  free_blocks=$(figure "$fs_stats" "Free blocks")
  # The inode tables, the journal and the other tables, which are no file's.
  overhead=$(figure "$fs_stats" "Overhead clusters")
  reserve=$(figure "$fs_stats" "Reserved block count")
  inodes=$(figure "$fs_stats" "Inode count")
  per_group=$(figure "$fs_stats" "Inodes per group")
  journal=$(figure "$fs_stats" "Journal inode")
  journal=$(debugfs -R "stat <$journal>" "$dev" 2>/dev/null | sed -n "s/^User:.* Size: *\([0-9]*\)$/\1/p")
  [ -n "$journal" ] || { echo "inspect-image.sh: no size of the $p file system's journal" >&2; exit 1; }
  echo "$p partition size: $(partition_mib "$n") MiB, files $(mib $(((blocks - free_blocks - overhead) * block))) MiB, free $(mib $((free_blocks * block))) MiB, of which root's reserve $(mib $((reserve * block))) MiB"
  echo "$p file system inodes: $inodes, $per_group per group; journal $(mib "$journal") MiB"
done
echo "root file system features: $(figure "$(debugfs -R stats "$root" 2>/dev/null)" "Filesystem features")"
# The kind of FAT by the rule every reader uses, the number of clusters, and by the boot sector's
# layout. mkfs.fat -F 32 also makes a FAT32 of too few clusters, which some readers take for a FAT16.
python3 - "$image" "$(start 0)" << "EOF"
import struct, sys

with open(sys.argv[1], "rb") as image:
    image.seek(int(sys.argv[2]))
    boot = image.read(512)
sector, per_cluster, reserved, fats, entries, sectors, _, fat = struct.unpack_from("<HBHBHHBH", boot, 11)
layout32 = fat == 0
large, fat32 = struct.unpack_from("<LL", boot, 32)
sectors, fat = sectors or large, fat or fat32
clusters = (sectors - reserved - fats * fat - (entries * 32 + sector - 1) // sector) // per_cluster
kind = "FAT12" if clusters < 4085 else "FAT16" if clusters < 65525 else "FAT32"
if layout32 != (kind == "FAT32"):
    kind = "FAT%s layout with a %s's number of clusters" % ("32" if layout32 else "12 or FAT16", kind)
print("boot volume: %s, %d-byte clusters" % (kind, sector * per_cluster))
print("boot volume clusters: %d" % clusters)
EOF
# The packages as the image's own dpkg has them. Installed-Size is the package's word for what it
# unpacks to: files a path filter kept off the image are still in it.
installed=$(read_root /var/lib/dpkg/status | awk '
  function package() { if (state == "installed") printf "%d %s\n", size, name; name = state = ""; size = 0 }
  /^Package: / { package(); name = $2 }
  /^Status: / { state = $4 }
  /^Installed-Size: / { size = $2 }
  END { package() }' | LC_ALL=C sort -k 1,1nr -k 2)
echo "packages: $(printf "%s\n" "$installed" | grep -c .)"
# The manifest beside the image is the record a release publishes; it must be this image's.
in_status=$(read_root /var/lib/dpkg/status | awk '
  function package() { if (state == "installed") print name "\t" version; name = state = version = "" }
  /^Package: / { package(); name = $2 }
  /^Status: / { state = $4 }
  /^Version: / { version = $2 }
  END { package() }' | LC_ALL=C sort)
if [ "$in_status" = "$(LC_ALL=C sort "$manifest")" ]; then
  echo "package manifest: equals the image's dpkg status ($(printf "%s\n" "$in_status" | grep -c .) packages)"
else
  echo "package manifest: not the image's dpkg status: $(comm -3 <(printf "%s\n" "$in_status") <(LC_ALL=C sort "$manifest") | tr -s "\t\n" " ")"
fi
# The kernel's release is in the names of some packages (check-names.sh).
releases=$(list_root /usr/lib/modules | tr "\n" " ")
echo "kernel release: ${releases% }"
# What dpkg leaves out of every package it unpacks: the path filters of the trim layers, and no other
# file in dpkg's configuration folder (ci.sh, expected-filters.sh).
configuration=$(list_root /etc/dpkg/dpkg.cfg.d)
printf "%s\n" "${configuration:-none}" | sed "s/^/dpkg configuration file: /"
filters=$(printf "%s\n" "$configuration" | sed "s|^.|dpkg.cfg.d/&|; 1i dpkg.cfg" | grep . | while IFS= read -r f; do
  text=$(read_root "/etc/dpkg/$f") || exit 1
  printf "%s\n" "$text" | sed -nE "/^path-(exclude|include)/p"
done)
printf "%s\n" "${filters:-none}" | sed "s/^/dpkg filter: /"
echo "largest packages (dpkg's Installed-Size):"
printf "%s\n" "$installed" | awk 'NR <= 25 { printf "  %7.1f MiB  %s\n", $1 / 1024, $2 }'
echo
# The supervisor and the device player of step 11 (README.md section 17), started by the
# launcher of step 15 (section 19): the files, what they were built from and for, the unit
# and its user, the directories on /data, the watchdog actions of step 12 and the nightly
# browser restart.
echo "== supervisor"
for f in /usr/bin/node /opt/tinnox/launcher/launcher.mjs /opt/tinnox/fetcher/fetcher.mjs /opt/tinnox/BUILD-INFO /opt/tinnox/trust/roots.json \
         /opt/tinnox/trust/keyset.json /opt/tinnox/image-features /opt/tinnox/factory/release.json /opt/tinnox/factory/supervisor/main.js \
         /opt/tinnox/factory/supervisor/release-config.json /opt/tinnox/factory/bundle/index.html \
         /usr/lib/tinnox/supervisor /usr/share/tinnox/player /usr/lib/systemd/system/tinnox-supervisor.service \
         /etc/systemd/system/multi-user.target.wants/tinnox-supervisor.service \
         /usr/lib/systemd/system/tinnox-fetcher.service \
         /etc/systemd/system/multi-user.target.wants/tinnox-fetcher.service \
         /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf \
         /etc/systemd/system/paths.target.wants/tinnox-watchdog-browser.path \
         /etc/systemd/system/paths.target.wants/tinnox-watchdog-reboot.path \
         /etc/systemd/system/timers.target.wants/tinnox-browser-nightly.timer \
         /usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-supervisor.conf; do
  if debugfs -R "stat $f" "$root" 2>/dev/null | grep -q "^Inode:"; then echo "present  $f"; else echo "absent   $f"; fi
done
# The image's Node (README.md 17.1): node.pin's official build, not Debian's package.
echo "node: sha256 $(debugfs -R "cat /usr/bin/node" "$root" 2>/dev/null | sha256sum | cut -d" " -f1)"
echo "nodejs package: $(awk "\$1 == \"nodejs\" || \$1 ~ /^libnode/ { print \$1 \" \" \$2 }" "$manifest" | tr "\n" " " | sed "s/ \$//" | grep . || echo none)"
info=$(debugfs -R "cat /opt/tinnox/BUILD-INFO" "$root" 2>/dev/null)
printf "%s\n" "$info" | sed "s/^/build-info /"
for f in launcher/launcher.mjs fetcher/fetcher.mjs trust/roots.json trust/keyset.json; do
  sum=$(debugfs -R "cat /opt/tinnox/$f" "$root" 2>/dev/null | sha256sum | cut -d" " -f1)
  if printf "%s\n" "$info" | grep -qx "image: $sum  $f"; then
    echo "$f in the image: the SHA-256 of BUILD-INFO"
  else
    echo "$f in the image: differs from BUILD-INFO"
  fi
done
echo "player $(debugfs -R "cat /opt/tinnox/factory/bundle/index.html" "$root" 2>/dev/null | grep -o "connect-src[^;\"]*" | head -n 1 || true)"
# Every setting of the unit, so that ci.sh can hold each reviewed line (the layer's
# reviewed-unit.lines) and refuse the settings the launcher must not get.
debugfs -R "cat /usr/lib/systemd/system/tinnox-supervisor.service" "$root" 2> /dev/null |
  grep -E "^[A-Za-z]+=" | sed "s|^|tinnox-supervisor.service: |" || true
debugfs -R "cat /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf" "$root" 2>/dev/null |
  grep -E "^[A-Za-z]+=" | sed "s|^|tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf: |" || true
# The fetcher (README.md 19.11): every setting of its unit, held by ci.sh to the layer's
# reviewed-fetcher-unit.lines, and its file host against the factory release's own.
fetcher_unit=$(debugfs -R "cat /usr/lib/systemd/system/tinnox-fetcher.service" "$root" 2> /dev/null | grep -E "^[A-Za-z]+=" || true)
printf "%s\n" "$fetcher_unit" | sed "s|^|tinnox-fetcher.service: |"
factory_base=$(debugfs -R "cat /opt/tinnox/factory/supervisor/release-config.json" "$root" 2>/dev/null | sed -n "s|^{\"fileBase\":\"\(.*\)\"}\$|\1|p")
echo "factory release file host: ${factory_base:-none}"
if [ -n "$factory_base" ] && printf "%s\n" "$fetcher_unit" | grep -qxF "Environment=TINNOX_FETCHER_FILE_BASE=$factory_base"; then
  echo "fetcher file host: the factory release's"
else
  echo "fetcher file host: not the factory release's"
fi
for f in tinnox-watchdog-browser.path tinnox-watchdog-browser.service tinnox-watchdog-reboot.path tinnox-watchdog-reboot.service \
         tinnox-browser-nightly.timer tinnox-browser-nightly.service; do
  debugfs -R "cat /usr/lib/systemd/system/$f" "$root" 2>/dev/null | grep -E "^(PathExists|Unit|ExecStartPre|ExecStart|User|TimeoutStartSec|OnCalendar|Persistent)=" | sed "s|^|$f: |" || true
done
passwd=$(debugfs -R "cat /etc/passwd" "$root" 2>/dev/null)
sv_uid=$(printf "%s\n" "$passwd" | awk -F: "\$1 == \"tinnox-supervisor\" { print \$3 }")
printf "%s\n" "$passwd" | awk -F: "\$1 == \"tinnox-supervisor\" { print \"user tinnox-supervisor: uid \" \$3 \", home \" \$6 \", shell \" \$7 }"
sv_groups=$(debugfs -R "cat /etc/group" "$root" 2>/dev/null | awk -F: "\$4 ~ /(^|,)tinnox-supervisor(,|\$)/ { print \$1 }" | tr "\n" " " || true)
echo "user tinnox-supervisor: other groups: ${sv_groups:-none}"
printf "%s\n" "$passwd" | awk -F: "\$1 == \"tinnox-fetcher\" { print \"user tinnox-fetcher: uid \" \$3 \", home \" \$6 \", shell \" \$7 }"
ft_groups=$(debugfs -R "cat /etc/group" "$root" 2>/dev/null | awk -F: "\$4 ~ /(^|,)tinnox-fetcher(,|\$)/ { print \$1 }" | tr "\n" " " || true)
echo "user tinnox-fetcher: other groups: ${ft_groups:-none}"
ft_members=$(debugfs -R "cat /etc/group" "$root" 2>/dev/null | awk -F: "\$1 == \"tinnox-fetcher\" { print \$4 }")
echo "group tinnox-fetcher: members: ${ft_members:-none}"
for d in /releases /update /player /supervisor /log/supervisor; do
  st=$(debugfs -R "stat $d" "$data" 2>/dev/null)
  mode=$(printf "%s\n" "$st" | sed -n "s/.*Mode: *\([0-7]*\).*/\1/p" | head -n 1)
  owner=$(printf "%s\n" "$st" | sed -n "s/^User: *\([0-9]*\).*/\1/p" | head -n 1)
  if [ -n "$owner" ] && [ "$owner" = "$sv_uid" ]; then owner=tinnox-supervisor; fi
  echo "data $d: mode ${mode:-missing}, owner ${owner:-missing}"
done
kiosk_uid=$(printf "%s\n" "$passwd" | awk -F: "\$1 == \"kiosk\" { print \$3 }")
for f in tinnox-browser.service.d tinnox-compositor.service.d "user@$kiosk_uid.service.d"; do
  debugfs -R "cat /usr/lib/systemd/system/$f/50-tinnox-supervisor.conf" "$root" 2>/dev/null | grep "^SocketBindDeny=" |
    sed "s|^|$(echo "$f" | sed "s/@[0-9]*/@kiosk/"): |" || true
done
echo
# The updates of step 15 (README.md section 19). /opt/tinnox as the image file holds it goes to
# the directory build.sh named: build.sh runs the image check on it, the device's own readers of
# the roots, the key set and the factory release, and adds its lines below this inspection. Here:
# the factory release's manifest against BUILD-INFO, and the data partition as the launcher wants
# it for a rename that survives a power cut (ext4 with a journal, ordered data, barriers).
echo "== updates"
mkdir "$extract"
debugfs -R "rdump /opt/tinnox $extract" "$root" > /dev/null 2>&1
if [ -f "$extract/tinnox/trust/roots.json" ] && [ -f "$extract/tinnox/factory/release.json" ]; then
  echo "/opt/tinnox read from the image for the image check: $(find "$extract/tinnox" -type f | wc -l) files"
else
  echo "/opt/tinnox read from the image for the image check: not readable"
fi
# The image's features (README.md 19.12, docs/linux-player-update-design.md 17.4, board card
# CMS-82): the names the supervisor reads beside its trust directory, its owner and mode, and
# whether the file has the device's form (one feature name a line, each ended by a line feed,
# sorted by byte value, none twice, at most 16). The image check's own line follows in its section.
feature_file=$extract/tinnox/image-features
if [ ! -f "$feature_file" ] || [ -L "$feature_file" ]; then
  echo "image features file: absent"
elif [ "$(wc -c < "$feature_file")" -le 528 ] && [ "$(wc -l < "$feature_file")" -le 16 ] &&
  { [ ! -s "$feature_file" ] || [ -z "$(tail -c 1 "$feature_file" | tr -d "\n")" ]; } &&
  ! LC_ALL=C grep -avxEq "[a-z][a-z0-9]*(-[a-z0-9]+)*-[1-9][0-9]*" "$feature_file" &&
  LC_ALL=C awk "length(\$0) > 32 { bad = 1 } END { exit bad }" "$feature_file" &&
  LC_ALL=C sort -u "$feature_file" | cmp -s - "$feature_file"; then
  feature_names=$(tr "\n" " " < "$feature_file" | sed "s/ \$//")
  echo "image features file: ${feature_names:-none}"
else
  echo "image features file: not one feature name a line"
fi
st=$(debugfs -R "stat /opt/tinnox/image-features" "$root" 2>/dev/null)
echo "image features file mode: $(printf "%s\n" "$st" | sed -n "s/.*Mode: *\([0-7]*\).*/\1/p" | head -n 1), owner $(printf "%s\n" "$st" | sed -n "s/^User: *\([0-9]*\).*/\1/p" | head -n 1)"
manifest_sum=$(debugfs -R "cat /opt/tinnox/factory/release.json" "$root" 2>/dev/null | sed -n 2p | tr -d "\n" | sha256sum | cut -d" " -f1)
if printf "%s\n" "$info" | grep -qE "^release: sequence [0-9]+, manifest $manifest_sum\$"; then
  echo "factory manifest in BUILD-INFO: yes"
else
  echo "factory manifest in BUILD-INFO: no"
fi
data_line=$(debugfs -R "cat /etc/fstab" "$root" 2>/dev/null | awk "\$2 == \"/data\" { print \$3 \" \" \$4 }")
echo "data mount: ${data_line:-none}"
data_stats=$(debugfs -R stats "$data" 2>/dev/null)
features=$(printf "%s\n" "$data_stats" | sed -n "s/^Filesystem features: *//p")
defaults=$(printf "%s\n" "$data_stats" | sed -n "s/^Default mount options: *//p")
echo "data file system features: $features"
echo "data file system default mount options: $defaults"
# One inode per 256 KiB (recipe/image/tinnox-data/genimage.cfg.in): growing keeps this number.
echo "data file system inodes per group: $(printf "%s\n" "$data_stats" | sed -n "s/^Inodes per group: *//p")"
# What the launcher looks for at every start (apps/player-supervisor/src/launcher/disk.ts):
# ext4, no data=writeback, no nobarrier or barrier=0; and a journal, without fast_commit,
# whose fsync of a file does not cover the rename around it.
unsafe=""
case " ${data_line%% *} " in " ext4 ") ;; *) unsafe="$unsafe not-ext4" ;; esac
case ",${data_line#* }," in *,data=writeback,* | *,nobarrier,* | *,barrier=0,*) unsafe="$unsafe options" ;; esac
case " $defaults " in *" journal_data_writeback "* | *" nobarrier "*) unsafe="$unsafe defaults" ;; esac
case " $features " in *" has_journal "*) ;; *) unsafe="$unsafe no-journal" ;; esac
case " $features " in *" fast_commit "*) unsafe="$unsafe fast_commit" ;; esac
if [ -z "$unsafe" ]; then
  echo "data partition for the launcher: safe (ext4 with a journal, ordered data, barriers on, no fast_commit)"
else
  echo "data partition for the launcher: unsafe ($unsafe )"
fi
echo
# The directories on /data (README.md section 14.8): made by tinnox-data-dirs.service on the
# mounted /data at every boot, which the units that use them require; none by
# systemd-tmpfiles-setup, and nothing left on the root under the mount point.
echo "== /data directories"
debugfs -R "cat /usr/lib/systemd/system/tinnox-data-dirs.service" "$root" 2>/dev/null |
  grep -E "^(RequiresMountsFor|ExecStartPre|ExecStart)=" | sed "s|^|tinnox-data-dirs.service: |" || true
dd=$(mktemp -d)
debugfs -R "rdump /usr/lib/tinnox/data-dirs.d $dd" "$root" > /dev/null 2>&1
for f in "$dd"/data-dirs.d/*.conf; do
  if [ -f "$f" ]; then grep -E "^d " "$f" | sed "s|^|data-dirs.d/$(basename "$f"): |" || true; fi
done
rm -rf "$dd"
for u in tinnox-compositor tinnox-browser tinnox-ssh-hostkeys; do
  debugfs -R "cat /usr/lib/systemd/system/$u.service" "$root" 2>/dev/null |
    grep -E "^((Wants|Requires)=tinnox-data-dirs.service|After=.*tinnox-data-dirs.service|RequiresMountsFor=)" | sed "s|^|$u.service: |" || true
done
td=$(mktemp -d)
for t in /etc/tmpfiles.d /usr/lib/tmpfiles.d; do debugfs -R "rdump $t $td" "$root" > /dev/null 2>&1; done
early=$(cat "$td"/tmpfiles.d/* 2>/dev/null | grep -E "^[^#]*[[:space:]]/data([/[:space:]]|\$)" || true)
rm -rf "$td"
echo "tmpfiles.d lines under /data: ${early:-none}"
hidden=$(debugfs -R "ls /data" "$root" 2>/dev/null | tr -s " " "\n" | grep -vxE "|\.|\.\.|\([0-9]+\)|[0-9]+" || true)
echo "root partition /data (under the mount point): ${hidden:-empty}"
kiosk_uid=$(printf "%s\n" "$passwd" | awk -F: "\$1 == \"kiosk\" { print \$3 }")
st=$(debugfs -R "stat /kiosk" "$data" 2>/dev/null)
mode=$(printf "%s\n" "$st" | sed -n "s/.*Mode: *\([0-7]*\).*/\1/p" | head -n 1)
owner=$(printf "%s\n" "$st" | sed -n "s/^User: *\([0-9]*\).*/\1/p" | head -n 1)
if [ -n "$owner" ] && [ "$owner" = "$kiosk_uid" ]; then owner=kiosk; fi
echo "data /kiosk: mode ${mode:-missing}, owner ${owner:-missing}"
# Key presses (README.md section 14.8): every device with keys shut off (libinput, the
# kernel, logind) unless kiosk_keys is y; logind acts on no key but the Power key, and
# Ctrl+Alt+Del restarts nothing.
rule=$(debugfs -R "cat /usr/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules" "$root" 2>/dev/null || true)
keys=ignored
for line in "ENV{ID_INPUT_KEY}!=\"1\", ENV{ID_INPUT_KEYBOARD}!=\"1\", GOTO=\"tinnox_kiosk_no_keys_end\"" \
  "KERNEL==\"event*\", ENV{LIBINPUT_IGNORE_DEVICE}=\"1\"" \
  "KERNEL==\"event*\", TAG-=\"power-switch\"" "KERNEL==\"input*\", ATTR{inhibited}=\"1\""; do
  printf "%s\n" "$rule" | grep -qxF "$line" || keys=reach
done
if [ "$keys" = ignored ]; then
  echo "kiosk key presses: ignored (90-tinnox-kiosk-no-keys.rules: libinput, inhibited, no power-switch tag)"
else
  echo "kiosk key presses: reach the kiosk"
fi
logind_conf=$(debugfs -R "cat /usr/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf" "$root" 2>/dev/null || true)
logind_keys=$(printf "%s\n" "$logind_conf" | grep -E "^Handle[A-Za-z]*Key[A-Za-z]*=" || true)
printf "%s\n" "$logind_keys" | sed "/^\$/d; s|^|logind: |"
# The cap of the kiosk's runtime directory, which holds Chromium's profile (README.md 17.5).
printf "%s\n" "$logind_conf" | grep -E "^RuntimeDirectorySize=" | sed "s|^|logind: |" || echo "logind: no RuntimeDirectorySize"
# The power button of the board (power_button; README.md section 14.8): it powers the device
# off when logind watches it (the rule excepts it, or there is no rule) and acts on its press.
excepted=n
if [ -z "$rule" ] || printf "%s\n" "$rule" | grep -qxF "DEVPATH==\"/devices/platform/pwr_button/*\", GOTO=\"tinnox_kiosk_no_keys_end\""; then
  excepted=y
fi
short=$(printf "%s\n" "$logind_keys" | sed -n "s/^HandlePowerKey=//p")
long=$(printf "%s\n" "$logind_keys" | sed -n "s/^HandlePowerKeyLongPress=//p")
if [ "$short" = ignore ] && [ "$long" = ignore ] && [ "$excepted" = n ] && [ "$keys" = ignored ]; then
  echo "board power button: ignored (logind HandlePowerKey=ignore, HandlePowerKeyLongPress=ignore; shut off like every device with keys)"
elif [ "$short" = poweroff ] && [ "$long" = ignore ] && [ "$excepted" = y ]; then
  echo "board power button: powers the device off (logind HandlePowerKey=poweroff, the button watched)"
else
  echo "board power button: other (HandlePowerKey=${short:-unset}, HandlePowerKeyLongPress=${long:-unset}, watched by logind: $excepted)"
fi
if [ "$(debugfs -R "stat /etc/systemd/system/ctrl-alt-del.target" "$root" 2>/dev/null | grep -o "Fast link dest: \"[^\"]*\"")" = "Fast link dest: \"/dev/null\"" ]; then
  echo "ctrl-alt-del.target: masked"
else
  echo "ctrl-alt-del.target: not masked"
fi
debugfs -R "cat /usr/lib/systemd/system.conf.d/50-tinnox-kiosk.conf" "$root" 2>/dev/null |
  grep "^CtrlAltDelBurstAction=" | sed "s|^|system.conf.d/50-tinnox-kiosk.conf: |" || true
debugfs -R "cat /usr/lib/systemd/system/tinnox-compositor.service" "$root" 2>/dev/null |
  grep "^ExecStartPre=" | sed "s|^|tinnox-compositor.service: |" || true
# The kiosk's two units' OOMPolicy: stop on the browser's, continue on the compositor's (README.md
# 20.12, 20.13 item 8): every OOMPolicy line of each unit file, in any form.
for u in tinnox-compositor tinnox-browser; do
  debugfs -R "cat /usr/lib/systemd/system/$u.service" "$root" 2>/dev/null |
    grep -E "^[[:space:]]*OOMPolicy[[:space:]]*=" | sed "s|^|$u.service: |" || true
done
# The pointer (README.md section 14.9): not drawn unless kiosk_pointer is y.
cursor=$(debugfs -R "cat /usr/share/tinnox/cursors/tinnox-none/cursors/default" "$root" 2>/dev/null | od -An -tx1 -v | tr -d " \n")
if debugfs -R "cat /usr/share/tinnox/labwc/environment" "$root" 2>/dev/null | grep -qx "XCURSOR_THEME=tinnox-none" &&
  debugfs -R "cat /usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-no-pointer.conf" "$root" 2>/dev/null |
  grep -qx "Environment=XCURSOR_PATH=/usr/share/tinnox/cursors XCURSOR_THEME=tinnox-none" &&
  [ "$cursor" = 586375721000000000000100010000000200fdff180000001c000000240000000200fdff1800000001000000010000000100000000000000000000000000000000000000 ]; then
  echo "kiosk pointer: not drawn (cursor theme tinnox-none, one transparent pixel)"
else
  echo "kiosk pointer: drawn"
fi
echo
# Network profiles keep trying for ever (README.md section 15).
echo "== network"
debugfs -R "cat /usr/lib/NetworkManager/conf.d/50-tinnox-connect-forever.conf" "$root" 2>/dev/null |
  grep -E "^(autoconnect-retries-default|connection\.auth-retries)=" | sed "s|^|NetworkManager: |" || true
debugfs -R "cat /usr/lib/systemd/system/NetworkManager.service.d/50-tinnox-known-profiles.conf" "$root" 2>/dev/null |
  grep "^ExecStartPre=" | sed "s|^|NetworkManager.service.d: |" || true
# The backstop for a blocked Wi-Fi profile (README.md section 15.1).
if debugfs -R "stat /etc/systemd/system/multi-user.target.wants/tinnox-wifi-backstop.service" "$root" 2>/dev/null | grep -q "^Inode:"; then
  echo "tinnox-wifi-backstop.service: enabled"
else
  echo "tinnox-wifi-backstop.service: not enabled"
fi
# Its driver reload (README.md 15.3).
debugfs -R "cat /usr/lib/systemd/system/tinnox-wifi-driver@.service" "$root" 2>/dev/null |
  grep -E "^(ExecStart|CapabilityBoundingSet)=" | sed "s|^|tinnox-wifi-driver@.service: |" || true
echo
# The device setup of step 14 (README.md section 18): the unit at every boot before
# NetworkManager, the supervisor and the kiosk; the environment the image talks to and the
# address it writes when /data has none; the example on the boot partition and never a
# setup file in the image itself.
echo "== device setup"
if debugfs -R "stat /etc/systemd/system/sysinit.target.wants/tinnox-setup.service" "$root" 2>/dev/null | grep -q "^Inode:"; then
  echo "tinnox-setup.service: enabled"
else
  echo "tinnox-setup.service: not enabled"
fi
debugfs -R "cat /usr/lib/systemd/system/tinnox-setup.service" "$root" 2>/dev/null |
  grep -E "^(After|Before|ExecStart|DefaultDependencies)=" | sed "s|^|tinnox-setup.service: |" || true
echo "image environment: $(debugfs -R "cat /usr/lib/tinnox/environment" "$root" 2>/dev/null || true)"
debugfs -R "cat /usr/lib/tinnox/player.conf" "$root" 2>/dev/null | grep "^TINNOX_PLAYER_URL=" |
  sed "s|^|setup default address: |" || echo "setup default address: none"
bootfiles=$(mdir -i "$image@@$(start 0)" -/ -b :: 2>/dev/null || true)
if printf "%s\n" "$bootfiles" | grep -qx "::/tinnox-setup.example.txt"; then
  echo "boot partition tinnox-setup.example.txt: present"
else
  echo "boot partition tinnox-setup.example.txt: absent"
fi
shipped=$(printf "%s\n" "$bootfiles" | grep -ix "::/tinnox-setup.txt" || true)
echo "boot partition tinnox-setup.txt: ${shipped:-none}"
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
resolver=$(debugfs -R "stat /etc/resolv.conf" "$root" 2>/dev/null)
resolver_text=$(read_root /etc/resolv.conf)
echo "/etc/resolv.conf: $(printf "%s\n" "$resolver" | sed -n "s/.*Type: *\([a-z]*\) *Mode: *\([0-7]*\).*/\1, mode \2/p" | head -n 1), owner $(printf "%s\n" "$resolver" | sed -n "s/^User: *\([0-9]*\) *Group: *\([0-9]*\).*/\1:\2/p" | head -n 1), settings: $(printf "%s\n" "$resolver_text" | grep -cvE "^(#.*)?$" || true)"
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
# What the users tinnox-supervisor and tinnox-fetcher may send (README.md 16.5, 19.2 and 19.11): the
# output chains for uid 942 and uid 943.
fw=$(debugfs -R "cat /etc/nftables.conf" "$root" 2>/dev/null | sed -e "s/#.*//" -e "s/^[[:space:]]*//" -e "s/[[:space:]]*\$//" | grep -v "^\$" || true)
fw_port=$(printf "%s\n" "$fw" | sed -n "s/^define tinnox_api_port = //p")
if printf "%s\n" "$fw" | grep -qx "meta skuid 942 jump supervisor_out" &&
  printf "%s\n" "$fw" | tr "\n" "|" | grep -qF "|chain supervisor_out {|oif lo accept|counter drop|}|"; then
  echo "firewall out for tinnox-supervisor (uid 942): loopback only; the rest dropped and counted"
else
  echo "firewall out for tinnox-supervisor (uid 942): not as reviewed"
fi
if printf "%s\n" "$fw" | grep -qx "meta skuid 943 jump fetcher_out" &&
  printf "%s\n" "$fw" | tr "\n" "|" | grep -qF "|chain fetcher_out {|udp dport 53 accept|tcp dport 53 accept|tcp dport 443 accept|tcp dport \$tinnox_api_port accept|counter drop|}|"; then
  echo "firewall out for tinnox-fetcher (uid 943): port 53, TCP 443 and the API port ${fw_port:-none}; the rest dropped and counted, the supervisor's port too"
else
  echo "firewall out for tinnox-fetcher (uid 943): not as reviewed"
fi
echo "firewall additions (/etc/tinnox/nftables.d):"
adds=$(mktemp -d)
debugfs -R "rdump /etc/tinnox $adds" "$root" > /dev/null 2>&1
find "$adds/tinnox/nftables.d" -type f 2>/dev/null | sort | while read -r f; do echo "  file ${f#"$adds"/tinnox/nftables.d/}"; done
cat "$adds"/tinnox/nftables.d/* 2>/dev/null | sed -e "s/#.*//" -e "s/^[[:space:]]*//" | grep -v "^\$" | sed "s/^/  /" || echo "  none"
rm -rf "$adds"
echo
# Web pages on screens (CMS-18, README.md section 20): what the two browsers' users may send, the
# kiosk lockdown, the kiosk browser's flags, and the web window's pieces as the image holds them.
echo "== web pages"
fw_flat=$(printf "%s\n" "$fw" | tr "\n" "|")
web_chain="|chain web_out {|oif lo counter drop|ip daddr @resolvers4 udp dport 53 accept|ip daddr @resolvers4 tcp dport 53 accept|ip6 daddr @resolvers6 udp dport 53 accept|ip6 daddr @resolvers6 tcp dport 53 accept|ip daddr @special4 counter drop|ip6 daddr @special6 counter drop|ip daddr @local4 counter drop|ip6 daddr @local6 counter drop|tcp dport 443 accept|udp dport 443 accept|counter drop|}|"
kiosk_chain="|chain kiosk_out {|oif lo tcp dport 7421 accept|oif lo counter drop|ip daddr @resolvers4 udp dport 53 accept|ip daddr @resolvers4 tcp dport 53 accept|ip6 daddr @resolvers6 udp dport 53 accept|ip6 daddr @resolvers6 tcp dport 53 accept|ip daddr @special4 counter drop|ip6 daddr @special6 counter drop|ip daddr @local4 counter drop|ip6 daddr @local6 counter drop|accept|}|"
if printf "%s\n" "$fw" | grep -qx "meta skuid 944 jump web_out" && printf "%s" "$fw_flat" | grep -qF "$web_chain"; then
  echo "firewall out for tinnox-web (uid 944): the name servers on port 53, TCP and UDP 443 to addresses neither special nor connected; loopback and the rest dropped and counted"
else
  echo "firewall out for tinnox-web (uid 944): not as reviewed"
fi
if printf "%s\n" "$fw" | grep -qx "meta skuid \"kiosk\" jump kiosk_out" && printf "%s" "$fw_flat" | grep -qF "$kiosk_chain"; then
  echo "firewall out for kiosk: loopback to port 7421 only, the name servers on port 53, anything to addresses neither special nor connected; the rest dropped and counted"
else
  echo "firewall out for kiosk: not as reviewed"
fi
for f in /usr/lib/systemd/system/tinnox-firewall-sets.service /etc/systemd/system/multi-user.target.wants/tinnox-firewall-sets.service \
         /usr/libexec/tinnox/firewall-sets /usr/lib/systemd/system/tinnox-web.service /usr/lib/systemd/system/tinnox-web-display.service \
         /usr/lib/systemd/system/tinnox-web-show.service /usr/lib/systemd/system/tinnox-web-player.service \
         /usr/lib/systemd/system/tinnox-web-request.path /usr/lib/systemd/system/tinnox-web-request.service \
         /usr/lib/systemd/system/tinnox-web-lease.service /etc/systemd/system/paths.target.wants/tinnox-web-request.path \
         /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf \
         /usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-web.conf \
         /usr/libexec/tinnox/web-window /usr/libexec/tinnox/web-output-width /usr/libexec/tinnox/web-root /usr/libexec/tinnox/web-display /usr/libexec/tinnox/web-memory \
         /usr/share/tinnox/web/policy/tinnox-web.json /var/lib/tinnox-web /usr/lib/tmpfiles.d/tinnox-web.conf \
         /etc/systemd/system/multi-user.target.wants/tinnox-web.service; do
  if debugfs -R "stat $f" "$root" 2>/dev/null | grep -q "^Inode:"; then echo "present  $f"; else echo "absent   $f"; fi
done
echo "user tinnox-web: $(debugfs -R "cat /etc/passwd" "$root" 2>/dev/null | awk -F: "\$1 == \"tinnox-web\" { print \"uid \" \$3 \", gid \" \$4 \", home \" \$6 \", shell \" \$7 }" | grep . || echo none)"
# An image without window mode (web_window: n, a touch image) has none of these files. With its
# unit there, a file that is missing ends the inspection.
if debugfs -R "stat /usr/lib/systemd/system/tinnox-web.service" "$root" 2>/dev/null | grep -q "^Inode:"; then
debugfs -R "cat /usr/lib/systemd/system/tinnox-web.service" "$root" 2>/dev/null |
  grep -E "^(User|BindsTo|KillSignal|KillMode|TimeoutStopSec|SuccessExitStatus|OOMPolicy|TemporaryFileSystem|PrivateTmp|PrivateIPC|RemoveIPC|IPAddressDeny|SocketBindDeny|RestrictAddressFamilies|MemoryMax|CPUQuota|TasksMax|OOMScoreAdjust|PrivateDevices|ProtectSystem|InaccessiblePaths|ProtectProc|BindReadOnlyPaths|StartLimitIntervalSec|ExecStart[A-Za-z]*|ExecStopPost|Environment)=" |
  sed "s|^|tinnox-web.service: |"
for f in tinnox-web-request.service tinnox-web-lease.service tinnox-web-display.service tinnox-web-show.service tinnox-web-player.service; do
  debugfs -R "cat /usr/lib/systemd/system/$f" "$root" 2>/dev/null |
    grep -E "^(User|BindsTo|StopWhenUnneeded|StartLimitIntervalSec|Exec[A-Za-z]*)=" | sed "s|^|$f: |"
done
debugfs -R "cat /usr/lib/systemd/system/tinnox-web-request.path" "$root" 2>/dev/null | grep -E "^(PathExists|Unit)=" | sed "s|^|tinnox-web-request.path: |"
debugfs -R "cat /usr/lib/tmpfiles.d/tinnox-web.conf" "$root" 2>/dev/null | grep -E "^[^#]" | sed "s|^|tmpfiles.d/tinnox-web.conf: |"
debugfs -R "cat /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf" "$root" 2>/dev/null |
  grep -E "^[A-Za-z]+=" | sed "s|^|tinnox-supervisor.service.d/50-tinnox-web.conf: |"
debugfs -R "cat /usr/share/tinnox/web/policy/tinnox-web.json" "$root" 2>/dev/null | python3 "$here/inspect-policy.py" |
  grep -E "^(Chromium policy|policy (URLBlocklist|URLAllowlist|VideoCaptureAllowed|AudioCaptureAllowed|ScreenCaptureAllowed|DefaultWebUsbGuardSetting|DefaultWebHidGuardSetting|DefaultSerialGuardSetting|DefaultWebBluetoothGuardSetting))" |
  sed "s|^|web window, |" || echo "web window, Chromium policy: none"
else
  echo "web window, Chromium policy: none"
fi
echo "labwc rule for the restricted socket: $(debugfs -R "cat /usr/share/tinnox/labwc/rc.xml" "$root" 2>/dev/null | grep -F "sandboxEngine=" | sed "s/^[[:space:]]*//" | grep . || echo none)"
masks=$(mktemp -d)
debugfs -R "rdump /etc/systemd/system $masks" "$root" > /dev/null 2>&1
if [ "$(readlink "$masks/system/user@$kiosk_uid.service" 2>/dev/null)" = /dev/null ]; then
  echo "kiosk user's service manager (user@kiosk.service): masked"
else
  echo "kiosk user's service manager (user@kiosk.service): not masked"
fi
rm -rf "$masks"
echo "kiosk home: $(printf "%s\n" "$fstab" | awk "\$1 == \"/data/kiosk\" && \$2 == \"/data/kiosk\" { print \$4 }" | grep . || echo "no mount of its own")"
for flag in --mute-audio --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows; do
  if debugfs -R "cat /usr/libexec/tinnox/kiosk-browser" "$root" 2>/dev/null | grep -qxF -- "  $flag \\"; then
    echo "kiosk-browser flag: $flag"
  else
    echo "kiosk-browser flag: no $flag"
  fi
done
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
echo
# What a Pi 5 starts from, on the boot partition as written (recipe/hooks/postbuild60-check-pi5 and
# preimage91-check-configtxt look before the image is made): the device trees and overlays are the
# kernel package's, the VideoCore files are the ones the root has, and beside these there are the six
# files named here and no other.
echo "== boot partition"
boot_files=$(mktemp -d)
mkdir "$boot_files/boot"
mcopy -s -n -i "$image@@$(start 0)" "::*" "$boot_files/boot/"
debugfs -R "rdump /usr/lib/modules/${releases% }/dtb $boot_files" "$root" > /dev/null 2>&1
list_root /usr/lib/raspi-firmware > "$boot_files/raspi-firmware"
python3 -I - "$boot_files" << "EOF"
import os, re, sys

top = sys.argv[1]

def tree(folder):
    files = {}
    for at, _, names in os.walk(folder):
        for name in names:
            with open(os.path.join(at, name), "rb") as file:
                files[os.path.relpath(file.name, folder)] = file.read()
    return files

def videocore(names):
    return {name for name in names if re.fullmatch(r"start.*\.elf|fixup.*\.dat|bootcode\.bin", name)}

boot = tree(top + "/boot")
kernel = {name.removeprefix("broadcom/"): data for name, data in tree(top + "/dtb").items()}
wanted = {name for name in kernel if name.startswith(("bcm2712", "overlays/"))}
wanted |= {"kernel_2712.img", "initramfs_2712", "cmdline.txt", "config.txt", "LICENCE.broadcom", "tinnox-setup.example.txt"}
with open(top + "/raspi-firmware") as names:
    wanted |= videocore(names.read().split())
wrong = ["no " + name for name in sorted(wanted - boot.keys())]
wrong += [name + " is neither's" for name in sorted(boot.keys() - wanted - kernel.keys())]
wrong += [name + " is another file" for name in sorted(boot.keys() & kernel.keys()) if boot[name] != kernel[name]]
if not kernel:
    wrong.append("the root has no device trees")
given = "as the kernel package and the recipe give them"
print("boot partition files: %d, %s" % (len(boot), "not %s: %s" % (given, ", ".join(wrong)) if wrong else given))
print("VideoCore boot firmware on the boot partition: %d files" % len(videocore(boot)))
EOF
# config.txt without its comments and empty lines, as preimage91-check-configtxt and ci.sh take them.
config=$(grep -vE "^(#|[[:space:]]*$)" "$boot_files/boot/config.txt" || true)
echo "config.txt reviewed lines: $(printf "%s\n" "$config" | grep -c .), SHA-256 $(printf "%s\n" "$config" | sha256sum | cut -d" " -f1)"
rm -rf "$boot_files"
echo
# What late/customize90-image-record wrote into the image: the kernel and the initramfs the firmware
# loads, against this image's boot partition; the trim layers of the build; and what a hook deleted
# after the packages were installed.
echo "== image record"
recorded=$(read_root /usr/share/tinnox/image/boot.sha256)
found=$(for f in kernel_2712.img initramfs_2712; do
  echo "$(mtype -i "$image@@$(start 0)" "::$f" | sha256sum | cut -d" " -f1)  $f"
done)
if [ "$found" = "$recorded" ]; then
  echo "boot partition kernel and initramfs: as recorded on the root file system (SHA-256)"
else
  echo "boot partition kernel and initramfs: not as recorded on the root file system"
fi
trims=$(read_root /usr/share/tinnox/image/trims | tr "\n" " ")
echo "trims in force: $(printf "%s" "${trims:-none}" | sed "s/ $//")"
removed=$(read_root /usr/share/tinnox/image/removed-paths)
if [ -n "$removed" ]; then
  printf "%s\n" "$removed" | awk -F "\t" '{ print "removed after installation: " $1 " (" $2 ", " $3 ")" }'
else
  echo "removed after installation: none"
fi
