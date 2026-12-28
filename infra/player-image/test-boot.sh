#!/usr/bin/env bash
# Boots a built image's own kernel, initramfs and system in QEMU and holds what it finds to
# exact expected lines (boot/expected-*.txt): the kernel and its 16 KiB pages, the read-only
# root under its overlay and that a write lands in RAM, the mounts, the units and that none
# failed, the firewall as the image's own modules hold it, what listens, the sysctls, the
# sandboxes as numbers, that systemd's socket bind filter (libbpf) has an effect, that a
# planted tinnox-setup.txt was applied, the locale, and that the boot logged no warning
# nobody listed. It is the one automated proof of the two controls that fail open (the
# overlay falls back to a writable root, the bind filter to a warning).
#
#   infra/player-image/test-boot.sh <name> [--rebuild] [--overlay-off] [--grow-to <size>]
#
# <name> is a directory of out/ that build.sh left: field, test, test-touch-bench and the
# like; the image is out/<name>/tinnox-player-<name>.img. It is read, never written.
#   --rebuild      boot a rebuilt disk (the root file system shrunk, the boot volume made
#                  again) and not the image file as built. An image of 4 GiB or more is always
#                  rebuilt: the disk is held in the guest's RAM as one file of an initramfs
#                  archive, which holds less than that.
#   --overlay-off  boot with overlayroot=disabled, the documented way back to a writable root
#                  (README.md 16.10), and require that the normal expected lines fail there
#                  on the overlay's lines and on nothing else. This is the fallback proven,
#                  and the test's own negative: it must not pass with the overlay off.
#   --grow-to <size>  the card the guest sees, as 16G or 4096M: the disk made that long
#                  before the boot, so the first boot must grow the data partition and its
#                  file system to the end. The disk as built is made 512 MiB longer without
#                  this; a rebuilt disk is not grown unless it is given.
#
# The result is the exit status (0 passed) and three files in out/tests/<name>/, which the
# test makes (mode 0700) and of which it first removes its own: boot.tests.txt (one verdict
# line per expected line, and a note for a repeated boot), boot.report.txt (what the probe
# reported) and boot.serial.log (everything the guest printed); boot-overlay-off.* with
# --overlay-off. A boot that ends with no complete report (QEMU's time limit of 15 minutes, a
# crash) is repeated once and said; a complete report is judged once, and an expected line
# that differs fails the test with no second boot. A boot that hangs is such a report: after
# eight minutes the probe reports it as it stands, and its "system state:" line is red.
#
# What it does not show: the EEPROM bootloader and the firmware reading the boot partition,
# the display, vc4 and v3d, video decode, the Wi-Fi driver and its firmware, the SD host and
# real cards, the hardware watchdog, and timing; QEMU's machine is "virt", not a Pi, with no
# network device. With a rebuilt disk also: the partitions and the boot volume as built, and
# (without --grow-to) the first boot's growth. The kiosk is not shown at all: there is no
# display, and the compositor restarts in a loop, as it must.
#
# Needs Docker, and memory free in it for the guest: the disk's length and 2560 MiB (5768 MiB
# for today's field image, whose rebuilt disk is 3208 MiB), and 512 MiB for QEMU; it refuses
# to start with less. It runs the container of Dockerfile.tests as the calling user, with no
# network, no capability and out/<name> read-only. Runs on macOS's own bash 3.2. About a
# minute and a half on an Apple silicon Mac, of which QEMU (emulated, no KVM) is about one.
set -euo pipefail

usage() { # the comment at the top of this file, up to its first line that is not a comment
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

here=$(cd "$(dirname "$0")" && pwd)
name=${1:-}
case $name in
  field | field-* | test | test-*) ;;
  *) usage ;;
esac
printf '%s' "$name" | grep -Eq '^[a-z][a-z0-9-]*$' || usage
variant=${name%%-*}
shift
disk=auto overlay=on grow=-
while [ $# -gt 0 ]; do
  case $1 in
    --rebuild) disk=rebuild ;;
    --overlay-off) overlay=off ;;
    --grow-to)
      [ $# -ge 2 ] || usage
      grow=$2
      printf '%s' "$grow" | grep -Eq '^[1-9][0-9]*[MG]$' || {
        echo "test-boot.sh: --grow-to takes a size such as 16G or 4096M" >&2
        exit 64
      }
      shift
      ;;
    *) usage ;;
  esac
  shift
done

image=$here/out/$name/tinnox-player-$name.img
[ -f "$image" ] || {
  echo "test-boot.sh: no $image; build it first (build.sh)" >&2
  exit 1
}

# The results: a directory of the caller's own, and this test's earlier files gone from it,
# so that what is there afterwards is this run's.
results=$here/out/tests/$name
prefix=boot
[ "$overlay" = on ] || prefix=boot-overlay-off
mkdir -p "$results"
chmod 700 "$results"
rm -f "$results/$prefix.tests.txt" "$results/$prefix.report.txt" "$results/$prefix".serial*.log

# The tests container, from the base the builder has: the two files name it by the same
# digest, or this does not run.
base() { sed -n 's/^FROM  *\([^ ]*@sha256:[0-9a-f]\{64\}\).*$/\1/p' "$1"; }
if [ -z "$(base "$here/Dockerfile")" ] || [ "$(base "$here/Dockerfile.tests")" != "$(base "$here/Dockerfile")" ]; then
  echo "test-boot.sh: Dockerfile.tests and Dockerfile do not start FROM the same image and digest; make the two lines the same" >&2
  exit 1
fi
tests_image=tinnox-player-image-tests
# The id that `docker build` prints is run, not the name, which another checkout can give to its
# own tests container at any moment (build.sh says more).
tests_image=$(BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker build --quiet --tag "$tests_image" - < "$here/Dockerfile.tests")

# The container runs behind this script, which waits for it: bash acts on a signal at once
# while it waits, and only after a foreground command has ended. So Ctrl+C or a kill removes
# the container, and QEMU with it, now.
container="tinnox-player-image-boot-$name-$$"
trap 'docker rm -f "$container" > /dev/null 2>&1 || true' EXIT
trap 'echo "test-boot.sh: interrupted" >&2; exit 130' INT
trap 'exit 143' TERM
docker run --rm --init --name "$container" --network none --cap-drop ALL \
  --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
  --volume "$here/out/$name:/img:ro" --volume "$here/boot:/harness:ro" \
  --volume "$results:/results" \
  "$tests_image" bash /harness/in-container.sh "$name" "$variant" "$disk" "$overlay" "$grow" &
wait $!
