#!/usr/bin/env bash
# Makes trust files that nobody can sign with, for an image build that must not trust a real key:
# ci.sh's builds, and a build on the Mac before the pilot's own root exists (README.md section 19).
#
#   infra/player-image/make-throwaway-trust.sh <out-dir> <development|root> <api-origin>
#
# One root key and one release key are made with the release tool (`keygen`) in a temporary
# directory outside every git working tree; roots.json lists the root (as a development root, or as
# a plain root, which a field image needs), and keyset.json, version 1 and signed by it, admits the
# release key for player-device-linux and <api-origin>, sequences 1 to 999999. Both private keys
# are deleted before this script ends, whatever happens, so an image built with these files can
# never take an update. <out-dir> must not exist; it gets roots.json and keyset.json, nothing else.
# Runs on macOS's own bash 3.2; needs Node and `npm ci` at the repository root.
set -euo pipefail

fail() {
  echo "make-throwaway-trust.sh: $*" >&2
  exit 1
}

[ $# -eq 3 ] || fail "usage: make-throwaway-trust.sh <out-dir> <development|root> <api-origin>"
out=$1
kind=$2
origin=$3
case $kind in
  development) root_flag=--development-root ;;
  root) root_flag=--root ;;
  *) fail "the second argument is development or root, not '$kind'" ;;
esac
[ ! -e "$out" ] || fail "$out exists; give a new directory"
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)

keys=$(mktemp -d "${TMPDIR:-/tmp}/tinnox-throwaway-trust.XXXXXX")
trap 'rm -rf "$keys"' EXIT
chmod 700 "$keys"
tool() {
  (cd "$repo" && node_modules/.bin/tsx scripts/player-release/main.ts "$@")
}
public_key() { # the base64 public key that keygen printed
  sed -n 's/^public key: //p'
}

root=$(tool keygen --out "$keys/root.pem" | public_key)
release=$(tool keygen --out "$keys/release.pem" | public_key)
[ -n "$root" ] && [ -n "$release" ] || fail "keygen printed no public key"
mkdir "$keys/out"
tool roots "$root_flag" "$root" --threshold 1 --out "$keys/out/roots.json" > /dev/null
cat > "$keys/spec.json" << EOF
{"version":1,"keys":[{"key":"$release","status":"active","sequences":{"from":1,"to":999999},"products":["player-device-linux"],"environments":["$origin"]}]}
EOF
tool keyset --spec "$keys/spec.json" --roots "$keys/out/roots.json" --root-key-file "$keys/root.pem" \
  --out "$keys/out/keyset.json" > /dev/null
rm -f "$keys/root.pem" "$keys/release.pem"
mkdir -p "$(dirname "$out")"
mv "$keys/out" "$out"
echo "make-throwaway-trust.sh: roots.json ($kind) and keyset.json in $out; both private keys deleted"
