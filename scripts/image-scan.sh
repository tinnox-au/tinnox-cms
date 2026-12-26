#!/usr/bin/env bash
# Looks for known flaws in the programs of a media worker image, which `npm run audit` does not
# see: Alpine's packages, and the poppler its Dockerfile builds. Run by
# .github/workflows/worker-scan.yml on a change to the worker and every week.
#   scripts/image-scan.sh <image>
#
# The scanner is grype. It fails on
#   1. a high or critical flaw of the image's packages that Alpine or npm lists a fix for (the
#      line `npm run audit` draws);
#   2. any flaw of poppler that a release later than the image's fixes. Alpine lists no flaw of
#      poppler, and NVD's records of them name no version a scanner can compare, so no scanner that
#      reads the image finds one. Debian's data names them, and POPPLER_FIXES says which release
#      of poppler fixes each; a flaw Debian has a fix for that is not there fails too;
#   3. itself: it must still find the flaws of two old versions of poppler, and one of an old
#      Alpine package, an old npm package and an old Node. Data that no longer names them would
#      pass anything.
# It prints, and does not fail on, what has no fix to take: the flaws of poppler that Debian has
# not fixed (a later poppler may have: POPPLER_FIXES counts for these too), the high and critical
# ones of the packages that Alpine or npm has not.
# Of ffmpeg it knows only what Alpine lists as fixed in a later build of its package. That last
# list leaves ffmpeg out, because what Alpine does not list cannot be judged from the data: it
# names the 9.x release with a fix, or no fix at all, and ffmpeg puts most of its fixes into 8.1.x
# too. Read ffmpeg's own Changelog.
set -euo pipefail

[ "$#" -eq 1 ] || {
  echo 'usage: scripts/image-scan.sh <image>' >&2
  exit 2
}
readonly IMAGE=$1
# Pinned by digest (the multi-platform index of the tag). Its data is fetched on each run, and
# grype refuses data more than five days old.
readonly GRYPE='anchore/grype:v0.124.0@sha256:4a04a5aa499cf7b31034a7a64adc098d642ab35b76535db878503dfacf8e9a77'
# The first release of poppler with the fix of each flaw found since 25.12.0, the version of Alpine
# 3.24: the first tag that holds the fix's commit. Debian's own version cannot stand in for it.
# Debian puts a fix into the release it has, so its 26.07.0-4 is past CVE-2026-107705, and
# poppler 26.10.0 is not.
readonly POPPLER_FIXES='
CVE-2026-10118  26.06.0
CVE-2026-93312  26.08.0
CVE-2026-93314  26.08.0
CVE-2026-93313  26.09.0
CVE-2026-102620 26.09.0
CVE-2026-102621 26.09.0
CVE-2026-93311  26.10.0
CVE-2026-107705 26.11.0
'
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

grype() {
  docker run --rm --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges:true \
    -v "$work:/work" -e TMPDIR=/work -e GRYPE_DB_CACHE_DIR=/work/db \
    -e GRYPE_CHECK_FOR_APP_UPDATE=false "$GRYPE" "$@"
}
# The version a program of the image says it is.
version_of() {
  docker run --rm --network none --entrypoint "$1" "$IMAGE" "$2" 2>&1 |
    sed -nE "s/^$1 version ([0-9]+(\.[0-9]+)+).*/\1/p" | head -n 1
}
# Debian's name for an upstream version, in its development release, which never freezes.
debian() { echo "pkg:deb/debian/$1@$2-1?distro=debian-unstable"; }
# Is version $1 older than version $2?
older() { [ "$1" != "$2" ] && [ "$(printf '%s\n' "$1" "$2" | sort -V | head -n 1)" = "$1" ]; }

# The flaws poppler $1 has and a later release fixes, a line each. Reads $work/poppler.tsv: each
# flaw of 25.12.0 in Debian's data, and whether Debian has a fix.
poppler_flaws() {
  while read -r id state; do
    fixed=$(awk -v id="$id" '$1 == id { print $2 }' <<<"$POPPLER_FIXES")
    if [ -z "$fixed" ]; then
      if [ "$state" = fixed ]; then
        echo "$id: Debian has a fix. Add the first release of poppler with it to POPPLER_FIXES"
      fi
    elif older "$1" "$fixed"; then
      echo "$id: fixed in poppler $fixed"
    fi
  done <"$work/poppler.tsv"
}

poppler=$(version_of pdftoppm -v)
[ -n "$poppler" ] || {
  echo "image-scan: $IMAGE does not say which poppler it has" >&2
  exit 1
}
alpine=$(docker run --rm --network none --entrypoint cat "$IMAGE" /etc/alpine-release | cut -d. -f1,2)
grype db update
docker save "$IMAGE" -o "$work/image.tar"
failed=0

grype "$(debian poppler 25.12.0)" -o json |
  jq -r '[.matches[].vulnerability | [.id, .fix.state]] | unique[] | @tsv' >"$work/poppler.tsv"

echo '== the check still finds the flaws of old versions'
for old in '25.12.0 CVE-2026-10118' '26.10.0 CVE-2026-107705'; do
  poppler_flaws "${old% *}" >"$work/old.txt"
  if grep -F "${old#* }:" "$work/old.txt"; then continue; fi
  echo "image-scan: it does not name ${old#* } in poppler ${old% *}, so it can judge no version" >&2
  failed=1
done

# Each with the source that must name it: without the data of the image's own release of Alpine,
# grype takes another release's.
while read -r old source; do
  if grype "$old" --only-fixed -o json </dev/null | jq -e --arg source "$source" \
    'any(.matches[].vulnerability; .namespace == $source and (.severity | IN("High", "Critical")))' \
    >/dev/null; then
    echo "$old: found in $source"
    continue
  fi
  echo "image-scan: $source names no flaw of $old, so it cannot judge the image's packages" >&2
  failed=1
done <<OLD
pkg:apk/alpine/ffmpeg@8.1.1-r0?distro=alpine-$alpine alpine:distro:alpine:$alpine
pkg:npm/sharp@0.32.5 github:language:javascript
cpe:2.3:a:nodejs:node.js:24.22.3:*:*:*:*:*:*:* nvd:cpe
OLD

echo "== poppler $poppler: flaws that a later release fixes"
poppler_flaws "$poppler" | tee "$work/now.txt"
[ ! -s "$work/now.txt" ] || failed=1
echo '== poppler: flaws that Debian has not fixed; a later poppler may have (not a failure)'
awk '$2 != "fixed" { print $1 }' "$work/poppler.tsv" | paste -sd ' ' -

echo "== packages of $IMAGE: high or critical flaws that have a fix"
grype docker-archive:/work/image.tar --only-fixed --fail-on high || failed=1
echo "== packages of $IMAGE: high or critical flaws without a fix, ffmpeg left out (not a failure)"
grype docker-archive:/work/image.tar --only-notfixed -o json |
  jq -r '[.matches[] | select(.vulnerability.severity | IN("High", "Critical"))
    | select(.artifact.name | startswith("ffmpeg") | not)
    | "\(.artifact.name) \(.vulnerability.id)"] | unique[]'

[ "$failed" -eq 0 ] || {
  echo 'image-scan: failed, see above' >&2
  exit 1
}
echo 'image-scan passed'
