#!/usr/bin/env bash
# Looks for known flaws in the packages of a data fetcher image, Alpine's and npm's, which
# `npm run audit` does not see (CMS-3). Run by .github/workflows/data-fetcher.yml on a change to
# the data fetcher and every week.
#   scripts/data-fetcher-image-scan.sh <image>
#
# It fails on a high or critical flaw that has a fix, the line `npm run audit` draws, and prints
# the high and critical ones that have none. The scanner is the one scripts/image-scan.sh pins
# for the media worker: its name is read from there, so there is one pin to move.
set -euo pipefail
[ "$#" -eq 1 ] || {
  echo 'usage: scripts/data-fetcher-image-scan.sh <image>' >&2
  exit 2
}
readonly IMAGE=$1
cd "$(dirname "$0")/.."
GRYPE=$(sed -n "s/^readonly GRYPE='\(.*\)'$/\1/p" scripts/image-scan.sh)
[ -n "$GRYPE" ] || {
  echo 'data-fetcher-image-scan: scripts/image-scan.sh no longer names the scanner' >&2
  exit 1
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
grype() {
  docker run --rm --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges:true \
    -v "$work:/work" -e TMPDIR=/work -e GRYPE_DB_CACHE_DIR=/work/db \
    -e GRYPE_CHECK_FOR_APP_UPDATE=false "$GRYPE" "$@"
}
grype db update
docker save "$IMAGE" -o "$work/image.tar"
echo "== packages of $IMAGE: high or critical flaws that have a fix"
grype docker-archive:/work/image.tar --only-fixed --fail-on high
echo "== packages of $IMAGE: high or critical flaws without a fix (not a failure)"
grype docker-archive:/work/image.tar --only-notfixed -o json |
  jq -r '[.matches[] | select(.vulnerability.severity | IN("High", "Critical"))
    | "\(.artifact.name) \(.vulnerability.id)"] | unique[]'
echo 'data fetcher image scan passed'
