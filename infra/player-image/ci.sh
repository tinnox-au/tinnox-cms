#!/usr/bin/env bash
# Builds and packages the player images as CI does (.github/workflows/player-image.yml, step 13
# of docs/linux-player-build-plan.md, README.md section 12). The jobs that call it add only
# checkout, Node, the artifact steps and the final `gh release create`, so this runs the same on a
# Mac.
#
#   infra/player-image/ci.sh check
#   TINNOX_RELEASE_TAG=player-image-v1 infra/player-image/ci.sh release
#
# check    The Wi-Fi backstop's test (test-wifi-backstop.sh), then both builds of L4, the test
#          one with a throwaway key whose private half is deleted before the build starts,
#          both with throwaway trust files (make-throwaway-trust.sh: a development root for the
#          test build, a plain root for the field build) whose private
#          keys are deleted too, and a placeholder file host, then the touch kiosk's bench image
#          (README.md section 21), which no release ever packages, then the release packaging as a
#          dry run. Each image is tested as it was built: a large media file through its Chromium
#          (check-large-media.sh), its own kernel and system in QEMU (test-boot.sh; the field image
#          once more with the overlay off), its kiosk on an in-memory screen (test-kiosk.sh; of the
#          bench image that alone). And the build guards refuse the newer planted faults
#          (test-guards.sh --only). The time of each part is printed when it ends, and all at the end.
#          TINNOX_PACKAGE_NAMES=notice (for a pull request that changes nothing of the image) makes a
#          package more or less than the reviewed names (recipe/policy), and a library that
#          Chromium opens by name and nobody reviewed, a warning, not a failure.
#          TINNOX_CHECK_PR_HEAD (set by the workflow on a pull request) names the pull request's
#          head in the notes, since GitHub checks out its merge commit.
# release  TINNOX_RELEASE_TAG must be a tag player-image-v<version> on HEAD, HEAD must be on
#          origin/main (fetch it first), and the tree clean.
#          Builds the field image, and the test image only when TINNOX_RELEASE_PUBKEY holds
#          one SSH public key line (the key that may log in to it). Both with the committed
#          trust files (trust/ here), the file host TINNOX_FILE_HOST (https; never a .invalid
#          host, nor this machine) and the factory release's sequence TINNOX_FACTORY_SEQUENCE,
#          both of which must be set; TINNOX_PACKAGE_NAMES must not be. The field image refuses a
#          development root in the trust files (README.md 19.4). Each image is tested as in check
#          mode, but the boot with the overlay off and the planted faults, which are check mode's.
#
# Neither mode puts a Wi-Fi profile in an image, whatever local/wifi.env holds, and both use
# the default host name. Out, here (git ignores out/):
#   out/ci/release/   what a release attaches: per image <name>.img.gz, its .sha256, its
#                     package manifest, its inspection and the packaged paths it is without;
#                     and SHA256SUMS of every file
#   out/ci/notes.md   the release notes
#   out/ci/metadata/  what a pull request keeps (keep-metadata.sh): the notes, every release file
#                     but the images, and <name>.tests.txt, a line per assertion of the image's tests
#   out/ci/texts/     what this script itself wrote of that, before keep-metadata.sh judged it
# What the tests leave, screenshots and the guest's log among it, stays in out/tests/<build>/.
# Runs on macOS's own bash 3.2; needs Docker, git, gzip, ssh-keygen and sha256sum or shasum.
set -euo pipefail

usage() { # the comment at the top of this file, up to its first line that is not a comment
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

here=$(cd "$(dirname "$0")" && pwd)
mode=${1:-}
case $mode in
  check | release) ;;
  *) usage ;;
esac

fail() {
  echo "ci.sh: $*" >&2
  exit 1
}

for tool in docker git gzip ssh-keygen; do
  command -v "$tool" > /dev/null || fail "needs $tool"
done
if command -v sha256sum > /dev/null; then
  sha256() { sha256sum "$@"; }
elif command -v shasum > /dev/null; then
  sha256() { shasum -a 256 "$@"; }
else
  fail "needs sha256sum or shasum"
fi

# The time of each part, for the limit of the workflow's job: printed as it ends, and in a list last.
started=$(date +%s)
part_started=$started
times=''
took() { # what has just ended
  local now line
  now=$(date +%s)
  line=$(printf '%3d min %02d s  %s' $(((now - part_started) / 60)) $(((now - part_started) % 60)) "$1")
  part_started=$now
  times="$times$line
"
  echo "ci.sh: time: $line"
}

ci="$here/out/ci"
release="$ci/release"
metadata="$ci/metadata" # the workflow uploads it, also of a failed run: only keep-metadata.sh writes there
texts="$ci/texts"
keys=$(mktemp -d "${TMPDIR:-/tmp}/tinnox-ci-key.XXXXXX")
trap 'rm -rf "$keys"' EXIT
chmod 700 "$keys"

# What this run may not take from the environment of whoever runs it.
unset TINNOX_HOSTNAME TINNOX_SSH_PUBKEY TINNOX_TRUST_DIR TINNOX_WIFI_SAE TINNOX_TOUCH
export TINNOX_WIFI_FILE=none
# The API origin every image from CI is built for (README.md 17.2, 18.4).
api=https://app.test.tinnox-one.com.au
# The image's Node (README.md 17.1): node.pin's binary; and the release's requires.node, the
# release tool's IMAGE_NODE.
node_pin=$here/recipe/layer/tinnox-supervisor.d/node.pin
node_sha256=$(sed -n 's/^node_sha256=//p' "$node_pin")
node_major_minor=$(sed -n "s/^export const IMAGE_NODE = '\([0-9]*\.[0-9]*\)';\$/\1/p" "$here/../../scripts/player-release/tree.ts")
printf '%s' "$node_sha256" | grep -Eq '^[0-9a-f]{64}$' || fail "$node_pin has no node_sha256= line"
[ -n "$node_major_minor" ] || fail "scripts/player-release/tree.ts has no IMAGE_NODE line"

# The rule for an image whose packages, or whose Chromium's library names, are not the reviewed ones
# (recipe/policy, check-names.sh, check-opens.sh): it stops this script. The workflow may set TINNOX_PACKAGE_NAMES=notice for a pull request that changes
# nothing of the image, which then only gets a warning for what the archive changed.
names_notice=''
if [ "$mode" = release ]; then
  # Never for a release, whatever its value: what builds one cannot be told to let a difference pass.
  [ -z "${TINNOX_PACKAGE_NAMES+set}" ] || fail "TINNOX_PACKAGE_NAMES is set; a release is held to the reviewed package names, always"
else
  case ${TINNOX_PACKAGE_NAMES:-} in
    '') ;;
    notice) names_notice=--notice ;;
    *) fail "TINNOX_PACKAGE_NAMES must be notice or not set; it is '$TINNOX_PACKAGE_NAMES'" ;;
  esac
fi

if [ "$mode" = release ]; then
  # The settings of a release first, before anything of git is asked, so that each refusal can be
  # tried on any checkout (test-guards.sh does).
  # The file host the factory release's supervisor downloads from (README.md 19.1): a setting of
  # the deployment environment, never a placeholder or a test host in a released image. https
  # only; never check mode's placeholder (a .invalid name is never resolved, so the image could
  # never fetch a release); never this machine (localhost, 127.0.0.0/8, ::1), which on a device is
  # the device itself. The release tool's build refuses a port the device's firewall drops.
  [ -n "${TINNOX_FILE_HOST:-}" ] || fail "TINNOX_FILE_HOST must name the https base devices download releases from"
  case $TINNOX_FILE_HOST in
    *@*) fail "TINNOX_FILE_HOST must not name a user" ;;
    https://*) ;;
    *) fail "TINNOX_FILE_HOST must be an https address; a released image downloads over https only" ;;
  esac
  file_host_name=$(printf '%s\n' "$TINNOX_FILE_HOST" | sed -n -e 's|^https://\(\[[0-9A-Fa-f:.]*\]\).*$|\1|p' -e 's|^https://\([^/:@]*\).*$|\1|p' | head -n 1 | tr 'A-Z' 'a-z')
  [ -n "$file_host_name" ] || fail "TINNOX_FILE_HOST names no host"
  case ${file_host_name%.} in
    invalid | *.invalid) fail "TINNOX_FILE_HOST names $file_host_name, which is never resolved: give the real file host" ;;
    localhost | *.localhost | 127.* | '[::1]') fail "TINNOX_FILE_HOST names $file_host_name, which on a device is the device itself: give the real file host" ;;
  esac
  export TINNOX_FILE_HOST
  # The factory release's sequence is the "r<n>" of every heartbeat: given each time, so that it
  # never names two different trees.
  [ -n "${TINNOX_FACTORY_SEQUENCE:-}" ] || fail "TINNOX_FACTORY_SEQUENCE must be set for a release (README.md 19.1)"
  export TINNOX_FACTORY_SEQUENCE
  tag=${TINNOX_RELEASE_TAG:-}
  # Letters, digits, dots and hyphens only: the tag becomes part of file names and the title.
  if ! printf '%s' "$tag" | grep -Eq '^player-image-v[0-9][0-9A-Za-z.-]{0,63}$'; then
    fail "TINNOX_RELEASE_TAG must be player-image-v<version>, for example player-image-v1.0.0; it is '$tag'"
  fi
  tagged=$(git -C "$here" rev-parse -q --verify "refs/tags/$tag^{commit}" || true)
  [ -n "$tagged" ] || fail "there is no tag $tag in this checkout"
  [ "$tagged" = "$(git -C "$here" rev-parse HEAD)" ] || fail "the tag $tag is not on HEAD"
  # Against an accident only: the tagged commit's own copy of this script could drop it.
  git -C "$here" rev-parse -q --verify refs/remotes/origin/main > /dev/null ||
    fail "this checkout has no origin/main to check the commit against (git fetch origin main)"
  git -C "$here" merge-base --is-ancestor HEAD refs/remotes/origin/main ||
    fail "HEAD is not on origin/main; a release is built from a merged commit only"
  [ -z "$(git -C "$here" status --porcelain)" ] || fail "the working tree has changes; a release is built from the tagged commit only"
  label=$tag
  pubkey=${TINNOX_RELEASE_PUBKEY:-}
  if [ -n "$pubkey" ]; then
    lines=$(printf '%s\n' "$pubkey" | grep -c .)
    [ "$lines" -eq 1 ] || fail "TINNOX_RELEASE_PUBKEY must be one public key line; it has $lines lines"
    printf '%s\n' "$pubkey" > "$keys/authorized.pub"
    variants="field test"
  else
    echo "ci.sh: TINNOX_RELEASE_PUBKEY is empty: the field image only"
    variants=field
  fi
else
  label="check-$(git -C "$here" describe --always --dirty --abbrev=12 2> /dev/null || echo unknown)"
  # A key nobody holds: the private half is gone before the build starts.
  ssh-keygen -q -t ed25519 -N '' -C tinnox-ci-throwaway -f "$keys/throwaway"
  rm -f "$keys/throwaway"
  mv "$keys/throwaway.pub" "$keys/authorized.pub"
  variants="field test"
  # Trust files nobody can sign with (README.md 19.4): a development root for the test build, a
  # plain root for the field build, which refuses a development root. A host that is never
  # resolved, so the images can fetch nothing.
  "$here/make-throwaway-trust.sh" "$keys/trust-test" development "$api"
  "$here/make-throwaway-trust.sh" "$keys/trust-field" root "$api"
  export TINNOX_FILE_HOST=https://player-releases.invalid
  unset TINNOX_FACTORY_SEQUENCE
fi

rm -rf "$ci"
mkdir -p "$release" "$metadata" "$texts"
# Check mode: the Wi-Fi backstop's decisions first, without a device (README.md 15.3), and the web
# window's units started under a real systemd, which no build check does (README.md 20.14).
if [ "$mode" = check ]; then
  "$here/test-wifi-backstop.sh"
  "$here/test-web-units.sh"
  took "the Wi-Fi backstop's and the web window's units"
fi

# What the inspection (read by build.sh from the finished image file) must say of a variant.
expect() { # variant, then lines that must appear in its inspection.txt
  local variant=$1 line
  shift
  for line in "$@"; do
    grep -qxF -- "$line" "$here/out/$variant/inspection.txt" ||
      fail "the $variant image's inspection lacks the line '$line'"
  done
}

# pi-card-writes.sh measures the card's writes on a bench Pi and never runs here (README.md 17.9,
# check 8): its syntax at least, the part that runs on the device included.
bash -n "$here/pi-card-writes.sh" || fail "pi-card-writes.sh does not parse"
"$here/pi-card-writes.sh" --print-remote | bash -n || fail "the device part of pi-card-writes.sh does not parse"
# pi-checks.sh runs the checks of README.md 19.9 on a bench Pi and never runs here either.
bash -n "$here/pi-checks.sh" || fail "pi-checks.sh does not parse"
"$here/pi-checks.sh" --print-remote | bash -n || fail "the device part of pi-checks.sh does not parse"
# pi-touch-bench.sh tries flags on a bench Pi with a touch panel (README.md section 21): the same.
bash -n "$here/pi-touch-bench.sh" || fail "pi-touch-bench.sh does not parse"
"$here/pi-touch-bench.sh" --print-remote | bash -n || fail "the device part of pi-touch-bench.sh does not parse"
# pi-touch-gestures.sh plays the escape list's gestures there (21.6). --check plays them against nothing.
bash -n "$here/pi-touch-gestures.sh" || fail "pi-touch-gestures.sh does not parse"
"$here/pi-touch-gestures.sh" --check || fail "pi-touch-gestures.sh plays something a touch panel cannot do"

# The size budget, recipe/policy/size.budget. Report only for now: check-size.sh refuses nothing,
# and what it finds past a warning or a limit goes into the notes.
judge_size() { # a directory of out/, then its compressed image once there is one
  "$here/check-size.sh" "$1" "$here/out/$1/inspection.txt" ${2:+"$2"}
}

# The packages: the names are the reviewed ones; the manifest, which is published, is the image's own
# dpkg record; and dpkg leaves out of the image what the build's trim layers say, by their files, and
# nothing else. mmdebstrap writes the filters into the one file 99mmdebstrap.
notes_names=''
judge_packages() { # a directory of out/
  local inspection="$here/out/$1/inspection.txt" said filters file=none
  # shellcheck disable=SC2086 # nothing, or the one word --notice
  said=$("$here/check-names.sh" $names_notice "$1" "$here/out/$1/manifest" "$inspection") ||
    fail "the $1 image's packages are not the reviewed ones"
  printf '%s\n' "$said"
  case $said in
    ::warning*) notes_names="$notes_names
- The $1 image's packages are not the reviewed names: ${said##*::}" ;;
  esac
  grep -qE "^package manifest: equals the image's dpkg status \([0-9]+ packages\)\$" "$inspection" ||
    fail "the $1 image's manifest is not the packages in the image"
  filters=$("$here/expected-filters.sh" "$1") || fail "the $1 image's trim layers have no list of filters"
  [ -z "$filters" ] || file=99mmdebstrap
  [ "$(sed -n 's/^dpkg filter: //p' "$inspection")" = "${filters:-none}" ] ||
    fail "the $1 image's dpkg filters are not the ones of its trim layers (expected-filters.sh $1)"
  [ "$(sed -n 's/^dpkg configuration file: //p' "$inspection")" = "$file" ] ||
    fail "the $1 image's dpkg configuration folder holds other files than its trim layers make: $file"
}

# The libraries that Chromium opens by name, as the build recorded them: each has its reviewed class.
opens_differ=no
judge_opens() { # a directory of out/
  local said
  # shellcheck disable=SC2086 # nothing, or the one word --notice
  said=$("$here/check-opens.sh" $names_notice "$1" "$here/out/$1/chromium-opens.actual") ||
    fail "the libraries the $1 image's Chromium opens by name are not the reviewed ones"
  printf '%s\n' "$said"
  case $said in
    ::warning*) opens_differ=yes notes_names="$notes_names
- The libraries the $1 image's Chromium opens by name are not the reviewed ones: ${said##*::}" ;;
  esac
}

# What a Pi 5 starts from: the boot partition's files, the VideoCore ones among them, and config.txt
# as recipe/policy/config.txt.reviewed has it (inspect-image.sh takes its lines the same way).
judge_boot() { # a directory of out/
  local config
  grep -qE '^boot partition files: [0-9]+, as the kernel package and the recipe give them$' "$here/out/$1/inspection.txt" ||
    fail "the $1 image's boot partition holds other files than its kernel package and the recipe give"
  config=$(grep -vE '^(#|[[:space:]]*$)' "$here/recipe/policy/config.txt.reviewed")
  expect "$1" 'VideoCore boot firmware on the boot partition: 17 files' \
    "config.txt reviewed lines: $(printf '%s\n' "$config" | grep -c .), SHA-256 $(printf '%s\n' "$config" | sha256 | cut -d' ' -f1)"
}

# A test of a finished image. Its container has out/<build> read-only and no network, and writes to
# out/tests/<build>/ alone; from there only the verdicts are kept, also of a test that fails.
run_test() { # a directory of out/, the test's name for its files, then the test
  local build=$1 kind=$2 results="$here/out/tests/$1" rc=0
  shift 2
  "$@" || rc=$?
  if [ "$rc" -eq 0 ] || [ -f "$results/$kind.tests.txt" ]; then
    { echo "== $kind" && cat "$results/$kind.tests.txt"; } >> "$texts/tinnox-player-$build-$label.tests.txt"
    "$here/keep-metadata.sh" "$texts" "$metadata" ||
      fail "what the $build image's test '$kind' left is not kept; the test ended with status $rc"
  fi
  if [ "$rc" -ne 0 ]; then
    # What the guest reported, for a run whose files nobody can fetch. It holds made-up setup values
    # only: ci.sh builds no image with a Wi-Fi profile.
    [ ! -f "$results/$kind.report.txt" ] || sed 's/^/report: /' "$results/$kind.report.txt"
    fail "the $build image fails its test '$kind' (${1##*/})"
  fi
  took "$build: test '$kind'"
}

for variant in $variants; do
  df -h "$here" || true # the runner's free space, for a build that runs out of it
  trust_dir=''
  [ "$mode" = release ] || trust_dir="$keys/trust-$variant"
  if [ "$variant" = test ]; then
    TINNOX_TRUST_DIR=$trust_dir TINNOX_SSH_PUBKEY="$keys/authorized.pub" "$here/build.sh" test
    expect test 'present  /usr/sbin/sshd' 'present  /usr/sbin/avahi-daemon' \
      'present  /etc/ssh/sshd_config.d/01pubkey-only.conf' \
      'Wi-Fi WPA3 (SAE): off (brcmfmac.feature_disable=0x2282000)'
  else
    TINNOX_TRUST_DIR=$trust_dir "$here/build.sh" field
    expect field 'absent   /usr/sbin/sshd' 'absent   /usr/sbin/avahi-daemon' \
      'absent   /etc/ssh/sshd_config.d/01pubkey-only.conf' \
      'Wi-Fi WPA3 (SAE): driver default'
    ! grep -q 'brcmfmac.feature_disable' "$here/out/field/inspection.txt" ||
      fail "the field image's kernel command line turns the Wi-Fi driver's WPA3 off"
  fi
  judge_size "$variant"
  judge_packages "$variant"
  judge_opens "$variant"
  # How the file systems were made: the boot volume as recipe/image/tinnox-data/genimage.cfg.in asks,
  # and the ext4 features, which mke2fs takes from the build container's own /etc/mke2fs.conf.
  ext4_features='has_journal ext_attr resize_inode dir_index orphan_file filetype extent 64bit flex_bg metadata_csum_seed sparse_super large_file dir_nlink extra_isize metadata_csum'
  expect "$variant" 'boot volume: FAT32, 4096-byte clusters' \
    "root file system features: $ext4_features" "data file system features: $ext4_features"
  expect "$variant" 'present  /usr/lib/systemd/system/tinnox-grow-data.service'
  # Both builds have the kiosk session, enabled at boot, with no remote debugging port
  # (README.md section 14).
  expect "$variant" 'present  /usr/bin/chromium' 'present  /usr/bin/labwc' \
    'present  /usr/lib/systemd/system/tinnox-compositor.service' \
    'present  /usr/lib/systemd/system/tinnox-browser.service' \
    'present  /etc/systemd/system/graphical.target.wants/tinnox-compositor.service' \
    'present  /etc/chromium/policies/managed/tinnox-kiosk.json' \
    'Chromium policy: valid JSON' \
    'policy RemoteDebuggingAllowed: false' 'policy DeveloperToolsAvailability: 2' \
    'policy URLBlocklist: ["file://*", "chrome://*", "chrome-untrusted://*", "chrome-extension://*", "devtools://*", "view-source:*", "*"]' \
    'policy AllowFileSelectionDialogs: false' 'policy PrintingEnabled: false' \
    'policy DownloadRestrictions: 3' 'policy ExtensionInstallBlocklist: ["*"]' \
    'policy IncognitoModeAvailability: 1' 'policy BrowserGuestModeEnabled: false' \
    'policy BrowserAddPersonEnabled: false' 'policy TaskManagerEndProcessEnabled: false' \
    '  graphical.target.wants/tinnox-compositor.service'
  grep -Eq '^TINNOX_PLAYER_URL=(https://|http://127\.0\.0\.1:)' "$here/out/$variant/inspection.txt" ||
    fail "the $variant image has no valid player address"
  # The supervisor and the device player of step 11, with step 12's watchdog actions (README.md
  # section 17), started by the launcher of step 15 (section 19): the files, built for the test
  # environment's API (images from CI never talk to another; the setup of step 14 names it,
  # README.md 18.4), the kiosk on the supervisor's address with the allowlist, the unit as its own
  # user starting the launcher with the reviewed settings, on 127.0.0.1:7421 only, its directories
  # on /data its own with mode 0700, the two path units and the nightly restart.
  # shellcheck disable=SC2016 # kiosk-browser's lines, unexpanded
  expect "$variant" 'TINNOX_PLAYER_URL=http://127.0.0.1:7421/' \
    'kiosk-browser loopback, in RAM: profile=$XDG_RUNTIME_DIR/chromium' \
    'kiosk-browser loopback, in RAM: cache=$XDG_RUNTIME_DIR/chromium-cache' \
    'kiosk-browser loopback, in RAM: XDG_CONFIG_HOME=$XDG_RUNTIME_DIR/config' \
    'kiosk-browser loopback, fallback on the card: profile=/data/kiosk/chromium' \
    'kiosk-browser loopback, fallback on the card: cache=/data/kiosk/chromium-cache' \
    'policy URLAllowlist: ["http://127.0.0.1:7421", "data:*", "https://*"]' \
    'present  /usr/bin/node' 'present  /opt/tinnox/launcher/launcher.mjs' 'present  /opt/tinnox/BUILD-INFO' \
    'present  /opt/tinnox/fetcher/fetcher.mjs' 'present  /usr/lib/systemd/system/tinnox-fetcher.service' \
    'present  /etc/systemd/system/multi-user.target.wants/tinnox-fetcher.service' \
    'present  /opt/tinnox/trust/roots.json' 'present  /opt/tinnox/trust/keyset.json' 'present  /opt/tinnox/image-features' \
    'present  /opt/tinnox/factory/release.json' 'present  /opt/tinnox/factory/supervisor/main.js' \
    'present  /opt/tinnox/factory/supervisor/release-config.json' 'present  /opt/tinnox/factory/bundle/index.html' \
    'absent   /usr/lib/tinnox/supervisor' 'absent   /usr/share/tinnox/player' \
    'present  /usr/lib/systemd/system/tinnox-supervisor.service' \
    'present  /etc/systemd/system/multi-user.target.wants/tinnox-supervisor.service' \
    'present  /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf' \
    'present  /etc/systemd/system/paths.target.wants/tinnox-watchdog-browser.path' \
    'present  /etc/systemd/system/paths.target.wants/tinnox-watchdog-reboot.path' \
    'present  /etc/systemd/system/timers.target.wants/tinnox-browser-nightly.timer' \
    'present  /usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-supervisor.conf' \
    "build-info api_origin: $api" 'launcher/launcher.mjs in the image: the SHA-256 of BUILD-INFO' \
    'fetcher/fetcher.mjs in the image: the SHA-256 of BUILD-INFO' \
    'trust/roots.json in the image: the SHA-256 of BUILD-INFO' 'trust/keyset.json in the image: the SHA-256 of BUILD-INFO' \
    "player connect-src 'self' $api" \
    'tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf: Environment='"'"'TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND=["/usr/bin/touch","/run/tinnox-watchdog/restart-browser"]'"'" \
    'tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf: Environment='"'"'TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND=["/usr/bin/touch","/run/tinnox-watchdog/restart-device"]'"'" \
    'tinnox-watchdog-browser.path: PathExists=/run/tinnox-watchdog/restart-browser' \
    'tinnox-watchdog-browser.service: ExecStart=/usr/bin/systemctl restart tinnox-browser.service' \
    'tinnox-watchdog-reboot.path: PathExists=/run/tinnox-watchdog/restart-device' \
    'tinnox-watchdog-reboot.service: ExecStart=/usr/bin/systemctl --no-block reboot' \
    'tinnox-browser-nightly.timer: OnCalendar=*-*-* 03:30:00' \
    'user tinnox-supervisor: other groups: none' \
    'user tinnox-fetcher: other groups: none' 'group tinnox-fetcher: members: none' \
    "factory release file host: ${TINNOX_FILE_HOST%/}" "fetcher file host: the factory release's" \
    'data /releases: mode 0700, owner tinnox-supervisor' 'data /update: mode 0700, owner tinnox-supervisor' \
    'data /player: mode 0700, owner tinnox-supervisor' \
    'data /supervisor: mode missing, owner missing' 'data /log/supervisor: mode missing, owner missing' \
    '  multi-user.target.wants/tinnox-supervisor.service' '  multi-user.target.wants/tinnox-fetcher.service' \
    '  paths.target.wants/tinnox-watchdog-browser.path' '  paths.target.wants/tinnox-watchdog-reboot.path' \
    '  timers.target.wants/tinnox-browser-nightly.timer'
  # The unit's reviewed lines, the same list the build guard holds the image's unit to
  # (reviewed-unit.lines of the layer), each read back from the finished image; the unit's API
  # origin is this run's.
  reviewed_lines=0
  while IFS= read -r line; do
    case $line in '' | '#'*) continue ;; esac
    reviewed_lines=$((reviewed_lines + 1))
    expect "$variant" "tinnox-supervisor.service: $(printf '%s\n' "$line" | sed "s|@TINNOX_API_ORIGIN@|$api|")"
  done < "$here/recipe/layer/tinnox-supervisor.d/reviewed-unit.lines"
  [ "$reviewed_lines" -ge 32 ] || fail "reviewed-unit.lines holds $reviewed_lines lines; the reviewed unit has 32"
  # No test limits, no data or bundle directory and no other Node for the launcher; and the
  # packet filter is exactly the two reviewed lines, every packet but loopback dropped (README.md
  # 19.2; board card CMS-63 closes RES-113 with it): a third line could open a way round the
  # fetcher.
  ! grep -Eq '^tinnox-supervisor\.service: (Environment=TINNOX_(LAUNCHER_TEST_LIMITS|LAUNCHER_NODE|SUPERVISOR_DATA_DIR|SUPERVISOR_BUNDLE_DIR)=|EnvironmentFile=|PassEnvironment=|UnsetEnvironment=|PrivateNetwork=)' \
    "$here/out/$variant/inspection.txt" || fail "the $variant image's unit sets what the launcher must not get"
  [ "$(grep -E '^tinnox-supervisor\.service(\.d/[^:]*)?: IP(Address|Ingress|Egress)[A-Za-z]*=' "$here/out/$variant/inspection.txt" | LC_ALL=C sort | tr '\n' '|')" = \
    'tinnox-supervisor.service: IPAddressAllow=localhost|tinnox-supervisor.service: IPAddressDeny=any|' ] ||
    fail "the $variant image's supervisor unit does not drop every packet but loopback with exactly IPAddressDeny=any and IPAddressAllow=localhost"
  # The fetcher's unit (README.md 19.11), by its own reviewed lines: its two addresses are this
  # run's API origin and the factory release's file host, its settings exactly its three, and
  # nothing filters its packets or hands it settings from elsewhere.
  fetcher_lines=0
  while IFS= read -r line; do
    case $line in '' | '#'*) continue ;; esac
    fetcher_lines=$((fetcher_lines + 1))
    expect "$variant" "tinnox-fetcher.service: $(printf '%s\n' "$line" | sed -e "s|@TINNOX_API_ORIGIN@|$api|" -e "s|@TINNOX_FILE_BASE@|${TINNOX_FILE_HOST%/}|")"
  done < "$here/recipe/layer/tinnox-supervisor.d/reviewed-fetcher-unit.lines"
  [ "$fetcher_lines" -ge 42 ] || fail "reviewed-fetcher-unit.lines holds $fetcher_lines lines; the reviewed unit has 42"
  # And nothing beside them: every setting of the fetcher's unit is a reviewed line.
  [ "$(grep -c '^tinnox-fetcher\.service: ' "$here/out/$variant/inspection.txt")" = "$fetcher_lines" ] ||
    fail "the $variant image's fetcher unit has a setting that is not one of its reviewed lines"
  [ "$(grep -c '^tinnox-fetcher\.service: Environment=' "$here/out/$variant/inspection.txt")" = 3 ] ||
    fail "the $variant image's fetcher unit has other settings than its three"
  ! grep -Eq '^tinnox-fetcher\.service: (EnvironmentFile=|PassEnvironment=|UnsetEnvironment=|PrivateNetwork=|IP(Address|Ingress|Egress)[A-Za-z]*=|ReadWritePaths=|SupplementaryGroups=|ExecStartPre=|ExecStartPost=)' \
    "$here/out/$variant/inspection.txt" || fail "the $variant image's fetcher unit has a setting the reviewed unit does not"
  # Nobody could hand the manager test limits from the kernel command line (README.md 19.7).
  awk '/^== cmdline.txt/ { getline; found = 1; bad = ($0 ~ /systemd\.setenv|TINNOX_/) } END { exit !(found && !bad) }' \
    "$here/out/$variant/inspection.txt" || fail "the $variant image's kernel command line sets an environment"
  # The updates of step 15 (README.md section 19), from the image check's own lines: build.sh ran
  # it, the device's readers, on /opt/tinnox as the finished image file holds it, for this product,
  # origin and variant, and it ended with ok. So the roots read (a development root only on the
  # test build), the key set counts under them and admits a release key for this image, and the
  # factory release is whole, unsigned and for this origin. The throwaway trust of check mode is
  # known exactly; the committed trust of a release is whatever the owner made (trust/README.md).
  expect "$variant" 'image-check: ok'
  if [ "$mode" = check ] && [ "$variant" = test ]; then
    expect test 'image-check: roots: 1, threshold 1, development roots: 1'
  fi
  if [ "$variant" = field ]; then
    grep -Eq '^image-check: roots: [1-8], threshold [1-8], development roots: 0$' "$here/out/field/inspection.txt" ||
      fail "the field image's roots hold a development root"
  fi
  grep -Eq '^image-check: key set: version [0-9]+, [0-9]+ keys, [1-9][0-9]* active for this image above sequence [0-9]+, floor [0-9]+$' \
    "$here/out/$variant/inspection.txt" || fail "the $variant image's key set admits no release key for it"
  grep -Eq "^image-check: factory: sequence [0-9]+, version [^,]+, manifest [0-9a-f]{64}, [0-9]+ files, [0-9]+ bytes, state writes [0-9]+, node $(printf '%s' "$node_major_minor" | sed 's/[.]/\\./'), launcher protocol [0-9]+\$" \
    "$here/out/$variant/inspection.txt" || fail "the $variant image's factory release is not one the image check read"
  # BUILD-INFO holds its records only: no list of files under names the image does not have.
  ! grep -Eq '^build-info (files:|[0-9a-f]{64} )' "$here/out/$variant/inspection.txt" ||
    fail "the $variant image's BUILD-INFO lists files"
  grep -Eq '^/opt/tinnox read from the image for the image check: [0-9]+ files$' "$here/out/$variant/inspection.txt" ||
    fail "the $variant image's /opt/tinnox could not be read back"
  # The image's features (README.md 19.12, board card CMS-82; since CMS-18 with the two web
  # features, 20.8), root's with mode 0644, and the image check read the file as the device does,
  # beside the trust directory.
  expect "$variant" 'image features file: fetcher-1 web-frame-1 web-window-1' 'image features file mode: 0644, owner 0' \
    'image-check: image features: fetcher-1, web-frame-1, web-window-1'
  # Web pages on screens (CMS-18, README.md section 20), every switch on: the two browsers' chains
  # of the firewall and the unit that keeps their sets; the web window's user, units, programs
  # and policy, with the lines each control of the design hangs on; root's request path enabled
  # and the web unit itself never; the supervisor's four settings; labwc's rule by the restricted
  # socket; the kiosk lockdown; and the kiosk browser's flags and policy.
  expect "$variant" '  meta skuid 944 jump web_out' '  meta skuid "kiosk" jump kiosk_out' \
    'firewall out for tinnox-web (uid 944): the name servers on port 53, TCP and UDP 443 to addresses neither special nor connected; loopback and the rest dropped and counted' \
    'firewall out for kiosk: loopback to port 7421 only, the name servers on port 53, anything to addresses neither special nor connected; the rest dropped and counted' \
    '  elements = { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.88.99.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/3 }' \
    '  elements = { ::/96, ::ffff:0:0/96, 64:ff9b::/96, 64:ff9b:1::/48, 100::/64, 2001::/23, 2001:db8::/32, 2002::/16, fc00::/7, fe80::/10, ff00::/8 }' \
    'present  /usr/lib/systemd/system/tinnox-firewall-sets.service' \
    'present  /etc/systemd/system/multi-user.target.wants/tinnox-firewall-sets.service' \
    'present  /usr/libexec/tinnox/firewall-sets' \
    'present  /usr/lib/systemd/system/tinnox-web.service' 'present  /usr/lib/systemd/system/tinnox-web-display.service' \
    'present  /usr/lib/systemd/system/tinnox-web-show.service' 'present  /usr/lib/systemd/system/tinnox-web-player.service' \
    'present  /usr/lib/systemd/system/tinnox-web-request.path' 'present  /usr/lib/systemd/system/tinnox-web-request.service' \
    'present  /usr/lib/systemd/system/tinnox-web-lease.service' \
    'present  /etc/systemd/system/paths.target.wants/tinnox-web-request.path' \
    'present  /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf' \
    'present  /usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-web.conf' \
    'present  /usr/libexec/tinnox/web-window' 'present  /usr/libexec/tinnox/web-output-width' \
    'present  /usr/libexec/tinnox/web-root' 'present  /usr/libexec/tinnox/web-display' \
    'present  /usr/libexec/tinnox/web-memory' \
    'present  /usr/share/tinnox/web/policy/tinnox-web.json' 'present  /var/lib/tinnox-web' \
    'absent   /etc/systemd/system/multi-user.target.wants/tinnox-web.service' \
    'user tinnox-web: uid 944, gid 944, home /nonexistent, shell /usr/sbin/nologin' \
    'tinnox-web.service: User=tinnox-web' \
    'tinnox-web.service: BindsTo=tinnox-supervisor.service tinnox-compositor.service tinnox-web-display.service tinnox-web-lease.service' \
    'tinnox-web.service: StartLimitIntervalSec=0' \
    'tinnox-web.service: Environment=WAYLAND_DISPLAY=/run/tinnox-web-display/wayland' \
    'tinnox-web.service: ExecStartPre=/usr/libexec/tinnox/web-memory' \
    'tinnox-web.service: ExecStartPre=/usr/libexec/tinnox/web-window check' \
    'tinnox-web.service: ExecStart=/usr/libexec/tinnox/web-window run' \
    'tinnox-web.service: KillMode=control-group' 'tinnox-web.service: KillSignal=SIGKILL' 'tinnox-web.service: TimeoutStopSec=2' \
    'tinnox-web.service: SuccessExitStatus=SIGKILL' 'tinnox-web.service: OOMPolicy=stop' \
    'tinnox-web.service: TemporaryFileSystem=/var/lib/tinnox-web:size=256M,mode=0700,uid=944,gid=944,nosuid,nodev,noexec' \
    'tinnox-web.service: TemporaryFileSystem=/run:ro,mode=0755,nosuid,nodev,noexec' \
    'tinnox-web.service: PrivateTmp=yes' 'tinnox-web.service: PrivateIPC=yes' 'tinnox-web.service: RemoveIPC=yes' \
    'tinnox-web.service: IPAddressDeny=localhost link-local multicast' 'tinnox-web.service: SocketBindDeny=any' \
    'tinnox-web.service: RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6' \
    'tinnox-web.service: MemoryMax=1536M' 'tinnox-web.service: CPUQuota=200%' 'tinnox-web.service: TasksMax=768' \
    'tinnox-web.service: OOMScoreAdjust=500' 'tinnox-web.service: PrivateDevices=yes' \
    'tinnox-web.service: ProtectSystem=strict' 'tinnox-web.service: InaccessiblePaths=/data' 'tinnox-web.service: ProtectProc=invisible' \
    'tinnox-web.service: BindReadOnlyPaths=/usr/share/tinnox/web/policy:/etc/chromium/policies/managed' \
    'tinnox-web.service: BindReadOnlyPaths=/run/tinnox-web /run/tinnox-web-display' \
    'tinnox-web-request.path: PathExists=/run/tinnox-web-request/trigger' 'tinnox-web-request.path: Unit=tinnox-web-request.service' \
    'tinnox-web-request.service: ExecStart=/usr/libexec/tinnox/web-root request' 'tinnox-web-request.service: StartLimitIntervalSec=0' \
    'tinnox-web-lease.service: ExecStart=/usr/libexec/tinnox/web-root lease' 'tinnox-web-lease.service: StopWhenUnneeded=yes' \
    'tinnox-web-lease.service: ExecStopPost=/usr/libexec/tinnox/web-root ended' \
    'present  /usr/lib/tmpfiles.d/tinnox-web.conf' \
    'tmpfiles.d/tinnox-web.conf: d /run/tinnox-web-display 2750 kiosk tinnox-web -' \
    'tmpfiles.d/tinnox-web.conf: d /run/tinnox-web 0755 root root -' \
    'tinnox-web-lease.service: StartLimitIntervalSec=0' \
    'tinnox-web-display.service: User=kiosk' 'tinnox-web-display.service: BindsTo=tinnox-compositor.service' \
    'tinnox-web-display.service: ExecStart=/usr/libexec/tinnox/web-display serve' 'tinnox-web-display.service: StartLimitIntervalSec=0' \
    'tinnox-web-show.service: User=kiosk' 'tinnox-web-show.service: ExecStart=/usr/libexec/tinnox/web-display show' \
    'tinnox-web-show.service: StartLimitIntervalSec=0' \
    'tinnox-web-player.service: User=kiosk' 'tinnox-web-player.service: ExecStart=/usr/libexec/tinnox/web-display player' \
    'tinnox-web-player.service: StartLimitIntervalSec=0' \
    'tinnox-supervisor.service.d/50-tinnox-web.conf: RuntimeDirectory=tinnox-web-request' \
    'tinnox-supervisor.service.d/50-tinnox-web.conf: RuntimeDirectoryMode=0700' \
    'tinnox-supervisor.service.d/50-tinnox-web.conf: Environment=TINNOX_SUPERVISOR_WEB_REQUEST_DIR=/run/tinnox-web-request' \
    "tinnox-supervisor.service.d/50-tinnox-web.conf: Environment='TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND=[\"/usr/bin/touch\",\"/run/tinnox-web-request/trigger\"]'" \
    'tinnox-supervisor.service.d/50-tinnox-web.conf: Environment=TINNOX_SUPERVISOR_WEB_STATE_FILE=/run/tinnox-web/state' \
    "tinnox-supervisor.service.d/50-tinnox-web.conf: Environment='TINNOX_SUPERVISOR_WEB_OWN_DOMAINS=[\"tinnox-one.com.au\"]'" \
    'web window, Chromium policy: valid JSON' 'web window, policy URLBlocklist: ["*"]' 'web window, policy URLAllowlist: ["https://*"]' \
    'web window, policy VideoCaptureAllowed: false' 'web window, policy AudioCaptureAllowed: false' \
    'web window, policy ScreenCaptureAllowed: false' 'web window, policy DefaultWebUsbGuardSetting: 2' \
    'web window, policy DefaultWebHidGuardSetting: 2' 'web window, policy DefaultSerialGuardSetting: 2' \
    'web window, policy DefaultWebBluetoothGuardSetting: 2' \
    'labwc rule for the restricted socket: <windowRule sandboxEngine="tinnox-web" serverDecoration="no" ignoreFocusRequest="yes">' \
    "kiosk user's service manager (user@kiosk.service): masked" \
    'kiosk home: bind,noexec,nosuid,nodev,nofail,x-systemd.requires-mounts-for=/data,x-systemd.after=tinnox-data-dirs.service' \
    'bind mount: /data/kiosk on /data/kiosk (bind,noexec,nosuid,nodev,nofail,x-systemd.requires-mounts-for=/data,x-systemd.after=tinnox-data-dirs.service)' \
    'kiosk-browser flag: --mute-audio' 'kiosk-browser flag: --disable-background-timer-throttling' \
    'kiosk-browser flag: --disable-renderer-backgrounding' 'kiosk-browser flag: --disable-backgrounding-occluded-windows' \
    'policy VideoCaptureAllowed: false' 'policy AudioCaptureAllowed: false' 'policy ScreenCaptureAllowed: false' \
    'policy DefaultWebUsbGuardSetting: 2' 'policy DefaultWebHidGuardSetting: 2' 'policy DefaultSerialGuardSetting: 2' \
    'policy DefaultWebBluetoothGuardSetting: 2'
  expect "$variant" 'factory manifest in BUILD-INFO: yes' \
    'data mount: ext4 rw,noatime,nosuid,nodev,x-systemd.growfs' \
    'data file system inodes per group: 512' \
    'data partition for the launcher: safe (ext4 with a journal, ordered data, barriers on, no fast_commit)'
  # The image's Node is node.pin's binary, and Debian's is not there (README.md 17.1, DEC-41).
  expect "$variant" "node: sha256 $node_sha256" 'nodejs package: none'
  expect "$variant" 'user tinnox-supervisor: uid 942, home /nonexistent, shell /usr/sbin/nologin' \
    'user tinnox-fetcher: uid 943, home /nonexistent, shell /usr/sbin/nologin' \
    'tinnox-watchdog-browser.service: TimeoutStartSec=60' 'tinnox-watchdog-reboot.service: TimeoutStartSec=60' \
    'tinnox-browser.service.d: SocketBindDeny=tcp:7421' 'tinnox-compositor.service.d: SocketBindDeny=tcp:7421' \
    'user@kiosk.service.d: SocketBindDeny=tcp:7421'
  # The hardening of step 4 (README.md section 16), all switches on: the read-only root and the
  # initramfs that sets it up, the boot partition read-only, the journal and the clock on /data,
  # no machine identity in the image, the hardware watchdog, the journal's caps, the sandbox and
  # the firewall loaded at boot with inbound dropped.
  expect "$variant" 'read-only root: overlayroot=tmpfs:recurse=0' \
    'initramfs on the boot partition: the root file system /boot/initrd.img (same SHA-256)' \
    'boot partition kernel and initramfs: as recorded on the root file system (SHA-256)' \
    'trims in force: none' 'removed after installation: none' \
    'boot partition: defaults,ro,noatime,umask=0077,errors=remount-ro' \
    'bind mount: /data/log/journal on /var/log/journal (bind,nofail,x-systemd.requires-mounts-for=/data,x-systemd.after=tinnox-data-dirs.service)' \
    'bind mount: /data/system/timesync on /var/lib/systemd/timesync (bind,nofail,x-systemd.requires-mounts-for=/data,x-systemd.after=tinnox-data-dirs.service)' \
    '/etc/machine-id size: 0' \
    '/etc/resolv.conf: regular, mode 0644, owner 0:0, settings: 0' \
    'system.conf.d/50-tinnox-watchdog.conf: RuntimeWatchdogSec=15s' \
    'journald.conf.d/50-tinnox-journal.conf: SystemMaxUse=64M' \
    'journald.conf.d/50-tinnox-journal.conf: SystemKeepFree=256M' \
    'journald.conf.d/50-tinnox-journal.conf: RuntimeMaxUse=32M' \
    'journald.conf.d/50-tinnox-journal.conf: MaxLevelStore=info' \
    'journald.conf.d/50-tinnox-journal.conf: SyncIntervalSec=1min' \
    'tinnox-browser.service.d/50-tinnox-sandbox.conf: NoNewPrivileges=yes' \
    'tinnox-compositor.service.d/50-tinnox-sandbox.conf: NoNewPrivileges=yes' \
    '  type filter hook input priority filter; policy drop;' \
    '  sysinit.target.wants/nftables.service' \
    '  sysinit.target.wants/tinnox-journal-trim.service' \
    'sysctl.d/50-tinnox-panic.conf: kernel.panic = 10' 'sysctl.d/50-tinnox-kernel.conf: kernel.sysrq = 0' \
    'sysctl.d/50-tinnox-kernel.conf: kernel.dmesg_restrict = 1' \
    'sysctl.d/50-tinnox-kernel.conf: fs.protected_symlinks = 1' \
    'sysctl.d/50-tinnox-kernel.conf: fs.protected_hardlinks = 1' \
    'sysctl.d/50-tinnox-kernel.conf: fs.protected_fifos = 1' \
    'sysctl.d/50-tinnox-kernel.conf: fs.protected_regular = 2' \
    'sysctl.d/50-tinnox-network.conf: net.ipv4.conf.*.accept_redirects = 0' \
    'sysctl.d/50-tinnox-network.conf: net.ipv4.conf.*.secure_redirects = 0' \
    'sysctl.d/50-tinnox-network.conf: net.ipv6.conf.*.accept_redirects = 0' \
    'sysctl.d/50-tinnox-network.conf: net.ipv4.conf.*.rp_filter = 2' \
    'sysctl.d/50-tinnox-network.conf: net.ipv4.conf.*.accept_source_route = 0' \
    '  icmp type redirect drop' '  icmpv6 type mld-listener-query ip6 saddr fe80::/10 accept' \
    'user@kiosk.service.d/50-tinnox-sandbox.conf: NoNewPrivileges=yes' \
    '  icmp type echo-request accept' \
    '  meta skuid 942 jump supervisor_out' '  meta skuid 943 jump fetcher_out' '  counter drop' \
    'firewall out for tinnox-supervisor (uid 942): loopback only; the rest dropped and counted' \
    "firewall out for tinnox-fetcher (uid 943): port 53, TCP 443 and the API port 443; the rest dropped and counted, the supervisor's port too" \
    '  meta nfproto ipv4 udp sport 67 udp dport 68 accept' \
    'policy ComponentUpdatesEnabled: false' 'policy SafeBrowsingProtectionLevel: 0' \
    'policy NetworkPredictionOptions: 2' 'policy DnsOverHttpsMode: "off"' 'policy BackgroundModeEnabled: false'
  # A failure before systemd runs restarts the board (panic=10 on the kernel command line).
  awk '/^== cmdline.txt/ { getline; found = 1; ok = (" " $0 " " ~ / panic=10 /) } END { exit !(found && ok) }' \
    "$here/out/$variant/inspection.txt" || fail "the $variant image's kernel command line lacks panic=10"
  # The kernel's memory controller is asked for, once, and nothing turns it off again: without it
  # the web window's MemoryMax= is not in force on the Pi (README.md 20.2).
  expect "$variant" 'kernel memory controller: asked for (cgroup_enable=memory)'
  if [ "$variant" = test ]; then
    expect test '  add rule inet tinnox input tcp dport 22 accept' '  add rule inet tinnox input udp dport 5353 accept'
  else
    # The field build's firewall has no additions: the line after the heading is "  none".
    awk 'next_line { ok = ($0 == "  none"); next_line = 0; seen = 1 }
         /^firewall additions/ { next_line = 1 }
         END { exit !(seen && ok) }' \
      "$here/out/field/inspection.txt" || fail "the field image's firewall lets something in"
  fi
  # Every directory under /data that a unit needs is made on the mounted /data by
  # tinnox-data-dirs.service, which those units want (never require), never by
  # systemd-tmpfiles-setup, and nothing is left on the root under the mount point (README.md
  # section 14.8); no key press reaches the kiosk, logind or the console, and Ctrl+Alt+Del
  # restarts nothing; a blocked Wi-Fi profile is brought up again (15.1).
  expect "$variant" 'tinnox-data-dirs.service: RequiresMountsFor=/data' \
    'tinnox-data-dirs.service: ExecStartPre=/usr/bin/mountpoint -q /data' \
    "tinnox-data-dirs.service: ExecStart=/bin/sh -c 'exec /usr/bin/systemd-tmpfiles --create /usr/lib/tinnox/data-dirs.d/*.conf'" \
    'data-dirs.d/tinnox-kiosk.conf: d /data/tinnox 0755 root root -' \
    'data-dirs.d/tinnox-kiosk.conf: d /data/kiosk 0700 kiosk kiosk -' \
    'data-dirs.d/tinnox-supervisor.conf: d /data/releases 0700 tinnox-supervisor tinnox-supervisor -' \
    'data-dirs.d/tinnox-supervisor.conf: d /data/update 0700 tinnox-supervisor tinnox-supervisor -' \
    'data-dirs.d/tinnox-supervisor.conf: d /data/player 0700 tinnox-supervisor tinnox-supervisor -' \
    'data-dirs.d/tinnox-hardening.conf: d /data/log/journal 2755 root systemd-journal -' \
    'data-dirs.d/tinnox-hardening.conf: d /data/system/timesync 0755 systemd-timesync systemd-timesync -' \
    'tinnox-compositor.service: RequiresMountsFor=/data' 'tinnox-compositor.service: Wants=tinnox-data-dirs.service' \
    'tinnox-compositor.service: After=tinnox-data-dirs.service' \
    'tinnox-browser.service: RequiresMountsFor=/data' 'tinnox-browser.service: Wants=tinnox-data-dirs.service' \
    'tinnox-browser.service: After=tinnox-data-dirs.service' \
    'tmpfiles.d lines under /data: none' 'root partition /data (under the mount point): empty' \
    'data /kiosk: mode 0700, owner kiosk' \
    'kiosk key presses: ignored (90-tinnox-kiosk-no-keys.rules: libinput, inhibited, no power-switch tag)' \
    'logind: HandlePowerKeyLongPress=ignore' 'logind: HandleRebootKey=ignore' \
    'logind: HandleRebootKeyLongPress=ignore' 'logind: HandleSuspendKey=ignore' 'logind: HandleSuspendKeyLongPress=ignore' \
    'logind: HandleHibernateKey=ignore' 'logind: HandleHibernateKeyLongPress=ignore' \
    'logind: RuntimeDirectorySize=256M' \
    'ctrl-alt-del.target: masked' 'system.conf.d/50-tinnox-kiosk.conf: CtrlAltDelBurstAction=none' \
    'tinnox-compositor.service: ExecStartPre=-+/usr/bin/chvt 1' 'tinnox-wifi-backstop.service: enabled' \
    'tinnox-wifi-driver@.service: ExecStart=/usr/libexec/tinnox/wifi-driver %i' \
    'tinnox-wifi-driver@.service: CapabilityBoundingSet=CAP_SYS_MODULE' \
    'kiosk pointer: not drawn (cursor theme tinnox-none, one transparent pixel)' \
    'NetworkManager: autoconnect-retries-default=0' 'NetworkManager: connection.auth-retries=0' \
    'NetworkManager.service.d: ExecStartPre=-/usr/libexec/tinnox/nm-known-profiles'
  # The kiosk's two units' OOMPolicy (README.md 20.12; Michael's decisions of 15 December 2026,
  # 20.13 item 8): stop on the browser's, held, so an OOM kill restarts the browser about 1 s
  # after the unit has stopped (TimeoutStopSec=10 at most); continue on the compositor's, so
  # one loses only that process. Once in each unit.
  expect "$variant" 'tinnox-compositor.service: OOMPolicy=continue' 'tinnox-browser.service: OOMPolicy=stop'
  for u in tinnox-compositor tinnox-browser; do
    [ "$(grep -cE "^$u\.service: [[:space:]]*OOMPolicy[[:space:]]*=" "$here/out/$variant/inspection.txt")" = 1 ] ||
      fail "the $variant image's $u.service does not set OOMPolicy= exactly once"
  done
  # The device setup of step 14 (README.md section 18): run at every boot before NetworkManager,
  # the supervisor and the kiosk; the image is for the test environment and writes the supervisor's
  # address when /data has none; the boot partition carries the example and no setup file of its
  # own, and is root's only (the hardening section's boot partition line, above).
  expect "$variant" 'tinnox-setup.service: enabled' '  sysinit.target.wants/tinnox-setup.service' \
    'tinnox-setup.service: DefaultDependencies=no' 'tinnox-setup.service: After=local-fs.target' \
    'tinnox-setup.service: Before=sysinit.target NetworkManager.service tinnox-supervisor.service tinnox-compositor.service tinnox-browser.service shutdown.target' \
    'tinnox-setup.service: ExecStart=/usr/libexec/tinnox/device-setup' \
    'image environment: test' 'setup default address: TINNOX_PLAYER_URL=http://127.0.0.1:7421/' \
    'boot partition tinnox-setup.example.txt: present' 'boot partition tinnox-setup.txt: none'
  # The board's own power button (power_button, README.md section 14.8): it powers the test build
  # off, for the bench; the field build ignores it (decision of 4 December 2026, delegated by the
  # owner), since a field sign switched off by one press stays dark until someone visits.
  if [ "$variant" = test ]; then
    expect test 'logind: HandlePowerKey=poweroff' \
      'board power button: powers the device off (logind HandlePowerKey=poweroff, the button watched)'
  else
    expect field 'logind: HandlePowerKey=ignore' \
      'board power button: ignored (logind HandlePowerKey=ignore, HandlePowerKeyLongPress=ignore; shut off like every device with keys)'
  fi
  if [ "$variant" = test ]; then
    expect test 'data-dirs.d/tinnox-ssh-hostkeys.conf: d /data/system/ssh/etc/ssh 0700 root root -' \
      'tinnox-ssh-hostkeys.service: Wants=tinnox-data-dirs.service' \
      'tinnox-ssh-hostkeys.service: After=local-fs.target tinnox-data-dirs.service'
  fi
  # The image never updates the bootloader by itself (README.md section 13).
  expect "$variant" 'rpi-eeprom-update.service: masked' \
    'rpi-eeprom-update.service enabled by: none' \
    'staged bootloader update on the boot partition: none'
  judge_boot "$variant"
  # No Wi-Fi profile: the line after the heading is "  none".
  awk 'next_line { ok = ($0 == "  none"); next_line = 0; seen = 1 }
       /^Wi-Fi profiles/ { next_line = 1 }
       END { exit !(seen && ok) }' \
    "$here/out/$variant/inspection.txt" || fail "the $variant image has a Wi-Fi profile"
  took "$variant: the build and what its inspection says"
  # The image's Chromium, started by its own kiosk-browser with the profile, the cache and the
  # settings in RAM, stores a 64 MiB asset and plays it from the supervisor without writing it to
  # the card again; with the runtime directory too small, kiosk-browser falls back to /data
  # (README.md 17.6; CMS-62, CMS-59, CMS-77).
  "$here/check-large-media.sh" "$variant"
  took "$variant: a large media file"
  run_test "$variant" boot "$here/test-boot.sh" "$variant"
  # The way back to a writable root (README.md 16.10), and the boot test's own negative.
  if [ "$mode" = check ] && [ "$variant" = field ]; then
    run_test field boot-overlay-off "$here/test-boot.sh" field --overlay-off
  fi
  run_test "$variant" kiosk "$here/test-kiosk.sh" "$variant"
done

# The build guards still refuse what they must: every planted fault whose refusal is held to a text,
# on the two images above. The whole list, with what the scripts refuse before a build, stays by hand
# (README.md 19.7). A new prefix of test-guards.sh joins this line, or that script stops. Not run in
# one case: a pull request that does not touch the image (TINNOX_PACKAGE_NAMES=notice), when the
# archive has changed the libraries that Chromium opens by name. test-guards.sh runs check-opens.sh,
# which knows no notice there, on its copies without a fault, and would fail for what is only a
# warning here. A changed package name does not reach it: it never runs check-names.sh on them.
if [ "$mode" = check ]; then
  if [ "$opens_differ" = no ]; then
    "$here/test-guards.sh" --only step4,initramfs,pkg,priv,dangling,units,paths,content,pi5,watchdog,access,eeprom,packages,session,keys,pointer,network,surface,files,smoke,service,window,card
  else
    echo "ci.sh: the planted faults are not run: Chromium opens a library by a name that is not reviewed yet"
    notes_names="$notes_names
- The planted faults of the build guards (test-guards.sh) were not run: they need the reviewed names of Chromium's libraries."
  fi
  took 'the planted faults'
fi

# The touch kiosk's bench image (CMS-118, README.md section 21): the test build with
# TINNOX_TOUCH=bench, in check mode only, through the same guards. Its inspection must show what
# makes it one, and nothing of web pages; the packaging below never sees it. The ordinary images
# above must not say touch-1, which their own `image features file:` line holds.
if [ "$mode" = check ]; then
  TINNOX_TOUCH=bench TINNOX_TRUST_DIR="$keys/trust-test" TINNOX_SSH_PUBKEY="$keys/authorized.pub" "$here/build.sh" test
  expect test-touch-bench 'image features file: fetcher-1 touch-1' 'image features file mode: 0644, owner 0' \
    'image-check: ok' 'image-check: image features: fetcher-1, touch-1' \
    'policy URLAllowlist: ["http://127.0.0.1:7421", "data:*"]' \
    'policy URLBlocklist: ["file://*", "chrome://*", "chrome-untrusted://*", "chrome-extension://*", "devtools://*", "view-source:*", "*"]' \
    'absent   /usr/lib/systemd/system/tinnox-web.service' 'absent   /usr/libexec/tinnox/web-window' \
    'absent   /usr/share/tinnox/web/policy/tinnox-web.json' 'user tinnox-web: none' \
    'kiosk key presses: ignored (90-tinnox-kiosk-no-keys.rules: libinput, inhibited, no power-switch tag)' \
    'present  /usr/sbin/sshd'
  judge_size test-touch-bench
  judge_packages test-touch-bench
  judge_opens test-touch-bench
  judge_boot test-touch-bench
  [ -f "$here/out/test-touch-bench/tinnox-player-test-touch-bench.img" ] || fail "the touch image has another name than tinnox-player-test-touch-bench.img"
  cp "$here/out/test-touch-bench/inspection.txt" "$texts/tinnox-player-test-touch-bench-$label.inspection.txt"
  cp "$here/out/test-touch-bench/manifest" "$texts/tinnox-player-test-touch-bench-$label.manifest.txt"
  cp "$here/out/test-touch-bench/excluded-paths.txt" "$texts/tinnox-player-test-touch-bench-$label.excluded-paths.txt"
  took 'test-touch-bench: the build and what its inspection says'
  run_test test-touch-bench kiosk "$here/test-kiosk.sh" test-touch-bench
fi

# The release packaging. A dry run in check mode: only `gh release create` (the workflow's last
# step) differs between a pull request and a tag.
#
# gzip, because Raspberry Pi Imager opens a .img.gz as it is and a stock Mac pipes it into dd
# with its own gunzip; macOS has no xz command. -n leaves the name and time out of the header.
notes_images=''
for variant in $variants; do
  image="$here/out/$variant/tinnox-player-$variant.img"
  name="tinnox-player-$variant-$label"
  echo "ci.sh: compressing $name.img.gz"
  gzip -n -6 -c "$image" > "$release/$name.img.gz"
  raw=$(cut -d' ' -f1 "$image.sha256")
  # What dd would write from the download is the image build.sh checked.
  [ "$(gzip -dc "$release/$name.img.gz" | sha256 | cut -d' ' -f1)" = "$raw" ] ||
    fail "$name.img.gz does not decompress to the image build.sh wrote"
  (cd "$release" && sha256 "$name.img.gz" > "$name.img.gz.sha256")
  cp "$here/out/$variant/manifest" "$release/$name.manifest.txt"
  cp "$here/out/$variant/inspection.txt" "$release/$name.inspection.txt"
  cp "$here/out/$variant/excluded-paths.txt" "$release/$name.excluded-paths.txt"
  size=$(wc -c < "$release/$name.img.gz" | tr -d ' ')
  sized=$(judge_size "$variant" "$release/$name.img.gz") || {
    printf '%s\n' "$sized"
    exit 1
  }
  printf '%s\n' "$sized"
  past=$(printf '%s\n' "$sized" | sed -nE "s/^size budget: $variant: ((WARNING|FAIL): .*)/- Size budget: \\1/p")
  if [ "$variant" = test ]; then
    holds="Holds the SSH public key below (key-only SSH, user \`tinnox\`, sudo without a password), mDNS; no Wi-Fi profile. Development on our own network only, over Ethernet: never at a site"
    key="Authorised key: \`$(ssh-keygen -lf "$keys/authorized.pub")\`"
  else
    holds="Holds no SSH server, no mDNS responder, no Wi-Fi profile, no key, no password and no sudo grant. Nobody can log in"
    key=''
  fi
  notes_images="$notes_images
### \`$name.img.gz\`

${holds}.

- Compressed: $size bytes, SHA-256 \`$(cut -d' ' -f1 "$release/$name.img.gz.sha256")\`
- Image after decompression: SHA-256 \`$raw\`
${key:+- $key
}${past:+$past
}"
  took "$variant: compressed, and read back"
done

(cd "$release" && sha256 -- * > "$ci/SHA256SUMS" && mv "$ci/SHA256SUMS" SHA256SUMS)

commit=$(git -C "$here" rev-parse HEAD)
built=$(date -u +%Y-%m-%dT%H:%M:%SZ)
pr_head=${TINNOX_CHECK_PR_HEAD:-}
if [ -n "$pr_head" ] && ! printf '%s' "$pr_head" | grep -Eq '^[0-9a-f]{40}$'; then
  fail "TINNOX_CHECK_PR_HEAD must be a 40-character commit id; it is '$pr_head'"
fi
if [ "$mode" = release ]; then
  heading="Player image $label"
  source="commit \`$commit\`"
elif [ -n "$pr_head" ]; then
  heading="Player image $label (dry run: nothing is published)"
  source="commit \`$commit\`, GitHub's merge of the pull request's head \`$pr_head\` into its base (the merge commit exists only on GitHub; read the README at the head)"
else
  heading="Player image $label (dry run: nothing is published)"
  source="commit \`$commit\`"
fi
cat > "$ci/notes.md" << EOF
## $heading

Raspberry Pi 5 player images built from $source on $built by
\`infra/player-image/ci.sh\`. Not signed. What they hold, how to check the download and how to
flash a card: \`infra/player-image/README.md\` (sections 3 and 12) at the commit built.

Debian and Raspberry Pi package versions are not pinned: each \`*.manifest.txt\` is the record of
what an image holds, less the paths in its \`*.excluded-paths.txt\`. \`SHA256SUMS\` lists every
file of this release.
${notes_names:+$notes_names
}$notes_images
EOF

cp "$ci/notes.md" "$texts/notes.md"
(cd "$release" && for f in *; do printf '%s %s\n' "$(wc -c < "$f" | tr -d ' ')" "$f"; done) > "$texts/files.txt"
# A pull request keeps everything but the images.
"$here/keep-metadata.sh" "$texts" "$metadata"
"$here/keep-metadata.sh" "$release" "$metadata"

echo
cat "$ci/notes.md"
echo
part_started=$started
took 'all of it'
printf 'ci.sh: time of each part:\n%s' "$times"
echo
echo "ci.sh: $mode done. Release files in $release:"
cat "$metadata/files.txt"
