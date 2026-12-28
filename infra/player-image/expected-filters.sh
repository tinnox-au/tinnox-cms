#!/usr/bin/env bash
# Prints the dpkg path filters a built image must have, one a line, in order: those of the trim
# layers its build used. ci.sh holds the image's own (`dpkg filter:` in its inspection) to them, so
# the reviewed layer files are the only list of filters.
#
#   infra/player-image/expected-filters.sh <directory of out/>
#
# The trim layers are the ones the build's record names (IGconf_layer_* in out/<directory>/config.yaml
# whose value starts tinnox-trim-); a filter is a line `- path-exclude=...` or `- path-include=...` of
# recipe/layer/<layer>.yaml. Prints nothing for an image without a filter.
# Runs on macOS's own bash 3.2.
set -euo pipefail

[ $# -eq 1 ] || { echo "usage: expected-filters.sh <directory of out/>" >&2; exit 64; }
here=$(cd "$(dirname "$0")" && pwd)
config=$here/out/$1/config.yaml
[ -f "$config" ] || { echo "expected-filters.sh: no $config" >&2; exit 1; }
trims=$(sed -n 's/^  IGconf_layer_[A-Za-z0-9_]*: \(tinnox-trim-.*\)$/\1/p' "$config")
for trim in $trims; do
  layer=$here/recipe/layer/$trim.yaml
  [ -f "$layer" ] || { echo "expected-filters.sh: the $1 image was built with $trim, which has no file $layer" >&2; exit 1; }
  sed -nE 's/^ +- (path-(exclude|include)=.*)$/\1/p' "$layer"
done
