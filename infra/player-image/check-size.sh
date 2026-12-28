#!/usr/bin/env bash
# Judges the size of a finished player image, from its inspection's `== size` section
# (inspect-image.sh), against recipe/policy/size.budget. ci.sh runs it for every image it builds.
#
#   infra/player-image/check-size.sh [--enforce] <build> <inspection.txt> [<compressed image>]
#
# <build> is a directory of out/: field and field-touch are judged by the budget's `field` lines,
# test, test-touch and test-touch-bench by its `test` lines. Without the compressed image the
# download is not judged. Every line it prints starts `size budget: <build>: `, but the package
# list: a figure within its limits, `WARNING: ` for one past `warn`, `FAIL: ` for one past `fail`
# and for a line the inspection or the budget lacks.
#
# Report only, for now: the exit status is 0 whatever it finds (64 for wrong arguments). With
# --enforce, which test-guards.sh uses to try each refusal, a FAIL is exit status 1.
# Runs on macOS's own bash 3.2.
set -euo pipefail

enforce=no
[ "${1:-}" != --enforce ] || { enforce=yes; shift; }
[ $# -eq 2 ] || [ $# -eq 3 ] || { echo "usage: check-size.sh [--enforce] <build> <inspection.txt> [<compressed image>]" >&2; exit 64; }
here=$(cd "$(dirname "$0")" && pwd)
budget=$here/recipe/policy/size.budget
build=$1
inspection=$2
compressed=${3:-}
failed=no
grown=no

say() { echo "size budget: $build: $*"; }
failure() {
  say "FAIL: $*"
  failed=yes
}
past() { # a figure, max or min, a limit: is the figure past it?
  awk -v figure="$1" -v limit="$3" -v kind="$2" 'BEGIN { exit !(kind == "max" ? figure + 0 > limit + 0 : figure + 0 < limit + 0) }'
}
# The figure in MiB on one line of the inspection: "<line>: ... <word><figure> MiB".
measured() { # the start of the line, the word before the figure ("" for the first one)
  [ -f "$inspection" ] || return 0
  sed -n "s/^$1: \(.*, \)\{0,1\}$2\([0-9][0-9.]*\) MiB.*\$/\2/p" "$inspection"
}
judge() { # what it is, the budget's measure, the figure
  local what=$1 measure=$2 figure=$3 kind=${2##*_} limits warn fail
  if ! [[ $figure =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
    failure "the inspection has no figure for the $what"
    return 0
  fi
  limits=$(awk -v build="$lines" -v measure="$measure" '$1 == build && $2 == measure { print $3, $4 }' "$budget" 2> /dev/null || true)
  if ! [[ $limits =~ ^[0-9]+\ [0-9]+$ ]]; then
    failure "recipe/policy/size.budget has not one line '$lines $measure <warn> <fail>'"
    return 0
  fi
  warn=${limits% *}
  fail=${limits#* }
  if past "$figure" "$kind" "$fail"; then
    failure "$what: $figure MiB, past the limit of $fail"
    grown=yes
  elif past "$figure" "$kind" "$warn"; then
    say "WARNING: $what: $figure MiB, past the warning at $warn; the limit is $fail"
  else
    say "$what: $figure MiB (warning at $warn, limit $fail)"
  fi
}

lines=''
case $build in
  field | field-touch) lines=field ;;
  test | test-touch | test-touch-bench) lines='test' ;;
  *) failure "unknown build: not a directory of out/ that the budget has lines for" ;;
esac
if [ -n "$lines" ]; then
  free=$(measured 'root partition size' 'free ')
  judge 'root content' root_content_mib_max "$(measured 'root partition size' 'files ')"
  judge 'root free space' root_free_mib_min "$free"
  judge 'boot content' boot_content_mib_max "$(measured 'boot partition size' 'files ')"
  if [ -z "$compressed" ]; then
    say "download: not judged (no compressed image given)"
  elif [ -f "$compressed" ]; then
    judge 'download' download_mib_max "$(wc -c < "$compressed" | awk '{ printf "%.1f", $1 / 1048576 }')"
  else
    failure "no compressed image $compressed"
  fi
  # A floor is a limit too: a root far bigger than what it holds costs time on every card written.
  if [ "$lines" = field ] && [ -n "$free" ] && past "$free" max "$(measured 'root partition size' '' | awk '{ print $1 * 0.3 }')"; then
    say "WARNING: the content shrank: shrink the partition (more than 30 % of the root partition is free)"
  fi
fi
[ "$failed" = yes ] || exit 0
if [ "$grown" = yes ]; then
  sed -n '/^largest packages /,/^$/p' "$inspection"
  say "package versions are not pinned: if this change did not touch the image, raise the limit in policy/size.budget in a commit that says what grew"
fi
[ "$enforce" = yes ] || {
  say "report only: nothing is refused for it yet"
  exit 0
}
exit 1
