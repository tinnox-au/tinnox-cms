#!/bin/bash
# Judges one report of the boot probe (probe.sh) against the expected lines, for
# in-container.sh; it can also be run by hand on a kept report.
#
#   judge.sh <report> <on|off> <file of expected lines>...
#
# The expected lines are those of all the files named (in-container.sh names
# expected-common.txt, the variant's, the kind's, and one it writes for what depends on the
# run). In those files a line that is empty or starts with "#" is a comment; every other line
# must be in the report exactly, and every line of the report that is neither "info ..." nor
# "warning: ..." must be one of them. A warning line must be in expected-warnings.txt, beside
# this script; a listed warning that did not appear is no fault (some come and go with
# timing).
#
# With the overlay off (the second argument), the report is judged against the same lines,
# and exactly the expected lines that start with "overlay " must be the red ones, with exactly
# the lines of expected-overlay-off.txt (beside this script) in their place: the normal
# expectations must fail there, and for nothing but the overlay.
#
# Prints one verdict line per line judged ("ok    ..." or "FAIL  ...") and ends with status 0
# only when none failed.
set -euo pipefail
export LC_ALL=C

[ $# -ge 3 ] || { echo "usage: judge.sh <report> <on|off> <file of expected lines>..." >&2; exit 64; }
dir=$(cd "$(dirname "$0")" && pwd)
report=$1 overlay=$2
shift 2
for f in "$report" "$dir/expected-warnings.txt" "$dir/expected-overlay-off.txt" "$@"; do
  [ -f "$f" ] || { echo "FAIL  judge.sh: no file $f"; exit 1; }
done
case $overlay in on | off) ;; *) echo "FAIL  judge.sh: the overlay is on or off, not $overlay"; exit 1 ;; esac

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
lines() { grep -hv -e '^#' -e '^$' "$@" || true; }

lines "$@" | sort > "$tmp/expected.all"
lines "$report" | grep -v -e '^info ' -e '^info$' -e '^warning: ' | sort > "$tmp/facts.all" || true
lines "$report" | grep '^warning: ' | sort -u > "$tmp/warnings" || true
lines "$dir/expected-warnings.txt" | sed 's/^/warning: /' | sort -u > "$tmp/warnings.listed"
lines "$dir/expected-overlay-off.txt" | sort > "$tmp/off"
failed=0

# A line twice, in the expected files or in the report, is a mistake in one of them.
for f in expected.all facts.all; do
  sort -u "$tmp/$f" > "$tmp/${f%.all}"
  while IFS= read -r line; do
    echo "FAIL  twice in $([ "$f" = facts.all ] && echo 'the report' || echo 'the expected lines'): $line"
    failed=1
  done < <(uniq -d "$tmp/$f")
done
[ -s "$tmp/expected" ] || { echo "FAIL  judge.sh: no expected line at all"; exit 1; }
[ -s "$tmp/facts" ] || { echo "FAIL  judge.sh: the report holds no fact"; exit 1; }

comm -12 "$tmp/expected" "$tmp/facts" > "$tmp/same"
comm -23 "$tmp/expected" "$tmp/facts" > "$tmp/missing"
comm -13 "$tmp/expected" "$tmp/facts" > "$tmp/extra"

sed 's/^/ok    /' "$tmp/same"
if [ "$overlay" = on ]; then
  while IFS= read -r line; do
    echo "FAIL  expected, and not in the report: $line"
    failed=1
  done < "$tmp/missing"
  while IFS= read -r line; do
    echo "FAIL  in the report, and not expected: $line"
    failed=1
  done < "$tmp/extra"
else
  # The overlay lines must be the red ones, all of them and no other line.
  grep '^overlay ' "$tmp/expected" > "$tmp/overlay" || true
  [ -s "$tmp/overlay" ] && [ -s "$tmp/off" ] || { echo "FAIL  judge.sh: no overlay line among the expected lines, or expected-overlay-off.txt is empty"; exit 1; }
  while IFS= read -r line; do
    if grep -Fxq -- "$line" "$tmp/overlay"; then
      echo "ok    red with the overlay off, as it must be: $line"
    else
      echo "FAIL  expected, and not in the report: $line"
      failed=1
    fi
  done < "$tmp/missing"
  while IFS= read -r line; do
    echo "FAIL  an overlay line that is still as with the overlay on: $line"
    failed=1
  done < <(comm -12 "$tmp/overlay" "$tmp/same")
  while IFS= read -r line; do
    if grep -Fxq -- "$line" "$tmp/off"; then
      echo "ok    with the overlay off: $line"
    else
      echo "FAIL  in the report, and not expected: $line"
      failed=1
    fi
  done < "$tmp/extra"
  while IFS= read -r line; do
    echo "FAIL  expected with the overlay off, and not in the report: $line"
    failed=1
  done < <(comm -23 "$tmp/off" "$tmp/extra")
fi

while IFS= read -r line; do
  if grep -Fxq -- "$line" "$tmp/warnings.listed"; then
    echo "ok    listed $line"
  else
    echo "FAIL  not in expected-warnings.txt: $line"
    failed=1
  fi
done < "$tmp/warnings"

exit "$failed"
