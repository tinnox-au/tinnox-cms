#!/usr/bin/env bash
# Builds the TINNOX player image for a Raspberry Pi 5, inside Docker (README.md here).
#
#   TINNOX_SSH_PUBKEY=~/.ssh/id_ed25519.pub TINNOX_FILE_HOST=https://... infra/player-image/build.sh test
#   TINNOX_FILE_HOST=https://... infra/player-image/build.sh field
#
# test   key-only SSH for the public key TINNOX_SSH_PUBKEY names (required), mDNS, and a
#        Wi-Fi profile from TINNOX_WIFI_FILE (default: local/wifi.env here, if it exists;
#        `none` for no profile whatever local/wifi.env holds, as ci.sh builds).
# field  no SSH server, no mDNS responder, no Wi-Fi profile, no sudo grant, and no development
#        root (README.md 19.4).
# TINNOX_HOSTNAME sets the host name (default tinnox-player).
# TINNOX_WIFI_SAE=on (test build only) leaves the Wi-Fi driver its default, WPA3 included, as on the
#        field build, for the bench run of the Wi-Fi recovery (README.md 15.3); default off.
# TINNOX_TOUCH=on makes a touch kiosk's image (README.md 21): no web pages in a window or a frame;
#        TINNOX_TOUCH=bench (test build only) also makes the page take touches, for the bench test of
#        a touch panel; default off. They go to
#        out/<variant>-touch/ and out/test-touch-bench/, and the image file has that name too.
# Both builds carry the launcher, the trust files and the factory release (README.md section 19):
# the release tool (scripts/player-release) builds the factory release for tinnox.api_origin in
# recipe/config/tinnox-common.yaml and TINNOX_FILE_HOST (required: the https base its supervisor
# downloads releases from), as sequence TINNOX_FACTORY_SEQUENCE (default 1), and bundles the
# launcher; the trust files, roots.json and keyset.json, come from TINNOX_TRUST_DIR (default
# trust/ here) and are never made by this script. That needs Node 22.18 or later and `npm ci`
# done at the repository root. The image's own Node, the official arm64 build pinned in
# recipe/layer/tinnox-supervisor.d/node.pin, is downloaded from nodejs.org into out/.downloads.
#
# The image and what describes it go to out/<variant>/ here (a touch image: see TINNOX_TOUCH), which git ignores. rpi-image-gen's
# host tools stay in the Docker volume tinnox-player-image-work (`docker volume rm` frees it).
# Runs on macOS's own bash 3.2 and needs Docker, and Node with the repository's node_modules for
# the release tool; it never asks for sudo.
set -euo pipefail

usage() { # the comment at the top of this file, up to its first line that is not a comment
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

here=$(cd "$(dirname "$0")" && pwd)
variant=${1:-}
case $variant in
  test | field) ;;
  *) usage ;;
esac

builder=tinnox-player-image-builder
volume=tinnox-player-image-work
hostname=${TINNOX_HOSTNAME:-tinnox-player}
if ! printf '%s' "$hostname" | grep -Eq '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'; then
  echo "build.sh: TINNOX_HOSTNAME must be lower-case letters, digits and hyphens" >&2
  exit 64
fi
# The repository commit the recipe came from, marked -dirty when the working tree differs.
version=$(git -C "$here" describe --always --dirty --abbrev=12 2>/dev/null || date -u +%Y%m%d%H%M%S)

# A touch kiosk's image (README.md 21): its switches, and a name and a directory of its own, so
# that it is never taken for the ordinary image of its variant.
touch=${TINNOX_TOUCH:-off}
name=$variant
touch_overrides=''
case $variant:$touch in
  test:off | field:off) ;;
  test:on | field:on | test:bench)
    name=$variant-touch
    touch_overrides=" IGconf_tinnox_touch=y IGconf_tinnox_web_window=n IGconf_tinnox_web_frame=n"
    if [ "$touch" = bench ]; then
      name=$variant-touch-bench
      touch_overrides="$touch_overrides IGconf_tinnox_touch_bench=y"
      echo "build.sh: TINNOX_TOUCH=bench: a touch image for the bench only; the page takes touches"
    else
      echo "build.sh: TINNOX_TOUCH=on: a touch image; it does not list touch-1, so the page takes no touch yet"
    fi
    touch_overrides="$touch_overrides IGconf_image_name=tinnox-player-$name"
    ;;
  *)
    echo "build.sh: TINNOX_TOUCH must be off, on or bench, and bench only for the test build" >&2
    exit 64
    ;;
esac

out="$here/out/$name"
# The build writes here and is moved to $out only when it succeeded, so a failed build keeps
# the last good image. The directory is this run's own (its process id is in the name), so a
# second build started here cannot take it away; what a killed run left is removed first.
staging="$here/out/.$name.new.$$"
container="tinnox-player-image-$variant-$$"
mkdir -p "$here/out"
for old in "$here/out/.$name.new."[0-9]* "$here/out/.inputs.$name."[0-9]*; do
  [ -d "$old" ] || continue
  pid=${old##*.}
  # Two ways to see a live build: kill -0 fails on another user's, and ps may not be installed.
  if [ "$pid" = $$ ] || ! { kill -0 "$pid" 2> /dev/null || ps -p "$pid" > /dev/null 2>&1; }; then
    echo "build.sh: removing $old, which a killed build left"
    rm -rf "$old"
  fi
done
# What the container reads from the Mac: the public key and the Wi-Fi file, copied here so
# that only these two files are shared with it, read-only. Named as the directory above is, so
# that the loop above removes the copy of the Wi-Fi file that a killed build left here.
inputs="$here/out/.inputs.$name.$$"
mkdir -m 700 "$inputs"

# On any exit (success, failure, Ctrl+C): stop the container if it still runs, remove what it
# left in the work volume (the file system holds the Wi-Fi password and the key), the inputs
# and an unfinished build.
ran=no
cleanup() {
  trap - EXIT INT TERM
  if [ "$ran" = yes ]; then
    docker rm -f "$container" > /dev/null 2>&1 || true
    # The container's own cleanup does not run when it is killed. Under the build's lock (below),
    # and not at all when another build of the variant holds it: what is there is that build's.
    # Status 125 is docker's own: it could not start the builder (its id is gone, see below).
    docker run --rm --volume "$volume:/work" "$builder" flock -n "/work/.lock-$variant" \
      -c "rm -rf /work/$variant/chroot-* /work/$variant/image-* /work/$variant/deploy-*" \
      > /dev/null 2>&1 || [ $? -ne 125 ] ||
      echo "build.sh: docker could not run the builder, so what this build left in the volume $volume stays until the next build of $variant removes it" >&2
  fi
  rm -rf "$inputs" "$staging"
}
trap cleanup EXIT
trap 'echo "build.sh: interrupted" >&2; exit 130' INT
trap 'exit 143' TERM

overrides="IGconf_artefact_version=$version IGconf_device_hostname=$hostname$touch_overrides"
if [ "$variant" = test ]; then
  key=${TINNOX_SSH_PUBKEY:-}
  if [ -z "$key" ] || [ ! -f "$key" ]; then
    echo "build.sh: the test build needs TINNOX_SSH_PUBKEY, the path of an SSH public key" >&2
    exit 64
  fi
  if grep -q 'PRIVATE KEY' "$key"; then
    echo "build.sh: $key is a private key; give the .pub file" >&2
    exit 64
  fi
  if ! grep -Eq '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh.com|sk-ecdsa-sha2-nistp256@openssh.com) ' "$key"; then
    echo "build.sh: $key does not look like an SSH public key" >&2
    exit 64
  fi
  cp "$key" "$inputs/authorized_keys"
  overrides="$overrides IGconf_ssh_pubkey_user1=/run/tinnox-input/authorized_keys"

  wifi=${TINNOX_WIFI_FILE:-$here/local/wifi.env}
  if [ "$wifi" = none ]; then
    echo "build.sh: TINNOX_WIFI_FILE=none: the image will have Ethernet only"
  elif [ -f "$wifi" ]; then
    cp "$wifi" "$inputs/wifi.env"
    overrides="$overrides IGconf_tinnox_wifi_file=/run/tinnox-input/wifi.env"
    echo "build.sh: Wi-Fi profile from $wifi"
  elif [ -n "${TINNOX_WIFI_FILE:-}" ]; then
    echo "build.sh: TINNOX_WIFI_FILE names $wifi, which does not exist" >&2
    exit 64
  else
    echo "build.sh: no Wi-Fi file ($here/local/wifi.env): the image will have Ethernet only"
  fi
fi
# WPA3 in the Wi-Fi driver: off on the test build unless TINNOX_WIFI_SAE=on (README.md 15.3).
wifi_sae=${TINNOX_WIFI_SAE:-off}
case $variant:$wifi_sae in
  test:off | field:off) ;;
  test:on)
    overrides="$overrides IGconf_tinnox_wifi_sae=y"
    echo "build.sh: TINNOX_WIFI_SAE=on: the Wi-Fi driver keeps WPA3, as on the field build"
    ;;
  *)
    echo "build.sh: TINNOX_WIFI_SAE must be off or on, and on only for the test build" >&2
    exit 64
    ;;
esac

started=$(date +%s)
# The release tool's settings (README.md section 19.1), checked before anything is built.
repo=$(cd "$here/../.." && pwd)
file_host=${TINNOX_FILE_HOST:-}
if [ -z "$file_host" ]; then
  echo "build.sh: TINNOX_FILE_HOST must name the https base the device downloads releases from (README.md 19.1)" >&2
  exit 64
fi
factory_sequence=${TINNOX_FACTORY_SEQUENCE:-1}
if ! printf '%s' "$factory_sequence" | grep -Eq '^[1-9][0-9]{0,14}$'; then
  echo "build.sh: TINNOX_FACTORY_SEQUENCE must be a whole number from 1" >&2
  exit 64
fi
trust=${TINNOX_TRUST_DIR:-$here/trust}
for f in roots.json keyset.json; do
  if [ ! -f "$trust/$f" ] || [ -L "$trust/$f" ]; then
    echo "build.sh: no $f in $trust. The trust files are an input of the build, never made by it:" >&2
    echo "  set TINNOX_TRUST_DIR to a directory with roots.json and keyset.json (README.md 19.4 and trust/README.md)," >&2
    echo "  or, for an image that can never take an update, make throwaway ones with make-throwaway-trust.sh" >&2
    exit 64
  fi
done
api_origin=$(sed -n 's/^  api_origin: *//p' "$here/recipe/config/tinnox-common.yaml")
if [ "$(printf '%s\n' "$api_origin" | grep -c .)" != 1 ]; then
  echo "build.sh: recipe/config/tinnox-common.yaml must have one tinnox.api_origin line" >&2
  exit 64
fi

# The factory release (the supervisor and the device player as one release tree, unsigned: U1),
# the launcher, the fetcher and the image check, from this working tree with the repository's own toolchain,
# for the API origin of the recipe (17.2). The container gets them read-only with the trust files
# and the other inputs, and the layer tinnox-supervisor installs them (README.md 19.1). The
# release tool's build refuses a file host the device could not reach: http or loopback, or a
# port other than 443 and the API's, which the device's firewall drops (README.md 16.5).
tool() {
  (cd "$repo" && node_modules/.bin/tsx scripts/player-release/main.ts "$@")
}
app=$inputs/app
mkdir "$app" "$app/trust"
echo "build.sh: building the factory release $factory_sequence for $api_origin, files from $file_host"
tool build --origin "$api_origin" --file-host "$file_host" --sequence "$factory_sequence" --min-sequence 0 \
  --version "$version" --out "$app/factory"
tool sign "$app/factory" --unsigned
tool launcher --out "$app/launcher.mjs"
tool fetcher --out "$app/fetcher.mjs"
tool image-check --out "$app/image-check.mjs"
cp "$trust/roots.json" "$trust/keyset.json" "$app/trust/"
# The image's features (README.md 19.12, docs/linux-player-update-design.md 17.4, board card
# CMS-82): the layer's committed list, one name a line, beside trust/ as the device finds it beside
# its trust directory. The image check below refuses a malformed list, a name the release tool does
# not know and a factory release that needs a name the list lacks; the build guard holds the list
# to what the image has.
cp "$here/recipe/layer/tinnox-supervisor.d/image-features" "$app/image-features"
# The image's Node (README.md 17.1, DEC-41): the official arm64 archive from nodejs.org, held to the
# SHA-256 in the layer's node.pin, kept in out/.downloads between builds and checked at every use.
# The layer's customize05-node checks it again and installs its bin/node.
pin=$here/recipe/layer/tinnox-supervisor.d/node.pin
node_version=$(sed -n 's/^version=//p' "$pin")
node_sum=$(sed -n 's/^archive_sha256=//p' "$pin")
if ! printf '%s' "$node_version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || ! printf '%s' "$node_sum" | grep -Eq '^[0-9a-f]{64}$'; then
  echo "build.sh: $pin needs one version= and one archive_sha256= line" >&2
  exit 1
fi
node_archive=node-v$node_version-linux-arm64.tar.xz
downloads=$here/out/.downloads
mkdir -p "$downloads"
if [ ! -f "$downloads/$node_archive" ]; then
  echo "build.sh: downloading $node_archive from nodejs.org"
  curl -fsSL --proto '=https' --tlsv1.2 -o "$downloads/$node_archive.part" "https://nodejs.org/dist/v$node_version/$node_archive"
  mv "$downloads/$node_archive.part" "$downloads/$node_archive"
fi
if command -v sha256sum > /dev/null; then
  got=$(sha256sum "$downloads/$node_archive" | cut -d' ' -f1)
else
  got=$(shasum -a 256 "$downloads/$node_archive" | cut -d' ' -f1)
fi
if [ "$got" != "$node_sum" ]; then
  rm -f "$downloads/$node_archive"
  echo "build.sh: $node_archive has the SHA-256 $got, not the pinned $node_sum; removed it" >&2
  exit 1
fi
mkdir "$app/node"
cp "$downloads/$node_archive" "$app/node/"
# The image check on this machine first, so a wrong trust file stops the build before the image
# does; the build guard runs it again in the image, on the image's own Node. Here, on this
# machine's Node, the factory release's requirement is judged against the pinned one.
node "$app/image-check.mjs" "$app/trust" "$app/factory" player-device-linux "$api_origin" "$variant" "$node_version"
overrides="$overrides IGconf_tinnox_app_dir=/run/tinnox-input/app"
# What reads the finished image back (the container has it read-only with the other inputs).
mkdir "$inputs/inspect"
cp "$here/inspect-image.sh" "$here/inspect-policy.py" "$inputs/inspect/"

echo "build.sh: building the builder image $builder"
# From here on $builder is the id that `docker build` prints, and the build and the wipe run that:
# another checkout with another Dockerfile can give the name to its own builder at any moment.
# Without the provenance record that buildx adds by default the id is that of the layers, so every
# build of this Dockerfile from the same cache prints the same one. The name stays, because an id
# that no name holds is no image any more where Docker keeps its images in containerd's store:
# `docker run` then ends with "No such image" and status 125, and the build with it.
builder=$(BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker build --quiet --tag "$builder" - < "$here/Dockerfile")

# Its owner's only while the image in it is unfinished: the test image holds the Wi-Fi password.
mkdir -m 700 "$staging"
echo "build.sh: building the $name image $version"
# In the background with `wait`, so that Ctrl+C runs the cleanup at once: bash runs a trap
# only after its foreground command ends, and the container ignores the interrupt.
ran=yes
docker run --rm --privileged --name "$container" \
  --volume "$volume:/work" \
  --volume "$here/recipe:/opt/tinnox-recipe:ro" \
  --volume "$inputs:/run/tinnox-input:ro" \
  --volume "$staging:/out" \
  --env "VARIANT=$variant" \
  --env "OVERRIDES=$overrides" \
  --env "WIFI_SAE=$wifi_sae" \
  --env "OWNER=$(id -u):$(id -g)" \
  "$builder" bash -c '
    set -euo pipefail
    work=/work/$VARIANT
    # One build of a variant at a time on this machine, whichever checkout it comes from: they
    # share the work directory, and clean would remove what the other is building. The kernel
    # drops the lock when the container ends, however it ends.
    exec 9> "/work/.lock-$VARIANT"
    flock -n 9 || { echo "build.sh: another build of $VARIANT is running" >&2; exit 75; }
    # The tools rpi-image-gen builds for itself are kept between builds; the file system, the
    # image and its outputs never are, whether the build succeeds or not.
    clean() { rm -rf "$work"/chroot-* "$work"/image-* "$work"/deploy-*; }
    # On Linux, what this container writes to /out belongs to root on the host. Hand it to whoever
    # started the build, whether the build succeeds or not, so the host can restrict the test
    # image and move or remove the files. Docker Desktop on a Mac maps the owner by itself.
    finish() {
      clean
      chown -R "$OWNER" /out || echo "build.sh: could not hand /out to $OWNER" >&2
    }
    mkdir -p "$work"
    clean
    trap finish EXIT
    # shellcheck disable=SC2086 # OVERRIDES is a list of key=value words without spaces
    # The recipe as the image sees it: owned by root and writable by root only, whatever the
    # checkout gave it. A CI runner checks files out group-writable, and the recipe copies its
    # overlay files into the image with the modes it finds.
    recipe=$(mktemp -d /tmp/tinnox-recipe.XXXXXX)
    cp -R /opt/tinnox-recipe/. "$recipe"/
    chown -R 0:0 "$recipe"
    chmod -R go-w "$recipe"
    # TINNOX_WIFI_SAE=on: without the fragment that turns WPA3 off (the guard holds the rest).
    if [ "$WIFI_SAE" = on ]; then
      rm "$recipe/layer/tinnox-test-access.d/for/linux-base/cmdline.d/60-brcmfmac-no-sae"
    fi
    log=$(mktemp /tmp/tinnox-build.XXXXXX)
    ./rpi-image-gen build -S "$recipe" -c "tinnox-$VARIANT.yaml" -B "$work" -- $OVERRIDES 2>&1 | tee "$log"
    # The build guards are hooks, and a hook that the runner of rpi-image-gen passes over does not stop
    # the build: a file that is not executable, or whose name has more than letters, digits and
    # hyphens, is a warning; a name without a phase, a link to nothing or to a folder, a folder the
    # runner does not read and a layer that no config names any more are not even that. So the log
    # must hold the line of the runner for every hook file of the recipe. (One that ends with an
    # error stops the build by itself.) Left out are only the hooks of a layer that no config but the
    # one of the other variant names. A hooks folder that is a link is read as the runner reads it
    # (-L), a link to a folder inside one counts as a hook itself (-xtype l), and a warning of the
    # runner about any other hook, one of rpi-image-gen itself too, is a refusal.
    other="test"
    [ "$VARIANT" = field ] || other="field"
    hooks=$(find -L "$recipe" -path "*/hooks/*" \( ! -type d -o -xtype l \) ! -path "$recipe/hooks/lib/*" ! -name .DS_Store | sort)
    count=0
    missing=0
    while IFS= read -r hook; do
      path=${hook#"$recipe"/}
      layer=$(basename "${path%%.d/hooks/*}")
      named_in=$(grep -lE "^ +[a-z0-9_]+: +$layer\$" "$recipe"/config/tinnox-*.yaml || true)
      if [ "$named_in" = "$recipe/config/tinnox-$other.yaml" ]; then
        echo "build.sh: the hook $path is for the $other build only"
      elif grep -qF "runner: ${hook%/*} [run ${hook##*/}] " "$log"; then
        count=$((count + 1))
      else
        echo "build.sh: the hook $path was not run: is it executable, does its name begin with a phase and have only letters, digits and hyphens, is it in a folder the runner reads, and does a config name its layer?" >&2
        missing=$((missing + 1))
      fi
    done <<< "$hooks"
    [ "$missing" = 0 ] || exit 1
    if grep -E "runner: .* \[(ignored|skipped)[, ]" "$log" >&2; then
      echo "build.sh: the runner passed over a hook (above)" >&2
      exit 1
    fi
    echo "build.sh: every hook of the recipe for the $VARIANT build was run ($count)"
    # Nothing may come from PyPI (the Dockerfile makes pip index-free): its HTTP cache stays empty.
    if find "$work" -path "*pip-cache/http*" -type f | grep -q .; then
      echo "build.sh: pip downloaded something" >&2
      exit 1
    fi
    deploy=$(echo "$work"/deploy-*)
    image=$(echo "$deploy"/*.img)
    [ -f "$image" ] || { echo "build.sh: no image in $deploy" >&2; exit 1; }
    cp --sparse=always "$deploy"/* /out/
    # The partition identifiers, and what recipe/hooks/preimage80-record-contents wrote beside them.
    cp "$work"/image-*/{layout.env,*.actual,excluded-paths.txt} /out/

    # What the image holds, read from the image file itself (inspect-image.sh), and its
    # /opt/tinnox, which build.sh then runs the image check on.
    image=/out/$(basename "$image")
    bash /run/tinnox-input/inspect/inspect-image.sh "$image" /out/manifest "$VARIANT" /out/.opt-tinnox > /out/inspection.txt
    (cd /out && sha256sum "$(basename "$image")" > "$(basename "$image").sha256")
  ' &
wait $!
ran=no

# The image check a third time, now on the trust files and the factory release as the finished
# image file holds them (inspect-image.sh read /opt/tinnox out of it): the device's own readers,
# so the inspection needs no reader of its own for the roots, the key set or the release. A
# refusal here means the image is not what the build guard checked, and stops the build.
if ! node "$app/image-check.mjs" "$staging/.opt-tinnox/tinnox/trust" "$staging/.opt-tinnox/tinnox/factory" \
  player-device-linux "$api_origin" "$variant" "$node_version" > "$staging/.image-check" 2>&1; then
  cat "$staging/.image-check" >&2
  echo "build.sh: the trust files or the factory release in the finished image fail the image check (above)" >&2
  exit 1
fi
{
  echo
  echo "== image check"
  cat "$staging/.image-check"
} >> "$staging/inspection.txt"
rm -rf "$staging/.opt-tinnox" "$staging/.image-check"

# The test image holds the Wi-Fi password: readable by its owner only.
if [ "$variant" = test ]; then
  chmod 600 "$staging"/*.img
fi
chmod 755 "$staging"
rm -rf "$out"
mv "$staging" "$out"

elapsed=$(($(date +%s) - started))
echo
cat "$out/inspection.txt"
echo
echo "build.sh: done in $((elapsed / 60)) min $((elapsed % 60)) s. In $out:"
ls -lh "$out"
