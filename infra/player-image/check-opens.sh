#!/usr/bin/env bash
# Compares the libraries that a finished image's Chromium opens by name, and those in its folder, with
# their reviewed classes: section [chromium-opens] of recipe/policy/runtime-needs.list. ci.sh runs it
# for every image it builds.
#
#   infra/player-image/check-opens.sh [--notice] <build> <chromium-opens.actual>
#
# <build> is a directory of out/, held to the lines of its variant. The file is what
# recipe/hooks/preimage80-record-contents wrote: `there <name>` or `absent <name>` a line. The build
# itself refuses an image that lacks a required or a present one; this sees the rest: a name that has
# no line, a name Chromium no longer has, and an absent one that turned up.
#
# A difference is exit status 1, with both lists. With --notice it is a warning for GitHub's log and
# exit status 0: only for a pull request that does not touch the image (ci.sh, TINNOX_PACKAGE_NAMES).
# Runs on macOS's own bash 3.2.
set -euo pipefail

notice=no
[ "${1:-}" != --notice ] || { notice=yes; shift; }
[ $# -eq 2 ] || { echo "usage: check-opens.sh [--notice] <build> <chromium-opens.actual>" >&2; exit 64; }
here=$(cd "$(dirname "$0")" && pwd)
build=$1
actual=$2

fail() {
  echo "Chromium's libraries: $build: $*" >&2
  exit 1
}
case $build in
  field | field-touch) variant=field ;;
  test | test-touch | test-touch-bench) variant='test' ;;
  *) fail "unknown build: not a directory of out/ that recipe/policy is for" ;;
esac
list=recipe/policy/runtime-needs.list
[ -s "$actual" ] || fail "no record of what Chromium opens: $actual"

export LC_ALL=C
reviewed=$(awk -v variant="$variant" '
  /^\[/ { section = $1; next }
  section == "[chromium-opens]" && ($1 == "both" || $1 == variant) { print ($2 == "absent" ? "absent" : "there"), $3 }
' "$here/$list" | sort)
[ -n "$reviewed" ] || fail "$list has no lines for it in [chromium-opens]"
listed() { tr '\n' ',' | sed -e 's/,$//' -e 's/,/, /g'; }
more=$(sort "$actual" | comm -13 <(printf '%s\n' "$reviewed") - | listed)
less=$(sort "$actual" | comm -23 <(printf '%s\n' "$reviewed") - | listed)
if [ -z "$more$less" ]; then
  echo "Chromium's libraries: $build: as $list ($(grep -c . "$actual") names)"
  exit 0
fi
difference="on the image, not in $list: ${more:-none}; in $list, not so on the image: ${less:-none}"
if [ "$notice" = yes ]; then
  echo "::warning title=Library names of Chromium in the $build image::$difference"
  exit 0
fi
echo "Chromium's libraries: $build: if the change is meant: give each name its class in [chromium-opens] (the owner approves it: recipe/policy/README)" >&2
fail "$difference"
