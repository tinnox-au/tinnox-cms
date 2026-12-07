#!/usr/bin/env bash
# Does with a large media file, through a built image's own Chromium, kiosk-browser and
# supervisor, what the device player does with a video (README.md 17.6, board cards CMS-62 and
# CMS-59): the page reads 64 MiB whole as a blob, as a download is held, and must get it whole
# (with Chromium's profile in RAM this fails, as a 58 MB video failed on the Pi); stores it with
# the supervisor; and plays it three times from the supervisor's media address, which must write
# next to nothing to the card (played from a blob, each play wrote the file to the card again:
# 77 GB a day on the Pi). Then the page that says the player is not set up, with a lock left in
# the profile under the device's former name, must start and stay up: without the lock's removal
# the screen stayed black on the Pi.
#
#   infra/player-image/check-large-media.sh test|field [kiosk-browser]
#
# The image is out/<variant>/tinnox-player-<variant>.img (build.sh). A second argument runs that
# kiosk-browser instead of the image's, to try a change without a build. ci.sh runs it after each
# build. Needs Docker; runs a privileged container with no network (it mounts the image).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
variant=${1:-}
case $variant in
  test | field) ;;
  *)
    sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' >&2
    exit 64
    ;;
esac
image=$here/out/$variant/tinnox-player-$variant.img
[ -f "$image" ] || {
  echo "check-large-media.sh: no $image; build it first (build.sh $variant)" >&2
  exit 1
}
override=()
if [ $# -ge 2 ]; then
  [ -f "$2" ] || {
    echo "check-large-media.sh: no file $2" >&2
    exit 1
  }
  override=(--volume "$(cd "$(dirname "$2")" && pwd)/$(basename "$2"):/override/kiosk-browser:ro")
fi

builder=tinnox-player-image-builder
docker build --quiet --tag "$builder" - < "$here/Dockerfile" > /dev/null
docker run --rm --privileged --network none \
  --volume "$here/out/$variant:/img:ro" --volume "$here/large-media:/check:ro" \
  ${override[@]+"${override[@]}"} \
  "$builder" bash /check/in-container.sh "/img/tinnox-player-$variant.img"
