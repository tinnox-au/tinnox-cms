#!/usr/bin/env bash
# Compares the packages of a finished player image with the reviewed names in recipe/policy
# (packages-field.names, packages-test.names). ci.sh runs it for every image it builds.
#
#   infra/player-image/check-names.sh [--notice] <build> <manifest> <inspection.txt>
#
# <build> is a directory of out/: field and field-touch are held to the field list, test, test-touch
# and test-touch-bench to the test list. The manifest is `<name><tab><version>` a line; versions are
# not compared, and the kernel's release (`kernel release:` in the inspection) is <abi> in the names.
#
# A name more or a name less is exit status 1, with both lists and the command that takes the image's
# names over. With --notice it is a warning for GitHub's log and exit status 0: only for a pull
# request that does not touch the image (ci.sh, TINNOX_PACKAGE_NAMES).
# Runs on macOS's own bash 3.2.
set -euo pipefail

notice=no
[ "${1:-}" != --notice ] || { notice=yes; shift; }
[ $# -eq 3 ] || { echo "usage: check-names.sh [--notice] <build> <manifest> <inspection.txt>" >&2; exit 64; }
here=$(cd "$(dirname "$0")" && pwd)
build=$1
manifest=$2
inspection=$3

fail() {
  echo "package names: $build: $*" >&2
  exit 1
}
case $build in
  field | field-touch) variant=field ;;
  test | test-touch | test-touch-bench) variant='test' ;;
  *) fail "unknown build: not a directory of out/ that recipe/policy has names for" ;;
esac
list=recipe/policy/packages-$variant.names
[ -s "$here/$list" ] || fail "no $list"
[ -s "$manifest" ] || fail "no package manifest $manifest"
abi=$(sed -n 's/^kernel release: //p' "$inspection")
[[ $abi =~ ^[^[:space:]]+$ ]] || fail "the inspection does not name one kernel release"

names=$(cut -f 1 "$manifest")
names=${names//"$abi"/<abi>}
export LC_ALL=C
more=$(printf '%s\n' "$names" | sort | comm -13 <(sort "$here/$list") - | tr '\n' ' ')
less=$(printf '%s\n' "$names" | sort | comm -23 <(sort "$here/$list") - | tr '\n' ' ')
if [ -z "$more$less" ]; then
  echo "package names: $build: as $list ($(printf '%s\n' "$names" | grep -c .) packages)"
  exit 0
fi
difference="on the image, not in $list: ${more:-none }; in $list, not on the image: ${less:-none }"
difference=${difference// ;/;}
difference=${difference% }
if [ "$notice" = yes ]; then
  echo "::warning title=Package names of the $build image::$difference"
  exit 0
fi
echo "package names: $build: if the change is meant: cp infra/player-image/out/$build/package-names.actual infra/player-image/$list (the owner approves it: recipe/policy/README)" >&2
fail "$difference"
