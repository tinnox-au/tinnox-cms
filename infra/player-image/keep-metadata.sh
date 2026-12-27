#!/usr/bin/env bash
# What a pull request keeps of a run of ci.sh: copies every file of a folder but the images (the
# texts of the tests so far, after each test; the release folder, last) into out/ci/metadata/,
# which the workflow uploads as an artifact of a public repository, then judges all that is there.
# Nothing else writes into that folder, so a run that fails at any point uploads only what was judged.
#
#   infra/player-image/keep-metadata.sh <folder> <metadata folder>
#
# An image is any file named <x>.img or <x>.img.<anything>, whatever it is compressed with; only
# <x>.sha256 passes beside it. Refused, with exit status 1 and nothing left in the metadata folder,
# since the workflow uploads it after a failed run too:
#   - a file over 8 MiB: an image under another name. The largest one today has 36 KB;
#   - a file that holds the network name or the key of local/wifi.env, when there is one (a Mac's;
#     ci.sh puts it in no image). The message names the file and which of the two, never the value;
#   - a file that could not be copied: what was copied before it is not judged then.
# Because a refusal empties the metadata folder, it must be a folder named `metadata`, as ci.sh's is,
# and not a link: anything else is refused with exit status 64 before a file is copied or deleted.
# Runs on macOS's own bash 3.2.
set -euo pipefail

[ $# -eq 2 ] || { echo "usage: keep-metadata.sh <folder> <metadata folder>" >&2; exit 64; }
here=$(cd "$(dirname "$0")" && pwd)
release=$1
metadata=$2
limit=8388608
named=${metadata%/}
[ "${named##*/}" = metadata ] && [ -d "$named" ] && [ ! -L "$named" ] || {
  echo "keep-metadata.sh: $metadata is not a folder named metadata, or is a link; nothing is copied or deleted" >&2
  exit 64
}

refuse() {
  find "$metadata" -mindepth 1 -delete
  echo "keep-metadata.sh: $*; nothing is kept" >&2
  exit 1
}

for f in "$release"/*; do
  case ${f##*/} in
    *.sha256) ;;
    *.img | *.img.*) continue ;;
  esac
  cp "$f" "$metadata/" || refuse "$f could not be copied"
done

large=$(find "$metadata" -type f -size +"${limit}c")
[ -z "$large" ] || refuse "over $limit bytes, so it may be an image: $large"

wifi=$here/local/wifi.env
if [ -f "$wifi" ]; then
  for key in WIFI_SSID WIFI_PASSWORD; do
    # The last line of the key, as recipe/layer/tinnox-test-access.d/hooks/customize20-wifi reads it.
    value=$(sed -n "s/^$key=//p" "$wifi" | tail -n 1 | tr -d '\r')
    [ -n "$value" ] || refuse "local/wifi.env has no $key= to look for"
    # The value reaches grep as a file, so that no process list shows it.
    held=$(grep -rlF -f <(printf '%s\n' "$value") "$metadata") || [ $? -eq 1 ] || refuse "the metadata could not be searched for local/wifi.env's $key"
    [ -z "$held" ] || refuse "holds local/wifi.env's $key: $held"
  done
fi
echo "keep-metadata.sh: kept $(find "$metadata" -type f | grep -c '') files, no image"
