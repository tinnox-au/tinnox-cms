#!/bin/bash
# The work of test-boot.sh, inside the tests container (Dockerfile.tests): as the calling
# user, with no capability, no network and no mount. It takes the built image apart as plain
# files, puts a copy of its disk into a second initramfs archive behind the image's own, boots
# the image's own kernel on that in QEMU, and judges what the probe (probe.sh) reports.
#
#   in-container.sh <name> <field|test> <auto|rebuild> <on|off> <grow-to size or ->
#
# /img is out/<name> (read-only), /harness this directory (read-only), /results the one place
# it may write: <prefix>.serial.log (all the guest printed), <prefix>.report.txt (the probe's
# lines) and <prefix>.tests.txt (one verdict line per expected line, "ok    ..." or
# "FAIL  ...", and a "note  ..." line for a repeated boot), where <prefix> is "boot", or
# "boot-overlay-off" with the overlay off.
#
# The disk is in the guest's RAM: the kernel unpacks the second archive into its first root
# file system, and a script of ours in the initramfs (local-top) attaches the file as a loop
# device with partitions before the image's own scripts look for the root. So the image's
# initramfs, its overlayroot, its fstab and every unit run as on a card; only the block device
# under them is not a card. Two ways to make that disk:
#   as built   the image file itself, byte for byte but for the planted setup file. A cpio
#              member holds less than 4 GiB, so only an image under that.
#   rebuilt    the root file system shrunk (resize2fs -M), the boot volume made again with
#              the same files, the data file system as built, in a new table with the image's
#              disk signature. For an image of 4 GiB or more, and when asked for.
# Extended (--grow-to, and by 512 MiB whenever the disk is as built), the file is made longer
# in the guest before it is attached, sparsely, as a larger card would be: the first boot must
# then grow the data partition and its file system to the new end.
set -euo pipefail
umask 022
export HOME=/tmp MTOOLS_SKIP_CHECK=1

[ $# -eq 5 ] || { echo "usage: in-container.sh <name> <field|test> <auto|rebuild> <on|off> <grow-to|->" >&2; exit 64; }
name=$1 variant=$2 disk_mode=$3 overlay=$4 grow_to=$5
image=/img/tinnox-player-$name.img
harness=/harness
results=/results
prefix=boot
[ "$overlay" = on ] || prefix=boot-overlay-off
# A touch kiosk's image (build.sh names it <variant>-touch or -touch-bench) has no web window:
# its lines are expected-touch.txt's, every other image's expected-web.txt's.
case $name in
  *-touch | *-touch-*) kind='touch' ;;
  *) kind=web ;;
esac
tests=$results/$prefix.tests.txt
mib=1048576
# The guest's memory beyond what the disk holds, in MiB: the system, the overlay's upper
# layer and, while the kernel unpacks, the compressed archive beside its content.
headroom=2560
# The limit of one boot, in seconds, and inside it the probe's two. The probe (probe.sh)
# stops waiting for the boot and for the supervisor when the kernel has run $wait_until s.
# Then it settles for 15 s, takes the facts (20 s, on a busy host 100) and prints them. Three of
# its commands wait for the D-Bus daemon and have 30 s each, so in the worst boot it is done
# about 700 s after the kernel started (the network it makes, its part 13, takes 87 s at most,
# and only where that daemon answered). Its unit (below) ends it $probe_max s after the unit's own
# start, which is with systemd's first units, 15 s after the kernel or later: a probe that hangs
# is ended, and the machine with it, inside QEMU's limit.
limit=900
wait_until=480
probe_max=720
# What the planted tinnox-setup.txt holds: made-up values, as an installer would write them.
setup_name=boot-test-screen
setup_zone=Australia/Perth
setup_ssid=tinnox-boot-test
setup_password=made-up-for-the-boot-test

fail() {
  echo "test-boot.sh: $*" >&2
  exit 1
}
note() { # a line for the person and for the notes of the run
  echo "test-boot.sh: $*"
  echo "note  $*" >> "$tests"
}

[ -f "$image" ] || fail "no $image"
: > "$tests"
work=$(mktemp -d /tmp/boot.XXXXXX)
cd "$work"

# The partition table: one MBR, boot (FAT), root and data (Linux), as genimage.cfg.in makes it.
table=$(sfdisk --json "$image") || fail "sfdisk cannot read the partition table of $image"
field() { # field <partition 0..2> <start|size|type>, or field id
  printf '%s' "$table" | python3 -c '
import json, sys
t = json.load(sys.stdin)["partitiontable"]
a = sys.argv[1:]
if a == ["id"]: print(t["id"])
elif a == ["label"]: print(t["label"])
elif a == ["count"]: print(len(t["partitions"]))
else: print(t["partitions"][int(a[0])][a[1]])' "$@"
}
if [ "$(field label)" != dos ] || [ "$(field count)" != 3 ] || [ "$(field 0 type)" != c ] ||
  [ "$(field 1 type)" != 83 ] || [ "$(field 2 type)" != 83 ]; then
  fail "$image does not have the three partitions this test knows (FAT, Linux, Linux in an MBR)"
fi
signature=$(field id)
boot_start=$(field 0 start)
root_start=$(field 1 start) root_size=$(field 1 size)
data_start=$(field 2 start) data_size=$(field 2 size)
image_bytes=$(stat -c %s "$image")

# The image's own kernel, initramfs and command line, from its boot partition.
mcopy -i "$image@@$((boot_start * 512))" ::kernel_2712.img ::initramfs_2712 ::cmdline.txt . ||
  fail "the boot partition of $image lacks kernel_2712.img, initramfs_2712 or cmdline.txt"
gzip -dc kernel_2712.img > Image || fail "kernel_2712.img is not a gzip file"

# The command line is the image's. Only the console words change (the Pi's serial0 and tty1
# for QEMU's serial port), and with --overlay-off the one word README.md 16.10 tells a person
# to change by hand.
cmdline=''
overlay_words=0
set -f # the words are not file name patterns
for word in $(tr -d '\r\n' < cmdline.txt); do
  case $word in
    console=*) continue ;;
    overlayroot=*)
      overlay_words=$((overlay_words + 1))
      [ "$overlay" = on ] || word=overlayroot=disabled
      ;;
  esac
  cmdline="$cmdline $word"
done
set +f
cmdline="console=ttyAMA0,115200$cmdline"
if [ "$overlay" = off ] && [ "$overlay_words" != 1 ]; then
  fail "cmdline.txt has $overlay_words overlayroot= words; --overlay-off replaces exactly one"
fi

# Which disk.
case $disk_mode in
  rebuild) rebuilt=yes ;;
  auto)
    rebuilt=no
    if [ "$image_bytes" -ge $((4096 * mib)) ]; then
      rebuilt=yes
      echo "test-boot.sh: the image is $((image_bytes / mib)) MiB, and a cpio member holds less than 4096: the disk is rebuilt"
    fi
    ;;
  *) fail "the disk mode is auto or rebuild, not $disk_mode" ;;
esac

mkdir -p archive/scripts/local-top archive/test-boot
disk=archive/disk.img
if [ "$rebuilt" = no ]; then
  mode_line='the disk as built'
  cp --sparse=always "$image" "$disk"
else
  mode_line='a rebuilt disk (the root file system shrunk, the boot volume made again)'
  dd if="$image" of=root.ext4 bs=1M iflag=skip_bytes,count_bytes skip=$((root_start * 512)) count=$((root_size * 512)) conv=sparse status=none
  dd if="$image" of=data.ext4 bs=1M iflag=skip_bytes,count_bytes skip=$((data_start * 512)) count=$((data_size * 512)) conv=sparse status=none
  # resize2fs wants a checked file system; a built image's is clean (status 0).
  e2fsck -fn root.ext4 > e2fsck.log 2>&1 || fail "the root file system of $image is not clean: $(tail -n 3 e2fsck.log | tr '\n' ' ')"
  resize2fs -M root.ext4 > resize2fs.log 2>&1 || fail "resize2fs -M failed on the root file system: $(tail -n 3 resize2fs.log | tr '\n' ' ')"
  e2fsck -fn root.ext4 > e2fsck.log 2>&1 || fail "the shrunk root file system is not clean: $(tail -n 3 e2fsck.log | tr '\n' ' ')"
  # The boot volume again, FAT32 as built, with room for its files and a quarter more.
  mkdir bootfiles
  mcopy -s -n -Q -i "$image@@$((boot_start * 512))" '::*' bootfiles/
  boot_mib=$(($(du -s -B "$mib" bootfiles | cut -f1) * 5 / 4 + 40))
  truncate -s "${boot_mib}M" boot.vfat
  mkfs.vfat -F 32 -n BOOT boot.vfat > /dev/null
  mcopy -s -Q -i boot.vfat bootfiles/* ::
  # The new table, with the image's signature (the command line and fstab name partitions by
  # it) and genimage's 8 MiB alignment.
  align=16384
  up() { echo $((($1 + align - 1) / align * align)); }
  new_boot_start=$align
  new_boot_size=$((boot_mib * 2048))
  new_root_size=$(($(stat -c %s root.ext4) / 512))
  new_root_start=$(up $((new_boot_start + new_boot_size)))
  new_data_start=$(up $((new_root_start + new_root_size)))
  truncate -s $(((new_data_start + data_size) * 512)) "$disk"
  printf 'label: dos\nlabel-id: %s\nstart=%s,size=%s,type=c,bootable\nstart=%s,size=%s,type=83\nstart=%s,size=%s,type=83\n' \
    "$signature" "$new_boot_start" "$new_boot_size" "$new_root_start" "$new_root_size" "$new_data_start" "$data_size" |
    sfdisk --quiet "$disk"
  dd if=boot.vfat of="$disk" bs=1M oflag=seek_bytes seek=$((new_boot_start * 512)) conv=notrunc,sparse status=none
  dd if=root.ext4 of="$disk" bs=1M oflag=seek_bytes seek=$((new_root_start * 512)) conv=notrunc,sparse status=none
  dd if=data.ext4 of="$disk" bs=1M oflag=seek_bytes seek=$((new_data_start * 512)) conv=notrunc,sparse status=none
  rm -rf root.ext4 data.ext4 boot.vfat bootfiles
  boot_start=$new_boot_start
  data_start=$new_data_start
fi
disk_bytes=$(stat -c %s "$disk")
[ "$disk_bytes" -lt $((4096 * mib)) ] || fail "the disk is $((disk_bytes / mib)) MiB, and a cpio member holds less than 4096"

# The setup file, as an installer writes it on the BOOT volume.
printf 'TINNOX_DEVICE_NAME=%s\r\nTINNOX_TIMEZONE=%s\r\nWIFI_SSID=%s\r\nWIFI_PASSWORD=%s\r\n' \
  "$setup_name" "$setup_zone" "$setup_ssid" "$setup_password" > tinnox-setup.txt
mcopy -i "$disk@@$((boot_start * 512))" tinnox-setup.txt ::tinnox-setup.txt

# The card the guest sees: the disk, or the disk made longer.
grown_bytes=$disk_bytes
if [ "$grow_to" != - ]; then
  grown_bytes=$(numfmt --from=iec "$grow_to")
  [ "$grown_bytes" -ge $((disk_bytes + 8 * mib)) ] ||
    fail "--grow-to $grow_to is not above the disk's $((disk_bytes / mib)) MiB by 8 MiB or more"
elif [ "$rebuilt" = no ]; then
  grown_bytes=$((disk_bytes + 512 * mib))
fi
grown_bytes=$((grown_bytes / 512 * 512))
grown_sectors=$((grown_bytes / 512))

# The guest's memory: what the disk holds (the kernel writes every byte of the file into RAM,
# holes too), what a growth writes (the inode table and bitmaps of each new block group,
# about 1.1 MiB for each GiB of the grown disk), and the headroom.
growth=0
grown_mib=$((grown_bytes / mib))
[ "$grown_bytes" -eq "$disk_bytes" ] || growth=$((grown_mib * 11 / 10240 + 1))
memory=$(((disk_bytes + mib - 1) / mib + growth + headroom))
available=$(($(sed -n 's/^MemAvailable: *\([0-9]*\) kB/\1/p' /proc/meminfo) / 1024))
[ "$available" -ge $((memory + 512)) ] ||
  fail "the guest needs $memory MiB of memory (the disk's $((disk_bytes / mib)) MiB are held in RAM) and 512 MiB for QEMU, and only $available MiB are available here; give Docker more memory or stop what uses it"

# Our script in the initramfs. The image's initramfs has no local-top script of its own
# today; if it gets one, ours runs first and its ORDER file follows.
status=0
python3 "$harness/initramfs-member.py" initramfs_2712 scripts/local-top/ORDER > local-top.order || status=$?
case $status in
  0) ;;
  3)
    python3 "$harness/initramfs-member.py" initramfs_2712 --names > initramfs.names || fail "cannot read the image's initramfs_2712"
    if grep -q '^scripts/local-top/.' initramfs.names; then
      fail "the image's initramfs has local-top scripts and no ORDER file; this test cannot place its own"
    fi
    ;;
  *) fail "cannot read the image's initramfs_2712" ;;
esac
{
  # shellcheck disable=SC2016  # the text of the ORDER file, read by the initramfs
  echo '/scripts/local-top/test-boot-disk "$@"'
  # shellcheck disable=SC2016
  echo '[ -e /conf/param.conf ] && . /conf/param.conf'
  cat local-top.order
} > archive/scripts/local-top/ORDER
cat > archive/scripts/local-top/test-boot-disk << SCRIPT
#!/bin/sh
# test-boot.sh: the disk is the file /disk.img of this initramfs. Made as long as the card it
# stands for (sparsely), attached as a loop device with its partitions, and the probe's unit
# left in /run, which the initramfs hands to the real root.
case \${1:-} in prereqs) exit 0 ;; esac
echo "test-boot: attaching the disk held in RAM"
if [ $grown_bytes -gt $disk_bytes ]; then
	busybox dd if=/dev/null of=/disk.img bs=512 seek=$grown_sectors 2> /dev/null || echo "test-boot: cannot make the disk longer"
fi
losetup -P /dev/loop0 /disk.img || busybox losetup -P /dev/loop0 /disk.img || echo "test-boot: cannot attach the disk"
mkdir -p /run/test-boot /run/systemd/system/graphical.target.wants
cp /test-boot/probe.sh /test-boot/params /run/test-boot/
cp /test-boot/test-boot-probe.service /run/systemd/system/
ln -s ../test-boot-probe.service /run/systemd/system/graphical.target.wants/test-boot-probe.service
SCRIPT
chmod 755 archive/scripts/local-top/test-boot-disk
# The probe's unit. graphical.target wants it, and no target orders it: it starts with the
# first units of the boot and waits for the boot's end itself, so a boot that hangs or falls
# into emergency mode is still reported, as it stands when the probe's wait ends. (Ordered
# after the last target, it would never start in such a boot.) When the probe ends, or after
# $probe_max s without an end, the machine powers off, which ends QEMU.
cat > archive/test-boot/test-boot-probe.service << UNIT
[Unit]
Description=test-boot.sh: report the state of this boot on the serial port, then power off
DefaultDependencies=no

[Service]
Type=exec
ExecStart=/bin/bash /run/test-boot/probe.sh
StandardOutput=null
StandardError=journal
RuntimeMaxSec=$probe_max
ExecStopPost=/usr/bin/systemctl poweroff --force --force
UNIT
cp "$harness/probe.sh" archive/test-boot/probe.sh
printf 'mode=%q\nsetup_name=%q\nsetup_zone=%q\nsetup_ssid=%q\nwait_until=%q\n' "$mode_line" "$setup_name" "$setup_zone" "$setup_ssid" "$wait_until" > archive/test-boot/params

# The second archive behind the image's own initramfs. Everything in it is root's.
(cd archive && find . -mindepth 1 -print0 | cpio --null --create --format=newc --quiet --owner=0:0 | zstd -1 -T0 --quiet > ../second.zst)
cp initramfs_2712 initramfs
while [ $(($(stat -c %s initramfs) % 512)) -ne 0 ]; do printf '\0' >> initramfs; done
cat second.zst >> initramfs
rm -rf archive second.zst

# What this run adds to the expected lines: they depend on the disk it made.
# growpart keeps the disk's last 33 sectors free when it grows a partition (room for the
# second header of a GPT, should the table ever be converted), so that is where "the end" is.
grown=no
[ "$grown_bytes" -eq "$disk_bytes" ] || grown=yes
{
  echo "mode: $mode_line"
  if [ "$grown" = yes ]; then
    echo "disk: $grown_sectors sectors; the data partition from $data_start, $((grown_sectors - 33 - data_start)) sectors"
    echo "data file system: $(((grown_sectors - 33 - data_start) / 8)) blocks of 4096 bytes"
    echo "grow: grow-data-partition: partition 3 now reaches the end of the disk"
  else
    echo "disk: $grown_sectors sectors; the data partition from $data_start, $data_size sectors"
    echo "data file system: $((data_size / 8)) blocks of 4096 bytes"
    echo "grow: grow-data-partition: partition 3 already reaches the end of the disk"
  fi
} > expected-run.txt

echo "test-boot.sh: $name: $mode_line; the disk is $((disk_bytes / mib)) MiB$([ "$grown" = no ] || echo ", made $((grown_bytes / mib)) MiB in the guest"); the guest has $memory MiB; the overlay is $overlay"
echo "test-boot.sh: kernel command line: $cmdline"

# One boot: 0 with a complete report in report.txt, 1 with $why set.
why=''
boot() {
  local log=$results/$prefix.serial.log started status=0
  : > "$log"
  started=$(date +%s)
  timeout --kill-after=10 "$limit" qemu-system-aarch64 -M virt,gic-version=3 -cpu max -smp 4 -m "$memory" \
    -nographic -monitor none -no-reboot -nic none -kernel Image -initrd initramfs \
    -serial "file:$log" -append "$cmdline" > qemu.log 2>&1 || status=$?
  echo "test-boot.sh: QEMU ran $(($(date +%s) - started)) s and ended with status $status"
  # The report: the lines between the two markers, as the probe hashed them.
  tr -d '\r' < "$log" | awk '/^TINNOX-BOOT-REPORT-BEGIN$/ {on = 1; text = ""; next}
    /^TINNOX-BOOT-REPORT-END / {if (on) {whole = text; last = $0}; on = 0; next}
    on {text = text $0 "\n"}
    END {if (last != "") {printf "%s", whole > "report.txt"; print last > "report.end"}}'
  case $status in
    0) ;;
    124 | 137) why="QEMU did not end within $limit s"; return 1 ;;
    *) why="QEMU ended with status $status: $(tail -n 2 qemu.log | tr '\n' ' ')"; return 1 ;;
  esac
  # The guest's own words go to the terminal alone: $why becomes a note in $tests, which a pull
  # request keeps, and nothing of the guest's log belongs there but what the probe reported.
  [ -f report.txt ] && [ -f report.end ] || {
    echo "test-boot.sh: no report; the last line of the guest's log: $(tail -n 1 "$log" | tr -d '\r' | cut -c1-160)"
    why='the guest ended without a report'
    return 1
  }
  [ "$(cat report.end)" = "TINNOX-BOOT-REPORT-END lines=$(wc -l < report.txt) sha256=$(sha256sum < report.txt | cut -d' ' -f1)" ] ||
    { why="the report did not arrive as the probe wrote it (its line count or SHA-256 differs)"; return 1; }
}

# A run with no complete report is repeated, once, and said. A complete report is judged
# once: an assertion that differs fails the test, with no second boot.
attempt=1
until boot; do
  note "boot $attempt gave no complete report: $why"
  cp "$results/$prefix.serial.log" "$results/$prefix.serial-$attempt.log"
  [ "$attempt" -lt 2 ] || {
    echo "FAIL  no complete report in two boots" >> "$tests"
    fail "$name: no complete report in two boots; see out/tests/$name/$prefix.serial-1.log and $prefix.serial-2.log"
  }
  rm -f report.txt report.end
  attempt=$((attempt + 1))
  note "booting again, once"
done
cp report.txt "$results/$prefix.report.txt"

status=0
bash "$harness/judge.sh" "$results/$prefix.report.txt" "$overlay" "$harness/expected-common.txt" \
  "$harness/expected-$variant.txt" "$harness/expected-$kind.txt" expected-run.txt >> "$tests" || status=$?
grep '^FAIL ' "$tests" || true
if [ "$status" = 0 ]; then
  echo "test-boot.sh: $name: passed ($(grep -c '^ok ' "$tests") lines as expected; out/tests/$name/$prefix.tests.txt)"
else
  echo "test-boot.sh: $name: FAILED ($(grep -c '^FAIL ' "$tests") lines; the report is out/tests/$name/$prefix.report.txt, the guest's log $prefix.serial.log)" >&2
fi
exit "$status"
