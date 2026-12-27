#!/usr/bin/env bash
# Does with a large media file, through a built image's own Chromium, kiosk-browser and
# supervisor, what the device player does with a video (README.md 17.6, board cards CMS-62, CMS-59
# and CMS-77): kiosk-browser must start Chromium with its profile, cache and settings in the
# runtime directory, a tmpfs of the size the image's logind drop-in sets, emptied of what an
# earlier start left; the page downloads 64 MiB to the supervisor in parts, as the player does,
# which must write one copy to the card and no blob (the control of the card's count); plays it
# three times from the supervisor's media address, which must write next to nothing to the card
# or to RAM (played from a blob, each play wrote the file to the card again: 77 GB a day on the
# Pi); records which blob sizes Chromium still reads with its profile in RAM; and, with the card
# filled down to the supervisor's reserve and 96 MiB, downloads a second file, which must be
# stored, and is refused a third. Then, with the runtime directory too small, kiosk-browser must
# fall back to the card and the page still start; and the page that says the player is not set up,
# with a lock left in the profile under the device's former name, must start and stay up: without
# the lock's removal the screen stayed black on the Pi.
#
#   infra/player-image/check-large-media.sh test|field [kiosk-browser|-] [supervisor-directory]
#
# The image is out/<variant>/tinnox-player-<variant>.img (build.sh). A second argument runs that
# kiosk-browser instead of the image's, and a third the supervisor of that directory (the
# `supervisor` directory of a release built by scripts/player-release), to try a change without
# a build; `-` as the second keeps the image's kiosk-browser. ci.sh runs it after each build,
# with neither. Needs Docker; runs a privileged container with no network (it mounts the image).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
variant=${1:-}
case $variant in
  test | field) ;;
  *)
    sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//' >&2
    exit 64
    ;;
esac
image=$here/out/$variant/tinnox-player-$variant.img
[ -f "$image" ] || {
  echo "check-large-media.sh: no $image; build it first (build.sh $variant)" >&2
  exit 1
}
override=()
if [ $# -ge 2 ] && [ "$2" != - ]; then
  [ -f "$2" ] || {
    echo "check-large-media.sh: no file $2" >&2
    exit 1
  }
  override=(--volume "$(cd "$(dirname "$2")" && pwd)/$(basename "$2"):/override/kiosk-browser:ro")
fi
if [ $# -ge 3 ]; then
  [ -f "$3/main.js" ] || {
    echo "check-large-media.sh: no supervisor (main.js) in $3" >&2
    exit 1
  }
  override+=(--volume "$(cd "$3" && pwd):/override/supervisor:ro")
fi

builder=tinnox-player-image-builder
# The id that `docker build` prints is run, not the name, which another checkout can give to its
# own builder at any moment (build.sh says more).
builder=$(BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker build --quiet --tag "$builder" - < "$here/Dockerfile")
docker run --rm --privileged --network none \
  --volume "$here/out/$variant:/img:ro" --volume "$here/large-media:/check:ro" \
  ${override[@]+"${override[@]}"} \
  "$builder" bash /check/in-container.sh "/img/tinnox-player-$variant.img"
