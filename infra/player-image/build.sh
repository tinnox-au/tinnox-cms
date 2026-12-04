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
#        root unless TINNOX_TRUST_DEVELOPMENT_ROOT=y (the pilot's images, README.md 19.4).
# TINNOX_HOSTNAME sets the host name (default tinnox-player).
# Both builds carry the launcher, the trust files and the factory release (README.md section 19):
# the release tool (scripts/player-release) builds the factory release for tinnox.api_origin in
# recipe/config/tinnox-common.yaml and TINNOX_FILE_HOST (required: the https base its supervisor
# downloads releases from), as sequence TINNOX_FACTORY_SEQUENCE (default 1), and bundles the
# launcher; the trust files, roots.json and keyset.json, come from TINNOX_TRUST_DIR (default
# trust/ here) and are never made by this script. TINNOX_TRUST_DEVELOPMENT_ROOT (y or n, default
# n) is the switch tinnox.trust_development_root: y lets a field build trust a development root,
# and is refused when the roots list none. That needs Node 22.18 or later and `npm ci` done at the
# repository root.
#
# The image and what describes it go to out/<variant>/ here, which git ignores. rpi-image-gen's
# host tools stay in the Docker volume tinnox-player-image-work (`docker volume rm` frees it).
# Runs on macOS's own bash 3.2 and needs Docker, and Node with the repository's node_modules for
# the release tool; it never asks for sudo.
set -euo pipefail

usage() {
  sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//' >&2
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

out="$here/out/$variant"
# The build writes here and is moved to $out only when it succeeded, so a failed build keeps
# the last good image.
staging="$here/out/.$variant.new"
container="tinnox-player-image-$variant-$$"
mkdir -p "$here/out"
# What the container reads from the Mac: the public key and the Wi-Fi file, copied here so
# that only these two files are shared with it, read-only.
inputs=$(mktemp -d "$here/out/.inputs.XXXXXX")
chmod 700 "$inputs"

# On any exit (success, failure, Ctrl+C): stop the container if it still runs, remove what it
# left in the work volume (the file system holds the Wi-Fi password and the key), the inputs
# and an unfinished build.
ran=no
cleanup() {
  trap - EXIT INT TERM
  if [ "$ran" = yes ]; then
    docker rm -f "$container" > /dev/null 2>&1 || true
    # The container's own cleanup does not run when it is killed.
    docker run --rm --volume "$volume:/work" --env "VARIANT=$variant" "$builder" \
      bash -c 'rm -rf /work/"$VARIANT"/chroot-* /work/"$VARIANT"/image-* /work/"$VARIANT"/deploy-*' \
      > /dev/null 2>&1 || true
  fi
  rm -rf "$inputs" "$staging"
}
trap cleanup EXIT
trap 'echo "build.sh: interrupted" >&2; exit 130' INT
trap 'exit 143' TERM

overrides="IGconf_artefact_version=$version IGconf_device_hostname=$hostname"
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
# The firewall lets the supervisor's user reach TCP 443 and the API origin's port only (README.md
# 16.5): a file host on another port could never be reached.
api_port=$(printf '%s\n' "$api_origin" | sed -n 's|^https://[^/:]*:\([0-9][0-9]*\)$|\1|p')
host_port=$(printf '%s\n' "$file_host" | sed -n 's|^[a-z]*://[^/:]*:\([0-9][0-9]*\)\(/.*\)\{0,1\}$|\1|p')
if [ -n "$host_port" ] && [ "$host_port" != 443 ] && [ "$host_port" != "${api_port:-443}" ]; then
  echo "build.sh: TINNOX_FILE_HOST names port $host_port; the device's firewall lets the supervisor reach 443 and the API's port only" >&2
  exit 64
fi
trust_development_root=${TINNOX_TRUST_DEVELOPMENT_ROOT:-n}
case $trust_development_root in
  y | n) ;;
  *)
    echo "build.sh: TINNOX_TRUST_DEVELOPMENT_ROOT must be y or n" >&2
    exit 64
    ;;
esac
overrides="$overrides IGconf_tinnox_trust_development_root=$trust_development_root"

# The factory release (the supervisor and the device player as one release tree, unsigned: U1),
# the launcher and the image check, from this working tree with the repository's own toolchain,
# for the API origin of the recipe (17.2). The container gets them read-only with the trust files
# and the other inputs, and the layer tinnox-supervisor installs them (README.md 19.1).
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
tool image-check --out "$app/image-check.mjs"
cp "$trust/roots.json" "$trust/keyset.json" "$app/trust/"
# The image check on this machine first, so a wrong trust file stops the build before the image
# does; the build guard runs it again in the image, on the image's own Node.
node "$app/image-check.mjs" "$app/trust" "$app/factory" player-device-linux "$api_origin" "$variant" "$trust_development_root"
overrides="$overrides IGconf_tinnox_app_dir=/run/tinnox-input/app"

echo "build.sh: building the builder image $builder"
docker build --quiet --tag "$builder" - < "$here/Dockerfile" > /dev/null

rm -rf "$staging"
mkdir -p "$staging"
echo "build.sh: building the $variant image $version"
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
  --env "OWNER=$(id -u):$(id -g)" \
  "$builder" bash -c '
    set -euo pipefail
    work=/work/$VARIANT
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
    ./rpi-image-gen build -S "$recipe" -c "tinnox-$VARIANT.yaml" -B "$work" -- $OVERRIDES
    # Nothing may come from PyPI (the Dockerfile makes pip index-free): its HTTP cache stays empty.
    if find "$work" -path "*pip-cache/http*" -type f | grep -q .; then
      echo "build.sh: pip downloaded something" >&2
      exit 1
    fi
    deploy=$(echo "$work"/deploy-*)
    image=$(echo "$deploy"/*.img)
    [ -f "$image" ] || { echo "build.sh: no image in $deploy" >&2; exit 1; }
    cp --sparse=always "$deploy"/* /out/
    cp "$work"/image-*/layout.env /out/

    # What the image holds, read from the image file itself.
    image=/out/$(basename "$image")
    start() { sfdisk --json "$image" | python3 -c "import json,sys; print(json.load(sys.stdin)[\"partitiontable\"][\"partitions\"][$1][\"start\"] * 512)"; }
    root="$image?offset=$(start 1)"
    data="$image?offset=$(start 2)"
    {
      echo "== partition table"
      sfdisk --list "$image"
      echo
      echo "== /etc/fstab"
      debugfs -R "cat /etc/fstab" "$root" 2>/dev/null
      echo
      echo "== cmdline.txt"
      mtype -i "$image@@$(start 0)" ::cmdline.txt
      # WPA3 (SAE) in the Wi-Fi driver: off on the test build only (README.md section 15).
      if mtype -i "$image@@$(start 0)" ::cmdline.txt | tr -s " " "\n" | grep -qx "brcmfmac.feature_disable=0x2282000"; then
        echo "Wi-Fi WPA3 (SAE): off (brcmfmac.feature_disable=0x2282000)"
      else
        echo "Wi-Fi WPA3 (SAE): driver default"
      fi
      echo
      echo "== file systems"
      for p in root data; do
        eval "dev=\$$p"
        debugfs -R stats "$dev" 2>/dev/null | grep -E "^(Filesystem volume name|Filesystem UUID|Block count|Block size):"
      done
      echo
      echo "== variant $VARIANT"
      for f in /usr/sbin/sshd /usr/sbin/avahi-daemon /usr/bin/sudo /etc/ssh/sshd_config.d/01pubkey-only.conf \
               /usr/lib/systemd/system/tinnox-grow-data.service /etc/systemd/system/data.mount.wants/tinnox-grow-data.service \
               /usr/bin/chromium /usr/bin/labwc /usr/lib/systemd/system/tinnox-compositor.service \
               /usr/lib/systemd/system/tinnox-browser.service /etc/systemd/system/graphical.target.wants/tinnox-compositor.service \
               /etc/chromium/policies/managed/tinnox-kiosk.json; do
        if debugfs -R "stat $f" "$root" 2>/dev/null | grep -q "^Inode:"; then echo "present  $f"; else echo "absent   $f"; fi
      done
      echo "Wi-Fi profiles (names only):"
      debugfs -R "ls /etc/NetworkManager/system-connections" "$root" 2>/dev/null \
        | tr -s " " "\n" | grep "\.nmconnection$" || echo "  none"
      echo
      # The kiosk session (README.md section 14): the address it opens, the Chromium managed
      # policy, the units enabled at boot and the space left on the
      # fixed-size root.
      echo "== kiosk"
      debugfs -R "cat /tinnox/player.conf" "$data" 2>/dev/null | grep "^TINNOX_PLAYER_URL=" || echo "TINNOX_PLAYER_URL: none"
      # The managed policy, parsed: Chromium ignores a file that is not valid JSON.
      debugfs -R "cat /etc/chromium/policies/managed/tinnox-kiosk.json" "$root" 2>/dev/null | python3 -c "
import json, sys
try:
    policy = json.load(sys.stdin)
except ValueError:
    print(\"Chromium policy: not valid JSON\")
    sys.exit(0)
print(\"Chromium policy: valid JSON\")
for key in sorted(policy):
    print(\"policy \" + key + \": \" + json.dumps(policy[key]))
"
      # Where Chromium keeps its profile and cache for the supervisor address (README.md 17.5;
      # in RAM it could not play a large video, CMS-62).
      debugfs -R "cat /usr/libexec/tinnox/kiosk-browser" "$root" 2>/dev/null |
        grep -E "^  (profile|cache)=" | sed "s|^  |kiosk-browser loopback |" || echo "kiosk-browser loopback: no profile line"
      stats=$(debugfs -R stats "$root" 2>/dev/null)
      free=$(printf "%s\n" "$stats" | sed -n "s/^Free blocks: *//p")
      reserved=$(printf "%s\n" "$stats" | sed -n "s/^Reserved block count: *//p")
      bsize=$(printf "%s\n" "$stats" | sed -n "s/^Block size: *//p")
      echo "root file system: $(( (free - reserved) * bsize / 1048576 )) MiB free of $(( $(printf "%s\n" "$stats" | sed -n "s/^Block count: *//p") * bsize / 1048576 )) MiB"
      echo "units enabled in /etc/systemd/system:"
      units=$(mktemp -d)
      debugfs -R "rdump /etc/systemd/system $units" "$root" > /dev/null 2>&1
      (cd "$units/system" && find . \( -path "*.wants/*" -o -path "*.requires/*" -o -path "*.upholds/*" \) | sed "s|^\./|  |" | sort)
      rm -rf "$units"
      echo
      # The supervisor and the device player of step 11 (README.md section 17), started by the
      # launcher of step 15 (section 19): the files, what they were built from and for, the unit
      # and its user, the directories on /data, the watchdog actions of step 12 and the nightly
      # browser restart.
      echo "== supervisor"
      for f in /usr/bin/node /opt/tinnox/launcher/launcher.mjs /opt/tinnox/BUILD-INFO /opt/tinnox/trust/roots.json \
               /opt/tinnox/trust/keyset.json /opt/tinnox/factory/release.json /opt/tinnox/factory/supervisor/main.js \
               /opt/tinnox/factory/supervisor/release-config.json /opt/tinnox/factory/bundle/index.html \
               /usr/lib/tinnox/supervisor /usr/share/tinnox/player /usr/lib/systemd/system/tinnox-supervisor.service \
               /etc/systemd/system/multi-user.target.wants/tinnox-supervisor.service \
               /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf \
               /etc/systemd/system/paths.target.wants/tinnox-watchdog-browser.path \
               /etc/systemd/system/paths.target.wants/tinnox-watchdog-reboot.path \
               /etc/systemd/system/timers.target.wants/tinnox-browser-nightly.timer \
               /usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-supervisor.conf; do
        if debugfs -R "stat $f" "$root" 2>/dev/null | grep -q "^Inode:"; then echo "present  $f"; else echo "absent   $f"; fi
      done
      echo "nodejs package: $(awk "\$1 == \"nodejs\" { print \$2 }" /out/manifest)"
      info=$(debugfs -R "cat /opt/tinnox/BUILD-INFO" "$root" 2>/dev/null)
      printf "%s\n" "$info" | sed -n "/^files:\$/q;s/^/build-info /p" || true
      printf "%s\n" "$info" | grep -E "^release: " | sed "s/^/build-info /" || true
      for f in launcher/launcher.mjs trust/roots.json trust/keyset.json; do
        sum=$(debugfs -R "cat /opt/tinnox/$f" "$root" 2>/dev/null | sha256sum | cut -d" " -f1)
        if printf "%s\n" "$info" | grep -qx "image: $sum  $f"; then
          echo "$f in the image: the SHA-256 of BUILD-INFO"
        else
          echo "$f in the image: differs from BUILD-INFO"
        fi
      done
      echo "player $(debugfs -R "cat /opt/tinnox/factory/bundle/index.html" "$root" 2>/dev/null | grep -o "connect-src[^;\"]*" | head -n 1 || true)"
      debugfs -R "cat /usr/lib/systemd/system/tinnox-supervisor.service" "$root" 2>/dev/null |
        grep -E "^(User|Group|Environment|EnvironmentFile|PassEnvironment|ExecStart|Restart|RestartSec|StartLimitIntervalSec|KillMode|TimeoutStopSec|ProtectSystem|ReadWritePaths|NoNewPrivileges|RestrictAddressFamilies|IPAddressDeny|IPAddressAllow|SocketBindAllow|SocketBindDeny)=" |
        sed "s|^|tinnox-supervisor.service: |" || true
      debugfs -R "cat /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf" "$root" 2>/dev/null |
        grep -E "^[A-Za-z]+=" | sed "s|^|tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf: |" || true
      for f in tinnox-watchdog-browser.path tinnox-watchdog-browser.service tinnox-watchdog-reboot.path tinnox-watchdog-reboot.service \
               tinnox-browser-nightly.timer tinnox-browser-nightly.service; do
        debugfs -R "cat /usr/lib/systemd/system/$f" "$root" 2>/dev/null | grep -E "^(PathExists|Unit|ExecStartPre|ExecStart|User|TimeoutStartSec|OnCalendar|Persistent)=" | sed "s|^|$f: |" || true
      done
      passwd=$(debugfs -R "cat /etc/passwd" "$root" 2>/dev/null)
      sv_uid=$(printf "%s\n" "$passwd" | awk -F: "\$1 == \"tinnox-supervisor\" { print \$3 }")
      printf "%s\n" "$passwd" | awk -F: "\$1 == \"tinnox-supervisor\" { print \"user tinnox-supervisor: uid \" \$3 \", home \" \$6 \", shell \" \$7 }"
      sv_groups=$(debugfs -R "cat /etc/group" "$root" 2>/dev/null | awk -F: "\$4 ~ /(^|,)tinnox-supervisor(,|\$)/ { print \$1 }" | tr "\n" " " || true)
      echo "user tinnox-supervisor: other groups: ${sv_groups:-none}"
      for d in /releases /update /player /supervisor /log/supervisor; do
        st=$(debugfs -R "stat $d" "$data" 2>/dev/null)
        mode=$(printf "%s\n" "$st" | sed -n "s/.*Mode: *\([0-7]*\).*/\1/p" | head -n 1)
        owner=$(printf "%s\n" "$st" | sed -n "s/^User: *\([0-9]*\).*/\1/p" | head -n 1)
        if [ -n "$owner" ] && [ "$owner" = "$sv_uid" ]; then owner=tinnox-supervisor; fi
        echo "data $d: mode ${mode:-missing}, owner ${owner:-missing}"
      done
      kiosk_uid=$(printf "%s\n" "$passwd" | awk -F: "\$1 == \"kiosk\" { print \$3 }")
      for f in tinnox-browser.service.d tinnox-compositor.service.d "user@$kiosk_uid.service.d"; do
        debugfs -R "cat /usr/lib/systemd/system/$f/50-tinnox-supervisor.conf" "$root" 2>/dev/null | grep "^SocketBindDeny=" |
          sed "s|^|$(echo "$f" | sed "s/@[0-9]*/@kiosk/"): |" || true
      done
      echo
      # The updates of step 15 (README.md section 19): the trust files and the factory release read
      # from the image file itself, every factory file checked against its manifest here again (the
      # build guard checked it with the code of the device itself), and the data partition as the launcher
      # wants it for a rename that survives a power cut (ext4 with a journal, ordered data, barriers).
      echo "== updates"
      upd=$(mktemp -d)
      debugfs -R "rdump /opt/tinnox $upd" "$root" > /dev/null 2>&1
      origin=$(printf "%s\n" "$info" | sed -n "s/^api_origin: //p")
      python3 - "$upd/tinnox" "$origin" << "PYEOF" || echo "updates: the files could not be read"
import hashlib, json, os, sys
top, origin = sys.argv[1], sys.argv[2]
def two_lines(path):
    data = open(path, "rb").read()
    parts = data.split(b"\n")
    if len(parts) != 3 or parts[2] != b"":
        raise SystemExit(path + " is not two lines")
    return json.loads(parts[0]), json.loads(parts[1]), parts[1]
roots = json.load(open(os.path.join(top, "trust", "roots.json")))
development = sum(1 for root in roots["roots"] if root["development"])
print("trust roots: %d, threshold %d, development roots: %d" % (len(roots["roots"]), roots["threshold"], development))
envelope, keyset, _ = two_lines(os.path.join(top, "trust", "keyset.json"))
active = [k for k in keyset["keys"] if k["status"] == "active" and "player-device-linux" in k["products"] and origin in k["environments"]]
print("trust key set: version %d, %d keys, %d active for player-device-linux and the image origin, %d signatures" % (keyset["version"], len(keyset["keys"]), len(active), len(envelope["signatures"])))
envelope, manifest, line2 = two_lines(os.path.join(top, "factory", "release.json"))
print("factory release: product %s, environment %s, sequence %d, %d signatures" % (manifest["product"], manifest["environment"], manifest["sequence"], len(envelope["signatures"])))
print("factory manifest: %s" % hashlib.sha256(line2).hexdigest())
listed = {f["path"]: f for f in manifest["files"]}
found, problems = set(), []
for base, dirs, files in os.walk(os.path.join(top, "factory")):
    for name in files:
        path = os.path.relpath(os.path.join(base, name), os.path.join(top, "factory"))
        if path == "release.json":
            continue
        found.add(path)
        entry = listed.get(path)
        data = open(os.path.join(base, name), "rb").read()
        if entry is None:
            problems.append("unlisted " + path)
        elif len(data) != entry["bytes"] or hashlib.sha256(data).hexdigest() != entry["sha256"]:
            problems.append("differs " + path)
problems += ["missing " + path for path in sorted(set(listed) - found)]
if problems:
    print("factory tree in the image: " + ", ".join(problems[:5]))
else:
    print("factory tree in the image: every file as its manifest says (%d files)" % len(listed))
PYEOF
      rm -rf "$upd"
      # The switch that lets a field image trust a development root (README.md 19.4, RES-110).
      echo "build switch trust_development_root: $(printf "%s\n" "$info" | sed -n "s/^trust_development_root: //p" | head -n 1)"
      manifest_sum=$(debugfs -R "cat /opt/tinnox/factory/release.json" "$root" 2>/dev/null | sed -n 2p | tr -d "\n" | sha256sum | cut -d" " -f1)
      if printf "%s\n" "$info" | grep -qE "^release: sequence [0-9]+, manifest $manifest_sum\$"; then
        echo "factory manifest in BUILD-INFO: yes"
      else
        echo "factory manifest in BUILD-INFO: no"
      fi
      data_line=$(debugfs -R "cat /etc/fstab" "$root" 2>/dev/null | awk "\$2 == \"/data\" { print \$3 \" \" \$4 }")
      echo "data mount: ${data_line:-none}"
      data_stats=$(debugfs -R stats "$data" 2>/dev/null)
      features=$(printf "%s\n" "$data_stats" | sed -n "s/^Filesystem features: *//p")
      defaults=$(printf "%s\n" "$data_stats" | sed -n "s/^Default mount options: *//p")
      echo "data file system features: $features"
      echo "data file system default mount options: $defaults"
      # What the launcher looks for at every start (apps/player-supervisor/src/launcher/disk.ts):
      # ext4, no data=writeback, no nobarrier or barrier=0; and a journal, without fast_commit,
      # whose fsync of a file does not cover the rename around it.
      unsafe=""
      case " ${data_line%% *} " in " ext4 ") ;; *) unsafe="$unsafe not-ext4" ;; esac
      case ",${data_line#* }," in *,data=writeback,* | *,nobarrier,* | *,barrier=0,*) unsafe="$unsafe options" ;; esac
      case " $defaults " in *" journal_data_writeback "* | *" nobarrier "*) unsafe="$unsafe defaults" ;; esac
      case " $features " in *" has_journal "*) ;; *) unsafe="$unsafe no-journal" ;; esac
      case " $features " in *" fast_commit "*) unsafe="$unsafe fast_commit" ;; esac
      if [ -z "$unsafe" ]; then
        echo "data partition for the launcher: safe (ext4 with a journal, ordered data, barriers on, no fast_commit)"
      else
        echo "data partition for the launcher: unsafe ($unsafe )"
      fi
      echo
      # The directories on /data (README.md section 14.8): made by tinnox-data-dirs.service on the
      # mounted /data at every boot, which the units that use them require; none by
      # systemd-tmpfiles-setup, and nothing left on the root under the mount point.
      echo "== /data directories"
      debugfs -R "cat /usr/lib/systemd/system/tinnox-data-dirs.service" "$root" 2>/dev/null |
        grep -E "^(RequiresMountsFor|ExecStartPre|ExecStart)=" | sed "s|^|tinnox-data-dirs.service: |" || true
      dd=$(mktemp -d)
      debugfs -R "rdump /usr/lib/tinnox/data-dirs.d $dd" "$root" > /dev/null 2>&1
      for f in "$dd"/data-dirs.d/*.conf; do
        if [ -f "$f" ]; then grep -E "^d " "$f" | sed "s|^|data-dirs.d/$(basename "$f"): |" || true; fi
      done
      rm -rf "$dd"
      for u in tinnox-compositor tinnox-browser tinnox-supervisor tinnox-ssh-hostkeys; do
        debugfs -R "cat /usr/lib/systemd/system/$u.service" "$root" 2>/dev/null |
          grep -E "^((Wants|Requires)=tinnox-data-dirs.service|After=.*tinnox-data-dirs.service|RequiresMountsFor=)" | sed "s|^|$u.service: |" || true
      done
      td=$(mktemp -d)
      for t in /etc/tmpfiles.d /usr/lib/tmpfiles.d; do debugfs -R "rdump $t $td" "$root" > /dev/null 2>&1; done
      early=$(cat "$td"/tmpfiles.d/* 2>/dev/null | grep -E "^[^#]*[[:space:]]/data([/[:space:]]|\$)" || true)
      rm -rf "$td"
      echo "tmpfiles.d lines under /data: ${early:-none}"
      hidden=$(debugfs -R "ls /data" "$root" 2>/dev/null | tr -s " " "\n" | grep -vxE "|\.|\.\.|\([0-9]+\)|[0-9]+" || true)
      echo "root partition /data (under the mount point): ${hidden:-empty}"
      kiosk_uid=$(printf "%s\n" "$passwd" | awk -F: "\$1 == \"kiosk\" { print \$3 }")
      st=$(debugfs -R "stat /kiosk" "$data" 2>/dev/null)
      mode=$(printf "%s\n" "$st" | sed -n "s/.*Mode: *\([0-7]*\).*/\1/p" | head -n 1)
      owner=$(printf "%s\n" "$st" | sed -n "s/^User: *\([0-9]*\).*/\1/p" | head -n 1)
      if [ -n "$owner" ] && [ "$owner" = "$kiosk_uid" ]; then owner=kiosk; fi
      echo "data /kiosk: mode ${mode:-missing}, owner ${owner:-missing}"
      # Key presses (README.md section 14.8): every device with keys shut off (libinput, the
      # kernel, logind) unless kiosk_keys is y; logind acts on no key but the Power key, and
      # Ctrl+Alt+Del restarts nothing.
      rule=$(debugfs -R "cat /usr/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules" "$root" 2>/dev/null || true)
      keys=ignored
      for line in "ENV{ID_INPUT_KEY}!=\"1\", ENV{ID_INPUT_KEYBOARD}!=\"1\", GOTO=\"tinnox_kiosk_no_keys_end\"" \
        "KERNEL==\"event*\", ENV{LIBINPUT_IGNORE_DEVICE}=\"1\"" \
        "KERNEL==\"event*\", TAG-=\"power-switch\"" "KERNEL==\"input*\", ATTR{inhibited}=\"1\""; do
        printf "%s\n" "$rule" | grep -qxF "$line" || keys=reach
      done
      if [ "$keys" = ignored ]; then
        echo "kiosk key presses: ignored (90-tinnox-kiosk-no-keys.rules: libinput, inhibited, no power-switch tag)"
      else
        echo "kiosk key presses: reach the kiosk"
      fi
      logind_keys=$(debugfs -R "cat /usr/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf" "$root" 2>/dev/null |
        grep -E "^Handle[A-Za-z]*Key[A-Za-z]*=" || true)
      printf "%s\n" "$logind_keys" | sed "/^\$/d; s|^|logind: |"
      # The power button of the board (power_button; README.md section 14.8): it powers the device
      # off when logind watches it (the rule excepts it, or there is no rule) and acts on its press.
      excepted=n
      if [ -z "$rule" ] || printf "%s\n" "$rule" | grep -qxF "DEVPATH==\"/devices/platform/pwr_button/*\", GOTO=\"tinnox_kiosk_no_keys_end\""; then
        excepted=y
      fi
      short=$(printf "%s\n" "$logind_keys" | sed -n "s/^HandlePowerKey=//p")
      long=$(printf "%s\n" "$logind_keys" | sed -n "s/^HandlePowerKeyLongPress=//p")
      if [ "$short" = ignore ] && [ "$long" = ignore ] && [ "$excepted" = n ] && [ "$keys" = ignored ]; then
        echo "board power button: ignored (logind HandlePowerKey=ignore, HandlePowerKeyLongPress=ignore; shut off like every device with keys)"
      elif [ "$short" = poweroff ] && [ "$long" = ignore ] && [ "$excepted" = y ]; then
        echo "board power button: powers the device off (logind HandlePowerKey=poweroff, the button watched)"
      else
        echo "board power button: other (HandlePowerKey=${short:-unset}, HandlePowerKeyLongPress=${long:-unset}, watched by logind: $excepted)"
      fi
      if [ "$(debugfs -R "stat /etc/systemd/system/ctrl-alt-del.target" "$root" 2>/dev/null | grep -o "Fast link dest: \"[^\"]*\"")" = "Fast link dest: \"/dev/null\"" ]; then
        echo "ctrl-alt-del.target: masked"
      else
        echo "ctrl-alt-del.target: not masked"
      fi
      debugfs -R "cat /usr/lib/systemd/system.conf.d/50-tinnox-kiosk.conf" "$root" 2>/dev/null |
        grep "^CtrlAltDelBurstAction=" | sed "s|^|system.conf.d/50-tinnox-kiosk.conf: |" || true
      debugfs -R "cat /usr/lib/systemd/system/tinnox-compositor.service" "$root" 2>/dev/null |
        grep "^ExecStartPre=" | sed "s|^|tinnox-compositor.service: |" || true
      # The pointer (README.md section 14.9): not drawn unless kiosk_pointer is y.
      cursor=$(debugfs -R "cat /usr/share/tinnox/cursors/tinnox-none/cursors/default" "$root" 2>/dev/null | od -An -tx1 -v | tr -d " \n")
      if debugfs -R "cat /usr/share/tinnox/labwc/environment" "$root" 2>/dev/null | grep -qx "XCURSOR_THEME=tinnox-none" &&
        debugfs -R "cat /usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-no-pointer.conf" "$root" 2>/dev/null |
        grep -qx "Environment=XCURSOR_PATH=/usr/share/tinnox/cursors XCURSOR_THEME=tinnox-none" &&
        [ "$cursor" = 586375721000000000000100010000000200fdff180000001c000000240000000200fdff1800000001000000010000000100000000000000000000000000000000000000 ]; then
        echo "kiosk pointer: not drawn (cursor theme tinnox-none, one transparent pixel)"
      else
        echo "kiosk pointer: drawn"
      fi
      echo
      # Network profiles keep trying for ever (README.md section 15).
      echo "== network"
      debugfs -R "cat /usr/lib/NetworkManager/conf.d/50-tinnox-connect-forever.conf" "$root" 2>/dev/null |
        grep -E "^(autoconnect-retries-default|connection\.auth-retries)=" | sed "s|^|NetworkManager: |" || true
      debugfs -R "cat /usr/lib/systemd/system/NetworkManager.service.d/50-tinnox-known-profiles.conf" "$root" 2>/dev/null |
        grep "^ExecStartPre=" | sed "s|^|NetworkManager.service.d: |" || true
      # The backstop for a blocked Wi-Fi profile (README.md section 15.1).
      if debugfs -R "stat /etc/systemd/system/multi-user.target.wants/tinnox-wifi-backstop.service" "$root" 2>/dev/null | grep -q "^Inode:"; then
        echo "tinnox-wifi-backstop.service: enabled"
      else
        echo "tinnox-wifi-backstop.service: not enabled"
      fi
      echo
      # The device setup of step 14 (README.md section 18): the unit at every boot before
      # NetworkManager, the supervisor and the kiosk; the environment the image talks to and the
      # address it writes when /data has none; the example on the boot partition and never a
      # setup file in the image itself.
      echo "== device setup"
      if debugfs -R "stat /etc/systemd/system/sysinit.target.wants/tinnox-setup.service" "$root" 2>/dev/null | grep -q "^Inode:"; then
        echo "tinnox-setup.service: enabled"
      else
        echo "tinnox-setup.service: not enabled"
      fi
      debugfs -R "cat /usr/lib/systemd/system/tinnox-setup.service" "$root" 2>/dev/null |
        grep -E "^(After|Before|ExecStart|DefaultDependencies)=" | sed "s|^|tinnox-setup.service: |" || true
      echo "image environment: $(debugfs -R "cat /usr/lib/tinnox/environment" "$root" 2>/dev/null || true)"
      debugfs -R "cat /usr/lib/tinnox/player.conf" "$root" 2>/dev/null | grep "^TINNOX_PLAYER_URL=" |
        sed "s|^|setup default address: |" || echo "setup default address: none"
      bootfiles=$(mdir -i "$image@@$(start 0)" -/ -b :: 2>/dev/null || true)
      if printf "%s\n" "$bootfiles" | grep -qx "::/tinnox-setup.example.txt"; then
        echo "boot partition tinnox-setup.example.txt: present"
      else
        echo "boot partition tinnox-setup.example.txt: absent"
      fi
      shipped=$(printf "%s\n" "$bootfiles" | grep -ix "::/tinnox-setup.txt" || true)
      echo "boot partition tinnox-setup.txt: ${shipped:-none}"
      echo
      # The hardening of step 4 (README.md section 16): the read-only root on the kernel command
      # line and in the initramfs the firmware loads (the build checks that initramfs holds
      # overlayroot; this checks it is the one on the boot partition), the boot partition and
      # the bind mounts of /etc/fstab, the watchdog, the journal, the firewall and the sandbox.
      echo "== hardening"
      cmdline=$(mtype -i "$image@@$(start 0)" ::cmdline.txt)
      overlay=$(printf "%s\n" "$cmdline" | tr -s " " "\n" | grep "^overlayroot=" || true)
      echo "read-only root: ${overlay:-none}"
      initrd=$(debugfs -R "ls -p /boot" "$root" 2>/dev/null | tr "/" "\n" | grep -m1 "^initrd.img-" || true)
      boot_sum=$(mtype -i "$image@@$(start 0)" ::initramfs_2712 | sha256sum | cut -d" " -f1)
      root_sum=$(debugfs -R "cat /boot/$initrd" "$root" 2>/dev/null | sha256sum | cut -d" " -f1)
      if [ -n "$initrd" ] && [ "$boot_sum" = "$root_sum" ]; then
        echo "initramfs on the boot partition: the root file system /boot/initrd.img (same SHA-256)"
      else
        echo "initramfs on the boot partition: differs from the root file system /boot/initrd.img"
      fi
      fstab=$(debugfs -R "cat /etc/fstab" "$root" 2>/dev/null)
      echo "boot partition: $(printf "%s\n" "$fstab" | awk "\$2 == \"/boot/firmware\" { print \$4 }")"
      printf "%s\n" "$fstab" | awk "\$3 == \"none\" { print \"bind mount: \" \$1 \" on \" \$2 \" (\" \$4 \")\" }"
      machine_id=$(debugfs -R "stat /etc/machine-id" "$root" 2>/dev/null | sed -n "s/.*Size: *\([0-9]*\).*/\1/p" | head -n 1)
      echo "/etc/machine-id size: ${machine_id:-missing}"
      for f in /usr/lib/systemd/system.conf.d/50-tinnox-watchdog.conf /usr/lib/systemd/journald.conf.d/50-tinnox-journal.conf \
               /usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-sandbox.conf \
               /usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-sandbox.conf; do
        debugfs -R "cat $f" "$root" 2>/dev/null | grep -E "^[A-Za-z]+=" | sed "s|^|$(basename "$(dirname "$f")")/$(basename "$f"): |"
      done
      for f in 50-tinnox-panic.conf 50-tinnox-kernel.conf 50-tinnox-network.conf; do
        debugfs -R "cat /usr/lib/sysctl.d/$f" "$root" 2>/dev/null | grep -E "^[a-z]" | sed "s|^|sysctl.d/$f: |"
      done
      kiosk_uid=$(debugfs -R "cat /etc/passwd" "$root" 2>/dev/null | awk -F: "\$1 == \"kiosk\" { print \$3 }")
      debugfs -R "cat /usr/lib/systemd/system/user@$kiosk_uid.service.d/50-tinnox-sandbox.conf" "$root" 2>/dev/null |
        grep -E "^[A-Za-z]+=" | sed "s|^|user@kiosk.service.d/50-tinnox-sandbox.conf: |"
      echo "firewall (/etc/nftables.conf, every line but comments and blank lines):"
      debugfs -R "cat /etc/nftables.conf" "$root" 2>/dev/null | sed -e "s/#.*//" -e "s/^[[:space:]]*//" -e "s/[[:space:]]*\$//" | grep -v "^\$" | sed "s/^/  /" || echo "  none"
      # What the user tinnox-supervisor may send (README.md 16.5 and 19.2): the output chain for uid 942.
      fw=$(debugfs -R "cat /etc/nftables.conf" "$root" 2>/dev/null | sed -e "s/#.*//" -e "s/^[[:space:]]*//" -e "s/[[:space:]]*\$//" | grep -v "^\$" || true)
      fw_port=$(printf "%s\n" "$fw" | sed -n "s/^define tinnox_api_port = //p")
      if printf "%s\n" "$fw" | grep -qx "meta skuid 942 jump supervisor_out" &&
        printf "%s\n" "$fw" | tr "\n" "|" | grep -qF "|chain supervisor_out {|oif lo accept|udp dport 53 accept|tcp dport 53 accept|tcp dport 443 accept|tcp dport \$tinnox_api_port accept|counter drop|}|"; then
        echo "firewall out for tinnox-supervisor (uid 942): loopback, port 53, TCP 443 and the API port ${fw_port:-none}; the rest dropped and counted"
      else
        echo "firewall out for tinnox-supervisor (uid 942): not as reviewed"
      fi
      echo "firewall additions (/etc/tinnox/nftables.d):"
      adds=$(mktemp -d)
      debugfs -R "rdump /etc/tinnox $adds" "$root" > /dev/null 2>&1
      find "$adds/tinnox/nftables.d" -type f 2>/dev/null | sort | while read -r f; do echo "  file ${f#"$adds"/tinnox/nftables.d/}"; done
      cat "$adds"/tinnox/nftables.d/* 2>/dev/null | sed -e "s/#.*//" -e "s/^[[:space:]]*//" | grep -v "^\$" | sed "s/^/  /" || echo "  none"
      rm -rf "$adds"
      echo
      # The image never updates the bootloader (README.md section 13): the updater unit masked and
      # wanted by nothing, and no update staged where the bootloader looks for one (the top of
      # the boot partition).
      echo "== bootloader (EEPROM) updates"
      units=$(mktemp -d)
      debugfs -R "rdump /etc/systemd/system $units" "$root" > /dev/null 2>&1
      if [ "$(readlink "$units/system/rpi-eeprom-update.service")" = /dev/null ]; then
        echo "rpi-eeprom-update.service: masked"
      else
        echo "rpi-eeprom-update.service: not masked"
      fi
      wanted=$(cd "$units/system" && find . \( -path "*.wants/*" -o -path "*.requires/*" \) -name "rpi-eeprom-update*" | sed "s|^\./||")
      echo "rpi-eeprom-update.service enabled by: ${wanted:-none}"
      rm -rf "$units"
      staged=$(mdir -i "$image@@$(start 0)" -/ -b :: | grep -iE "^::/(pieeprom|recovery|vl805)[^/]*$" || true)
      echo "staged bootloader update on the boot partition: ${staged:-none}"
    } > /out/inspection.txt
    (cd /out && sha256sum "$(basename "$image")" > "$(basename "$image").sha256")
  ' &
wait $!
ran=no

# The test image holds the Wi-Fi password: readable by its owner only.
if [ "$variant" = test ]; then
  chmod 600 "$staging"/*.img
fi
rm -rf "$out"
mv "$staging" "$out"

elapsed=$(($(date +%s) - started))
echo
cat "$out/inspection.txt"
echo
echo "build.sh: done in $((elapsed / 60)) min $((elapsed % 60)) s. In $out:"
ls -lh "$out"
