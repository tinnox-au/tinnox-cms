#!/usr/bin/env bash
# The kiosk of a built image on an in-memory screen: the image's own labwc, on wlroots' headless
# backend, and the image's own Chromium on it, as the user kiosk, in the image's root. A page
# served on 127.0.0.1 says what that browser can do (the fonts three families resolve to, what it
# says it decodes, an H.264 clip it records and plays to the end, WebGL); a screenshot must show
# the page's four coloured quarters; both programs must still run; and every file they have
# mapped must exist. The whole must equal kiosk/expected.json, which records today's truth for
# each mode: WebGL null in both, Mesa's software driver (libgallium, libLLVM, libz3) mapped in
# kiosk mode and not for the web window. It runs once with the image's kiosk-browser itself
# (kiosk mode) and, on an image with the web window, once more with the Chromium flags of the
# web-window launcher. kiosk/in-container.sh says what stands in for the device and what the
# test does not show (V3D, hardware decoding, a real display, the units, the web window's own
# user, socket and policy).
#
#   infra/player-image/test-kiosk.sh <name> [<fault>]
#
# <name> is a directory of out/ that build.sh left: field, test, test-touch-bench and the like;
# the image is out/<name>/tinnox-player-<name>.img. It is read, never written: the container has
# out/<name> read-only. The result is the exit status (0 passed) and, in out/tests/<name>/, which
# the test makes (mode 0700) and of which it first removes its own files: kiosk.tests.txt (one
# line for each assertion, "ok    ..." or "FAIL  ..."), and for each mode kiosk-<mode>.report.json
# (what was compared, and the page's notes), .png (the screenshot), .maps.txt (the mapped files of
# the image), .argv.txt (Chromium's arguments) and the two programs' logs. Needs Docker; runs the
# container of Dockerfile.tests privileged, since it mounts the image, and with no network.
# About 15 s for an image on an Apple silicon Mac.
#
# <fault>, by hand only: a shell file run in the image's root (a copy in RAM) before anything of
# the image starts, to see the test fail for what the file breaks. The two run when the test was
# written, 24 December 2026:
#   rm -r usr/share/fonts/truetype/liberation
#       the report's "fonts" fails in both modes: Arial is no longer Liberation Sans. (A directory
#       only renamed inside /usr/share/fonts is still read, and nothing fails.)
#   for f in usr/lib/aarch64-linux-gnu/libgallium-*.so; do mv "$f" "$f.away"; done
#       the report's "mapped" fails in kiosk mode, and nothing else: Chromium's GPU process then
#       ends at its start and Chromium draws the page in software, so only the maps show that the
#       driver is gone. Web-window mode passes.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
name=${1:-}
if [[ $# -lt 1 || $# -gt 2 || ! $name =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
fi
fault=()
if [[ $# -eq 2 ]]; then
  [[ -f $2 ]] || {
    echo "test-kiosk.sh: no file $2" >&2
    exit 1
  }
  fault=(--volume "$(cd "$(dirname "$2")" && pwd)/$(basename "$2"):/fault.sh:ro")
fi
image=$here/out/$name/tinnox-player-$name.img
[[ -f $image ]] || {
  echo "test-kiosk.sh: no $image; build it first (build.sh)" >&2
  exit 1
}
[[ -f $here/Dockerfile.tests ]] || {
  echo "test-kiosk.sh: no $here/Dockerfile.tests, the recipe of the tests container (test-boot.sh's too)" >&2
  exit 1
}

# The tests container: Dockerfile.tests on the one pinned base image that Dockerfile names.
base=$(sed -n 's/^FROM  *\([^ ]*@sha256:[0-9a-f]\{64\}\).*$/\1/p' "$here/Dockerfile")
[[ -n $base && $base != *$'\n'* ]] || {
  echo "test-kiosk.sh: $here/Dockerfile does not have exactly one FROM line with a digest" >&2
  exit 1
}
tests=tinnox-player-image-tests
# The id that `docker build` prints is run, not the name, which another checkout can give to its
# own tests container at any moment (build.sh says more).
tests=$(BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker build --quiet --build-arg "BASE=$base" --tag "$tests" - < "$here/Dockerfile.tests")

# The results: a directory of the caller's own, and this test's files of an earlier run gone
# from it; another test's files there stay.
results=$here/out/tests/$name
mkdir -p "$results"
chmod 700 "$results"
rm -f "$results"/kiosk.tests.txt "$results"/kiosk-*

container="tinnox-player-image-kiosk-$name-$$"
trap 'docker rm -f "$container" > /dev/null 2>&1 || true' EXIT
trap 'echo "test-kiosk.sh: interrupted" >&2; exit 130' INT
trap 'exit 143' TERM
docker run --rm --init --name "$container" --privileged --network none \
  --volume "$here/out/$name:/img:ro" --volume "$here/kiosk:/kiosk:ro" --volume "$results:/results" \
  ${fault[@]+"${fault[@]}"} \
  --env "OWNER=$(id -u):$(id -g)" \
  "$tests" bash /kiosk/in-container.sh "$name"
