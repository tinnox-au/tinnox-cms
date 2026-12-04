#!/usr/bin/env bash
# Builds and packages the player images as CI does (.github/workflows/player-image.yml, step 13
# of docs/linux-player-build-plan.md, README.md section 12). The workflow adds only checkout,
# the artifact steps and the final `gh release create`, so this runs the same on a Mac.
#
#   infra/player-image/ci.sh check
#   TINNOX_RELEASE_TAG=player-image-v1 infra/player-image/ci.sh release
#
# check    Both builds of L4, the test one with a throwaway key whose private half is deleted
#          before the build starts, then the release packaging as a dry run.
#          TINNOX_CHECK_PR_HEAD (set by the workflow on a pull request) names the pull request's
#          head in the notes, since GitHub checks out its merge commit.
# release  TINNOX_RELEASE_TAG must be a tag player-image-v<version> on HEAD, HEAD must be on
#          origin/main (fetch it first), and the tree clean.
#          Builds the field image, and the test image only when TINNOX_RELEASE_PUBKEY holds
#          one SSH public key line (the key that may log in to it).
#
# Neither mode puts a Wi-Fi profile in an image, whatever local/wifi.env holds, and both use
# the default host name. Out, here (git ignores out/):
#   out/ci/release/   what a release attaches: per image <name>.img.gz, its .sha256, its
#                     package manifest and its inspection; and SHA256SUMS of every file
#   out/ci/notes.md   the release notes
#   out/ci/metadata/  what a pull request keeps: the notes and every release file but the images
# Runs on macOS's own bash 3.2; needs Docker, git, gzip, ssh-keygen and sha256sum or shasum.
set -euo pipefail

usage() {
  sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//' >&2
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

ci="$here/out/ci"
release="$ci/release"
metadata="$ci/metadata"
keys=$(mktemp -d "${TMPDIR:-/tmp}/tinnox-ci-key.XXXXXX")
trap 'rm -rf "$keys"' EXIT
chmod 700 "$keys"

# What this run may not take from the environment of whoever runs it.
unset TINNOX_HOSTNAME TINNOX_SSH_PUBKEY
export TINNOX_WIFI_FILE=none

if [ "$mode" = release ]; then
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
fi

rm -rf "$ci"
mkdir -p "$release" "$metadata"

# What the inspection (read by build.sh from the finished image file) must say of a variant.
expect() { # variant, then lines that must appear in its inspection.txt
  local variant=$1 line
  shift
  for line in "$@"; do
    grep -qxF -- "$line" "$here/out/$variant/inspection.txt" ||
      fail "the $variant image's inspection lacks the line '$line'"
  done
}

for variant in $variants; do
  df -h "$here" || true # the runner's free space, for a build that runs out of it
  if [ "$variant" = test ]; then
    TINNOX_SSH_PUBKEY="$keys/authorized.pub" "$here/build.sh" test
    expect test 'present  /usr/sbin/sshd' 'present  /usr/sbin/avahi-daemon' \
      'present  /etc/ssh/sshd_config.d/01pubkey-only.conf' \
      'Wi-Fi WPA3 (SAE): off (brcmfmac.feature_disable=0x2282000)'
  else
    "$here/build.sh" field
    expect field 'absent   /usr/sbin/sshd' 'absent   /usr/sbin/avahi-daemon' \
      'absent   /etc/ssh/sshd_config.d/01pubkey-only.conf' \
      'Wi-Fi WPA3 (SAE): driver default'
    ! grep -q 'brcmfmac.feature_disable' "$here/out/field/inspection.txt" ||
      fail "the field image's kernel command line turns the Wi-Fi driver's WPA3 off"
  fi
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
  grep -Eq '^TINNOX_PLAYER_URL=(https://|http://(127\.0\.0\.1|\[::1\])[:/])' "$here/out/$variant/inspection.txt" ||
    fail "the $variant image has no valid player address"
  # The supervisor and the device player of step 11, with step 12's watchdog actions (README.md
  # section 17): the files, built for the test environment's API (images from CI never talk to
  # another; the setup of step 14 names it, README.md 18.4), the kiosk on the supervisor's
  # address with the allowlist, the unit as its own user on 127.0.0.1:7421 only, filtered to
  # loopback, its directories on /data its own with mode 0700, the two path units and the
  # nightly restart.
  api=https://app.test.tinnox-one.com.au
  expect "$variant" 'TINNOX_PLAYER_URL=http://127.0.0.1:7421/' \
    'kiosk-browser loopback profile=/data/kiosk/chromium' \
    'kiosk-browser loopback cache=/data/kiosk/chromium-cache' \
    'policy URLAllowlist: ["http://127.0.0.1:7421", "data:*"]' \
    'present  /usr/bin/node' 'present  /usr/lib/tinnox/supervisor/supervisor.mjs' \
    'present  /usr/lib/tinnox/supervisor/BUILD-INFO' 'present  /usr/share/tinnox/player/index.html' \
    'present  /usr/lib/systemd/system/tinnox-supervisor.service' \
    'present  /etc/systemd/system/multi-user.target.wants/tinnox-supervisor.service' \
    'present  /usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf' \
    'present  /etc/systemd/system/paths.target.wants/tinnox-watchdog-browser.path' \
    'present  /etc/systemd/system/paths.target.wants/tinnox-watchdog-reboot.path' \
    'present  /etc/systemd/system/timers.target.wants/tinnox-browser-nightly.timer' \
    'present  /usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-supervisor.conf' \
    "build-info api_origin: $api" 'supervisor.mjs in the image: the SHA-256 of BUILD-INFO' \
    "player connect-src 'self' $api" \
    'tinnox-supervisor.service: User=tinnox-supervisor' \
    'tinnox-supervisor.service: Environment=TINNOX_SUPERVISOR_HOST=127.0.0.1' \
    'tinnox-supervisor.service: Environment=TINNOX_SUPERVISOR_PORT=7421' \
    'tinnox-supervisor.service: Environment=TINNOX_SUPERVISOR_DATA_DIR=/data/supervisor' \
    'tinnox-supervisor.service: ExecStart=/usr/bin/node /usr/lib/tinnox/supervisor/supervisor.mjs' \
    'tinnox-supervisor.service: IPAddressDeny=any' 'tinnox-supervisor.service: IPAddressAllow=localhost' \
    'tinnox-supervisor.service: SocketBindAllow=ipv4:tcp:7421' 'tinnox-supervisor.service: SocketBindDeny=any' \
    'tinnox-supervisor.service: ProtectSystem=strict' 'tinnox-supervisor.service: NoNewPrivileges=yes' \
    'tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf: Environment='"'"'TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND=["/usr/bin/touch","/run/tinnox-watchdog/restart-browser"]'"'" \
    'tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf: Environment='"'"'TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND=["/usr/bin/touch","/run/tinnox-watchdog/restart-device"]'"'" \
    'tinnox-watchdog-browser.path: PathExists=/run/tinnox-watchdog/restart-browser' \
    'tinnox-watchdog-browser.service: ExecStart=/usr/bin/systemctl restart tinnox-browser.service' \
    'tinnox-watchdog-reboot.path: PathExists=/run/tinnox-watchdog/restart-device' \
    'tinnox-watchdog-reboot.service: ExecStart=/usr/bin/systemctl --no-block reboot' \
    'tinnox-browser-nightly.timer: OnCalendar=*-*-* 03:30:00' \
    'user tinnox-supervisor: other groups: none' \
    'data /supervisor: mode 0700, owner tinnox-supervisor' 'data /log/supervisor: mode 0700, owner tinnox-supervisor' \
    '  multi-user.target.wants/tinnox-supervisor.service' \
    '  paths.target.wants/tinnox-watchdog-browser.path' '  paths.target.wants/tinnox-watchdog-reboot.path' \
    '  timers.target.wants/tinnox-browser-nightly.timer'
  grep -Eq '^nodejs package: (2[0-9]|[3-9][0-9])\.' "$here/out/$variant/inspection.txt" ||
    fail "the $variant image has no nodejs package of version 20 or later"
  expect "$variant" 'user tinnox-supervisor: uid 942, home /nonexistent, shell /usr/sbin/nologin' \
    'tinnox-watchdog-browser.service: TimeoutStartSec=60' 'tinnox-watchdog-reboot.service: TimeoutStartSec=60' \
    'tinnox-browser.service.d: SocketBindDeny=tcp:7421' 'tinnox-compositor.service.d: SocketBindDeny=tcp:7421' \
    'user@kiosk.service.d: SocketBindDeny=tcp:7421'
  # The hardening of step 4 (README.md section 16), all switches on: the read-only root and the
  # initramfs that sets it up, the boot partition read-only, the journal and the clock on /data,
  # no machine identity in the image, the hardware watchdog, the journal's caps, the sandbox and
  # the firewall loaded at boot with inbound dropped.
  expect "$variant" 'read-only root: overlayroot=tmpfs:recurse=0' \
    'initramfs on the boot partition: the root file system /boot/initrd.img (same SHA-256)' \
    'boot partition: defaults,ro,noatime,umask=0077,errors=remount-ro' \
    'bind mount: /data/log/journal on /var/log/journal (bind,nofail,x-systemd.requires-mounts-for=/data,x-systemd.after=tinnox-data-dirs.service)' \
    'bind mount: /data/system/timesync on /var/lib/systemd/timesync (bind,nofail,x-systemd.requires-mounts-for=/data,x-systemd.after=tinnox-data-dirs.service)' \
    '/etc/machine-id size: 0' \
    'system.conf.d/50-tinnox-watchdog.conf: RuntimeWatchdogSec=15s' \
    'journald.conf.d/50-tinnox-journal.conf: SystemMaxUse=64M' \
    'journald.conf.d/50-tinnox-journal.conf: SystemKeepFree=256M' \
    'journald.conf.d/50-tinnox-journal.conf: RuntimeMaxUse=32M' \
    'tinnox-browser.service.d/50-tinnox-sandbox.conf: NoNewPrivileges=yes' \
    'tinnox-compositor.service.d/50-tinnox-sandbox.conf: NoNewPrivileges=yes' \
    '  type filter hook input priority filter; policy drop;' \
    '  sysinit.target.wants/nftables.service' \
    '  sysinit.target.wants/tinnox-journal-trim.service' \
    'sysctl.d/50-tinnox-panic.conf: kernel.panic = 10' 'sysctl.d/50-tinnox-kernel.conf: kernel.sysrq = 0' \
    'sysctl.d/50-tinnox-kernel.conf: kernel.dmesg_restrict = 1' \
    'sysctl.d/50-tinnox-network.conf: net.ipv4.conf.*.accept_redirects = 0' \
    'sysctl.d/50-tinnox-network.conf: net.ipv4.conf.*.secure_redirects = 0' \
    'sysctl.d/50-tinnox-network.conf: net.ipv6.conf.*.accept_redirects = 0' \
    '  icmp type redirect drop' '  icmpv6 type mld-listener-query ip6 saddr fe80::/10 accept' \
    'user@kiosk.service.d/50-tinnox-sandbox.conf: NoNewPrivileges=yes' \
    '  icmp type echo-request accept' \
    '  meta nfproto ipv4 udp sport 67 udp dport 68 accept' \
    'policy ComponentUpdatesEnabled: false' 'policy SafeBrowsingProtectionLevel: 0' \
    'policy NetworkPredictionOptions: 2' 'policy DnsOverHttpsMode: "off"' 'policy BackgroundModeEnabled: false'
  # A failure before systemd runs restarts the board (panic=10 on the kernel command line).
  awk '/^== cmdline.txt/ { getline; found = 1; ok = (" " $0 " " ~ / panic=10 /) } END { exit !(found && ok) }' \
    "$here/out/$variant/inspection.txt" || fail "the $variant image's kernel command line lacks panic=10"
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
    'data-dirs.d/tinnox-supervisor.conf: d /data/supervisor 0700 tinnox-supervisor tinnox-supervisor -' \
    'data-dirs.d/tinnox-supervisor.conf: d /data/log/supervisor 0700 tinnox-supervisor tinnox-supervisor -' \
    'data-dirs.d/tinnox-hardening.conf: d /data/log/journal 2755 root systemd-journal -' \
    'data-dirs.d/tinnox-hardening.conf: d /data/system/timesync 0755 systemd-timesync systemd-timesync -' \
    'tinnox-compositor.service: RequiresMountsFor=/data' 'tinnox-compositor.service: Wants=tinnox-data-dirs.service' \
    'tinnox-compositor.service: After=tinnox-data-dirs.service' \
    'tinnox-browser.service: RequiresMountsFor=/data' 'tinnox-browser.service: Wants=tinnox-data-dirs.service' \
    'tinnox-browser.service: After=tinnox-data-dirs.service' \
    'tinnox-supervisor.service: RequiresMountsFor=/data /data/supervisor /data/log/supervisor' \
    'tinnox-supervisor.service: Wants=tinnox-data-dirs.service' 'tinnox-supervisor.service: After=tinnox-data-dirs.service' \
    'tmpfiles.d lines under /data: none' 'root partition /data (under the mount point): empty' \
    'data /kiosk: mode 0700, owner kiosk' \
    'kiosk key presses: ignored (90-tinnox-kiosk-no-keys.rules: libinput, inhibited, no power-switch tag)' \
    'logind: HandlePowerKeyLongPress=ignore' 'logind: HandleRebootKey=ignore' \
    'logind: HandleRebootKeyLongPress=ignore' 'logind: HandleSuspendKey=ignore' 'logind: HandleSuspendKeyLongPress=ignore' \
    'logind: HandleHibernateKey=ignore' 'logind: HandleHibernateKeyLongPress=ignore' \
    'ctrl-alt-del.target: masked' 'system.conf.d/50-tinnox-kiosk.conf: CtrlAltDelBurstAction=none' \
    'tinnox-compositor.service: ExecStartPre=-+/usr/bin/chvt 1' 'tinnox-wifi-backstop.service: enabled' \
    'kiosk pointer: not drawn (cursor theme tinnox-none, one transparent pixel)' \
    'NetworkManager: autoconnect-retries-default=0' 'NetworkManager: connection.auth-retries=0' \
    'NetworkManager.service.d: ExecStartPre=-/usr/libexec/tinnox/nm-known-profiles'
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
  # No Wi-Fi profile: the line after the heading is "  none".
  awk 'next_line { ok = ($0 == "  none"); next_line = 0; seen = 1 }
       /^Wi-Fi profiles/ { next_line = 1 }
       END { exit !(seen && ok) }' \
    "$here/out/$variant/inspection.txt" || fail "the $variant image has a Wi-Fi profile"
  # The image's Chromium, started by its own kiosk-browser, reads a 64 MiB asset as a blob, as
  # the device player does (README.md 17.6; with the profile in RAM it could not, CMS-62).
  "$here/check-large-media.sh" "$variant"
done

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
  size=$(wc -c < "$release/$name.img.gz" | tr -d ' ')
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
}"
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
what an image holds. \`SHA256SUMS\` lists every file of this release.
$notes_images
EOF

# A pull request keeps everything but the images.
for f in "$release"/*; do
  case $f in *.img.gz) ;; *) cp "$f" "$metadata/" ;; esac
done
cp "$ci/notes.md" "$metadata/notes.md"
(cd "$release" && for f in *; do printf '%s %s\n' "$(wc -c < "$f" | tr -d ' ')" "$f"; done) > "$metadata/files.txt"

echo
cat "$ci/notes.md"
echo
echo "ci.sh: $mode done. Release files in $release:"
cat "$metadata/files.txt"
