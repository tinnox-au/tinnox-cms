#!/usr/bin/env bash
# Builds what the player image carries from this repository (step 11, README.md section 17): the
# supervisor as one JavaScript file for the image's Node, and the device build of the player with
# the API origin written in. build.sh runs it before the image build; it runs on the host (the
# Mac, or the CI runner) with the repository's own toolchain, as `npm ci` installed it from the
# lockfile. It downloads nothing.
#
#   infra/player-image/build-device-app.sh <out-dir> <api-origin>
#
# <out-dir>/supervisor/supervisor.mjs  apps/player-supervisor, bundled by esbuild into one ES
#                                      module for Node 24.23 (the image's pinned Node), with zod
#                                      and the workspace packages it imports
# <out-dir>/player/                    apps/player-web built with VITE_PLAYER_PLATFORM=device and
#                                      VITE_API_BASE_URL=<api-origin>, source maps removed
# <out-dir>/BUILD-INFO                 the commit, the origin, the tool versions and the SHA-256 of
#                                      every file above
# Runs on macOS's own bash 3.2.
set -euo pipefail

fail() {
  echo "build-device-app.sh: $*" >&2
  exit 1
}

[ $# -eq 2 ] || fail "usage: build-device-app.sh <out-dir> <api-origin>"
out=$1
origin=$2
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)

# An https origin and nothing else: it goes into the bundle's Content-Security-Policy and the
# kiosk's address allowlist. The player's own build refuses more, but not a plain http one to
# another host in this mode, so the image's rule is checked here.
printf '%s\n' "$origin" | grep -Eqx 'https://[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[0-9]{1,5})?' ||
  fail "the API origin must be https://<lower-case host>[:port] with no path; it is '$origin'"

# The repository's toolchain: Node 22.18 or later (package.json engines) and node_modules from
# `npm ci`. esbuild comes in through the lockfile (a dependency of tsx and vitest), at the version
# the lockfile pins.
command -v node > /dev/null || fail "needs Node 22.18 or later (the repository's engines)"
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)' ||
  fail "needs Node 22.18 or later; this is $(node --version)"
for tool in vite esbuild; do
  [ -x "$repo/node_modules/.bin/$tool" ] || fail "no node_modules/.bin/$tool: run npm ci at the repository root first"
done
# Vite reads apps/player-web/.env* as well as the environment: a developer's file there must not
# reach a device image (NODE_ENV in one turns the build into a development build).
for f in "$repo"/apps/player-web/.env*; do
  [ ! -e "$f" ] || fail "${f#"$repo"/} exists; the image's player is built without it (move it away)"
done

rm -rf "$out"
mkdir -p "$out/supervisor"
# Only what the builds need from the environment of whoever runs this.
clean_env() {
  env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" "$@"
}

# The device player. The output directory is given on the command line; the player's build
# checks (shell-plugin.mjs) run as in `npm run build:device`.
(cd "$repo/apps/player-web" && clean_env NODE_ENV=production VITE_PLAYER_PLATFORM=device \
  VITE_API_BASE_URL="$origin" "$repo/node_modules/.bin/vite" build --mode production \
  --outDir "$out/player" --emptyOutDir --logLevel warn)
# The maps hold the sources; the device needs none (as infra/deploy/Dockerfile.web).
find "$out/player" -name '*.map' -type f -exec rm -f {} +
[ -f "$out/player/index.html" ] || fail "the player build wrote no index.html"
# The origin as a literal: its dots are not "any character".
origin_re=$(printf '%s' "$origin" | sed 's/[.]/\\./g')
grep -Eq "connect-src 'self' ${origin_re}[;\" ]" "$out/player/index.html" ||
  fail "the player's Content-Security-Policy does not allow exactly 'self' and $origin to connect"
# Web pages on screens (CMS-18): the page may frame https addresses and nothing else, so never the
# device's own http origin. The player's own build check holds the whole directive (shell-plugin.mjs).
[ "$(grep -o 'frame-src[^;"]*' "$out/player/index.html")" = "frame-src https:" ] ||
  fail "the player's Content-Security-Policy does not allow exactly https: to be framed"
# Let find stop at its first match. With pipefail a short read by grep -q can
# turn a match into a failed pipeline, indistinguishable from no match.
unexpected=$(find "$out/player" ! -type f ! -type d -print -quit) ||
  fail "could not inspect the player build"
if [ -n "$unexpected" ]; then
  fail "the player build holds something that is not a file or a directory"
fi

# The supervisor: one file, no node_modules on the device. Run from the repository root, so the
# module comments in the output name repository paths, the same on every machine.
(cd "$repo" && clean_env node_modules/.bin/esbuild apps/player-supervisor/src/main.ts \
  --bundle --platform=node --format=esm --target=node24.23 --charset=utf8 \
  --legal-comments=inline --log-level=warning --outfile="$out/supervisor/supervisor.mjs")
# It parses, and it starts and refuses an empty configuration as it should (start_refused, exit 1).
node --check "$out/supervisor/supervisor.mjs"
refused=$(clean_env node "$out/supervisor/supervisor.mjs" 2>&1 || true)
case $refused in
  *'"event":"start_refused"'*) ;;
  *) fail "the bundled supervisor did not refuse an empty configuration: $refused" ;;
esac

if command -v sha256sum > /dev/null; then
  sha256() { sha256sum "$@"; }
else
  sha256() { shasum -a 256 "$@"; }
fi
{
  echo "commit: $(git -C "$repo" describe --always --dirty --abbrev=12 2> /dev/null || echo unknown)"
  echo "api_origin: $origin"
  echo "supervisor: esbuild $(node -p 'require(process.argv[1]).version' "$repo/node_modules/esbuild/package.json"), target node24.23, format esm"
  echo "player: vite $(node -p 'require(process.argv[1]).version' "$repo/node_modules/vite/package.json"), VITE_PLAYER_PLATFORM=device"
  echo "built with: node $(node --version)"
  echo "files:"
  (cd "$out" && find supervisor player -type f | LC_ALL=C sort | while read -r f; do sha256 "$f"; done)
} > "$out/BUILD-INFO"
echo "build-device-app.sh: supervisor and device player for $origin in $out"
