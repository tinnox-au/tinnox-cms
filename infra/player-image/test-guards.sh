#!/usr/bin/env bash
# Tests the image build's own checks, by hand (README.md section 19.7): the build guards
# (postbuild10-check-variant, postbuild20-check-supervisor, postbuild30-check-setup, and
# late/preimage90-check-cmdline for the kernel command line) are the image's only check, so a guard that was loosened by an edit would pass unnoticed. This plants one fault
# at a time and requires the checks to refuse each.
#
#   infra/player-image/ci.sh check          first: it builds the field image this needs
#   infra/player-image/test-guards.sh
#
# Run it after any change to a guard, to a file a guard reads (the unit, device-setup, the
# firewall, the layer's hooks), to build.sh's or ci.sh's refusals, or to this list; and add a fault
# here with every new guard check. It is not run by CI.
#
# Two parts:
#   1. What build.sh and ci.sh must refuse before an image is built, each run with a `docker` that
#      only fails, so a refusal that is gone cannot start a build.
#   2. The planted faults (the list at the end of this file), in the builder container on a copy of
#      the field image in out/field/: the image's root and data partitions are read out of the
#      image file once (the boot partition's files with them, at /boot/firmware, for the kernel
#      command line), and for each fault an overlay over them gets the fault, then the four
#      guards run on it as the build runs them (with the values of out/field/config.yaml). The
#      copy without a fault must pass, each fault must make a guard fail, and each line named
#      EXPECT-PASS must pass. A fault whose plant no longer applies shows as MISSED. A fault named
#      `oom: ...` must be refused with a message that names OOMPolicy (the kiosk units' check),
#      since other guards also refuse some of the files it plants; `G1: ...` to
#      `G4: ...` (the lockdown checks of docs/wayfinding-kiosk-design.md 13.4) likewise by theirs.
#
# The field image must be one built from trust files with a plain root, as `ci.sh check` builds
# it. Prints one line per check and a summary naming the
# commit; exits 1 when anything was missed. It writes nothing to out/field/ and leaves no
# container or volume (the container's work is an anonymous volume, removed with it). The trust
# files it plants are throwaway ones (make-throwaway-trust.sh: their private keys are deleted).
# Takes about three minutes, and the release tool's two builds of a factory release before it.
# Runs on macOS's own bash 3.2; needs Docker, Node and `npm ci` done.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)

# The planted faults: name|commands. The commands run in the overlay's root with $fs (the root,
# its data partition mounted on $fs/data), $app (the app directory build.sh hands the build) and
# /in (throwaway trust files: trustdev with a development root, trustother signed by another root,
# trustelsewhere for another API origin; factory-display-mode-1 and factory-fetcher-1, factory
# releases that need that image feature, which swap_factory puts in place of the image's). A fault
# that needs a build switch set another way (since CMS-18 web_window, web_frame and
# hardening_kiosk_lockdown; and trust_development_root, removed, to show it lets nothing through)
# writes it to /w/env. reframe_factory changes
# what the factory release's page may frame, with the release's records made to agree.
faults() {
  cat << 'FAULTS'
baseline|true
# The trust files
trust: a development root on the field build|cp /in/trustdev/roots.json /in/trustdev/keyset.json $fs/opt/tinnox/trust/ && cp /in/trustdev/roots.json /in/trustdev/keyset.json $app/trust/ && for f in trust/roots.json trust/keyset.json; do s=$(cd $fs/opt/tinnox && sha256sum $f); sed -i "s|^image: .*  $f\$|image: $s|" $fs/opt/tinnox/BUILD-INFO; done
trust: a development root on the field build, the removed switch set|cp /in/trustdev/roots.json /in/trustdev/keyset.json $fs/opt/tinnox/trust/ && cp /in/trustdev/roots.json /in/trustdev/keyset.json $app/trust/ && for f in trust/roots.json trust/keyset.json; do s=$(cd $fs/opt/tinnox && sha256sum $f); sed -i "s|^image: .*  $f\$|image: $s|" $fs/opt/tinnox/BUILD-INFO; done && echo 'export IGconf_tinnox_trust_development_root=y' > /w/env
trust: BUILD-INFO with the removed switch's line|echo 'trust_development_root: n' >> $fs/opt/tinnox/BUILD-INFO
trust: no keyset.json|rm $fs/opt/tinnox/trust/keyset.json
trust: a key set signed by other roots|cp /in/trustother/keyset.json $fs/opt/tinnox/trust/ && cp /in/trustother/keyset.json $app/trust/
trust: a key set for another origin|cp /in/trustelsewhere/roots.json /in/trustelsewhere/keyset.json $fs/opt/tinnox/trust/ && cp /in/trustelsewhere/roots.json /in/trustelsewhere/keyset.json $app/trust/
trust: roots.json writable by the group|chmod 0664 $fs/opt/tinnox/trust/roots.json
trust: keyset.json the supervisor's|chown 942:942 $fs/opt/tinnox/trust/keyset.json
trust: a third file in the trust directory|cp $fs/opt/tinnox/trust/roots.json $fs/opt/tinnox/trust/roots.json.old
trust: roots.json not the one build.sh was given|printf ' ' >> $app/trust/roots.json
# The image's Node (node.pin)
node: not the pinned binary|printf 'x' >> $fs/usr/bin/node
node: a link to the binary|mv $fs/usr/bin/node $fs/usr/bin/node-pinned && ln -s node-pinned $fs/usr/bin/node
node: writable by its group|chmod 0775 $fs/usr/bin/node
node: Debian's nodejs marked installed|printf 'Package: nodejs\nStatus: install ok installed\nPriority: optional\nSection: javascript\nMaintainer: x\nArchitecture: arm64\nVersion: 20.19.2\nDescription: x\n\n' >> $fs/var/lib/dpkg/status
# The factory release and BUILD-INFO
factory: a byte of a bundle file changed|f=$(ls $fs/opt/tinnox/factory/bundle/assets/*.js | head -n 1); printf 'x' | dd of="$f" bs=1 seek=10 conv=notrunc status=none
factory: an unlisted file|echo x > $fs/opt/tinnox/factory/bundle/extra.txt
factory: a listed file missing|rm $fs/opt/tinnox/factory/supervisor/release-config.json
factory: release.json for another origin|sed -i 's|"environment":"https://app.test.tinnox-one.com.au"|"environment":"https://app.other.tinnox-one.com.au"|' $fs/opt/tinnox/factory/release.json
factory: a source map|touch $fs/opt/tinnox/factory/bundle/assets/x.js.map
factory: a link in the release|ln -s main.js $fs/opt/tinnox/factory/supervisor/link.js
factory: a file writable by others|chmod 0666 $fs/opt/tinnox/factory/supervisor/main.js
factory: step 11's player left in place|mkdir -p $fs/usr/share/tinnox/player && echo x > $fs/usr/share/tinnox/player/index.html
factory: step 11's supervisor left in place|mkdir -p $fs/usr/lib/tinnox/supervisor && echo x > $fs/usr/lib/tinnox/supervisor/supervisor.mjs
build-info: the device build's list of files|printf 'files:\n0000  player/index.html\n' >> $fs/opt/tinnox/BUILD-INFO
# The launcher
launcher: not the one build.sh built|printf '\n' >> $fs/opt/tinnox/launcher/launcher.mjs
launcher: a second file beside it|cp $fs/opt/tinnox/launcher/launcher.mjs $fs/opt/tinnox/launcher/old.mjs
launcher: one that never starts the release, with BUILD-INFO made to agree|printf 'process.stdout.write("{\\"event\\":\\"launcher_started\\"}\\n"); setInterval(() => {}, 1000);\n' > $app/launcher.mjs && cp $app/launcher.mjs $fs/opt/tinnox/launcher/launcher.mjs && s=$(cd $fs/opt/tinnox && sha256sum launcher/launcher.mjs) && sed -i "s|^image: .*  launcher/launcher.mjs\$|image: $s|" $fs/opt/tinnox/BUILD-INFO
launcher: one whose supervisor loses its state, with BUILD-INFO made to agree|perl -0pi -e 's/cwd: config\.playerDir,\n(\s*)env,/cwd: config.playerDir,\n$1env: { ...env, TINNOX_SUPERVISOR_DATA_DIR: "\/tmp\/elsewhere-" + process.pid },/' $fs/opt/tinnox/launcher/launcher.mjs && grep -q elsewhere- $fs/opt/tinnox/launcher/launcher.mjs && cp $fs/opt/tinnox/launcher/launcher.mjs $app/launcher.mjs && s=$(cd $fs/opt/tinnox && sha256sum launcher/launcher.mjs) && sed -i "s|^image: .*  launcher/launcher.mjs\$|image: $s|" $fs/opt/tinnox/BUILD-INFO
# The Wi-Fi recovery's driver reload (README.md 15.3)
wifi: the driver unit may do more than load modules|sed -i 's/^CapabilityBoundingSet=CAP_SYS_MODULE$/CapabilityBoundingSet=CAP_SYS_MODULE CAP_NET_ADMIN/' $fs/usr/lib/systemd/system/tinnox-wifi-driver@.service
wifi: the driver unit runs another command|sed -i 's|^ExecStart=.*|ExecStart=/bin/sh -c %i|' $fs/usr/lib/systemd/system/tinnox-wifi-driver@.service
wifi: the driver unit enabled|ln -s /usr/lib/systemd/system/tinnox-wifi-driver@.service $fs/etc/systemd/system/multi-user.target.wants/tinnox-wifi-driver@reload.service
wifi: the driver script missing|rm $fs/usr/libexec/tinnox/wifi-driver
# The backstop's mode file across a restart (README.md 15.3)
wifi: the backstop's mode file lost at a restart|sed -i '/^RuntimeDirectoryPreserve=yes$/d' $fs/usr/lib/systemd/system/tinnox-wifi-backstop.service
wifi: the backstop without its runtime directory|sed -i '/^RuntimeDirectory=tinnox-wifi-backstop$/d' $fs/usr/lib/systemd/system/tinnox-wifi-backstop.service
wifi: a drop-in for the backstop|mkdir -p $fs/etc/systemd/system/tinnox-wifi-backstop.service.d && printf '[Service]\nRuntimeDirectoryPreserve=no\n' > $fs/etc/systemd/system/tinnox-wifi-backstop.service.d/x.conf
wifi: RuntimeDirectoryPreserve=no after the reviewed line|sed -i 's/^RuntimeDirectoryPreserve=yes$/&\nRuntimeDirectoryPreserve = no/' $fs/usr/lib/systemd/system/tinnox-wifi-backstop.service
wifi: a backstop unit of the same name in /etc|cp $fs/usr/lib/systemd/system/tinnox-wifi-backstop.service $fs/etc/systemd/system/ && sed -i '/^RuntimeDirectoryPreserve=yes$/d' $fs/etc/systemd/system/tinnox-wifi-backstop.service
wifi: a drop-in for a prefix of the backstop's name|mkdir -p $fs/usr/lib/systemd/system/tinnox-wifi-.service.d && printf '[Service]\nRuntimeDirectoryPreserve=no\n' > $fs/usr/lib/systemd/system/tinnox-wifi-.service.d/x.conf
# The unit: its reviewed lines
unit: KillMode=control-group|sed -i 's/^KillMode=mixed$/KillMode=control-group/' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: test limits in the unit|sed -i 's|^Environment=TINNOX_LAUNCHER_PRODUCT=.*|&\nEnvironment=TINNOX_LAUNCHER_TEST_LIMITS={"healthyWithinMs":1000}|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: test limits in a drop-in in /etc|mkdir -p $fs/etc/systemd/system/tinnox-supervisor.service.d && printf '[Service]\nEnvironment=TINNOX_LAUNCHER_TEST_LIMITS={"healthyWithinMs":1000}\n' > $fs/etc/systemd/system/tinnox-supervisor.service.d/90-limits.conf
unit: test limits in the manager's default environment|mkdir -p $fs/etc/systemd/system.conf.d && printf '[Manager]\nDefaultEnvironment=TINNOX_LAUNCHER_TEST_LIMITS={"healthyWithinMs":1000}\n' > $fs/etc/systemd/system.conf.d/90-limits.conf
unit: test limits in environment.d|mkdir -p $fs/usr/lib/environment.d && echo 'TINNOX_LAUNCHER_TEST_LIMITS={}' > $fs/usr/lib/environment.d/90-limits.conf
unit: the old data directory|sed -i 's|^Environment=TINNOX_SUPERVISOR_PORT=7421$|&\nEnvironment=TINNOX_SUPERVISOR_DATA_DIR=/data/supervisor|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: another launcher Node|sed -i 's|^Environment=TINNOX_LAUNCHER_PRODUCT=.*|&\nEnvironment=TINNOX_LAUNCHER_NODE=/usr/bin/node|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: another origin|sed -i 's|^Environment=TINNOX_LAUNCHER_ENVIRONMENT=.*|Environment=TINNOX_LAUNCHER_ENVIRONMENT=https://app.other.tinnox-one.com.au|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: the media reserve not raised|sed -i 's|^Environment=TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES=.*|Environment=TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES=1073741824|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a setting given twice on one Environment line|sed -i 's|^Environment=TINNOX_SUPERVISOR_PORT=7421$|&\nEnvironment=TINNOX_SUPERVISOR_PORT=7421 TINNOX_SUPERVISOR_DATA_DIR=/data/supervisor|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: an EnvironmentFile|sed -i 's|^ExecStart=.*|&\nEnvironmentFile=-/data/launcher.env|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: the supervisor started directly|sed -i 's|^ExecStart=.*|ExecStart=/usr/bin/node /opt/tinnox/factory/supervisor/main.js|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second ExecStart|sed -i 's|^ExecStart=.*|&\nExecStart=/usr/bin/node /opt/tinnox/factory/supervisor/main.js|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: Restart=on-failure|sed -i 's/^Restart=always$/Restart=on-failure/' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: no Wants= of the data directories|sed -i '/^Wants=tinnox-data-dirs.service$/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: not ordered before the kiosk|sed -i '/^Before=tinnox-compositor.service tinnox-browser.service$/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service
# The unit: one writable mount for the update, and what that mount lets the user write
unit: not writable on /data/update|sed -i 's|^ReadWritePaths=.*|ReadWritePaths=/data/releases /data/player|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: one ReadWritePaths entry per directory|sed -i 's|^ReadWritePaths=/data$|ReadWritePaths=/data/releases /data/update /data/player|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: /data with /data/update as a mount of its own|sed -i 's|^ReadWritePaths=/data$|ReadWritePaths=/data /data/update|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second ReadWritePaths line for /data/releases|sed -i 's|^ReadWritePaths=/data$|&\nReadWritePaths=/data/releases|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: BindPaths of /data/update|sed -i 's|^ReadWritePaths=/data$|&\nBindPaths=/data/update|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: ReadOnlyPaths of /data/releases|sed -i 's|^ReadWritePaths=/data$|&\nReadOnlyPaths=/data/releases|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: TemporaryFileSystem on /data/player|sed -i 's|^ReadWritePaths=/data$|&\nTemporaryFileSystem=/data/player|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
data: a directory of the supervisor's elsewhere on /data|install -d -m 0700 -o 942 -g 942 $fs/data/extra
data: a directory anyone may write|install -d -m 0777 $fs/data/system/drop
data: a file the supervisor's group may write|install -m 0664 -g 942 /dev/null $fs/data/tinnox/note
data: /data writable by its group|chmod 0775 $fs/data
# The unit: a later line of a key would decide
unit: a second ProtectSystem=no|sed -i 's|^ProtectSystem=strict$|&\nProtectSystem=no|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second NoNewPrivileges=no|sed -i 's|^NoNewPrivileges=yes$|&\nNoNewPrivileges=no|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: an empty SocketBindDeny= that resets the list|sed -i 's|^SocketBindDeny=any$|&\nSocketBindDeny=|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second SocketBindAllow=any|sed -i 's|^SocketBindDeny=any$|&\nSocketBindAllow=any|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second CapabilityBoundingSet with a capability|sed -i 's|^CapabilityBoundingSet=$|&\nCapabilityBoundingSet=CAP_SYS_ADMIN|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second TimeoutStopSec=5|sed -i 's|^TimeoutStopSec=30$|&\nTimeoutStopSec=5|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second RestartSec=600|sed -i 's|^RestartSec=5$|&\nRestartSec=600|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second StartLimitIntervalSec=10|sed -i 's|^StartLimitIntervalSec=0$|&\nStartLimitIntervalSec=10|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second ReadWritePaths=/|sed -i 's|^ReadWritePaths=/data$|&\nReadWritePaths=/|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second User=root|sed -i 's|^User=tinnox-supervisor$|&\nUser=root|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
# The unit: forms systemd reads that a check by line would not
unit: a second ProtectSystem written with spaces around the =|sed -i 's|^ProtectSystem=strict$|&\nProtectSystem = no|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second NoNewPrivileges, indented|sed -i 's|^NoNewPrivileges=yes$|&\n  NoNewPrivileges=no|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a line that continues on the next|sed -i 's|^UMask=0077$|UMask=0077 \\|' $fs/usr/lib/systemd/system/tinnox-supervisor.service && grep -q '^UMask=0077 \\$' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a drop-in for every service (service.d)|mkdir -p $fs/etc/systemd/system/service.d && printf '[Service]\nProtectSystem=no\n' > $fs/etc/systemd/system/service.d/90-open.conf
unit: a drop-in for every tinnox- service (tinnox-.service.d)|mkdir -p $fs/usr/lib/systemd/system/tinnox-.service.d && printf '[Service]\nProtectSystem=no\n' > $fs/usr/lib/systemd/system/tinnox-.service.d/90-open.conf
unit: a drop-in in /usr/local/lib/systemd/system|mkdir -p $fs/usr/local/lib/systemd/system/tinnox-supervisor.service.d && printf '[Service]\nProtectSystem=no\n' > $fs/usr/local/lib/systemd/system/tinnox-supervisor.service.d/90-open.conf
unit: a line with spaces around the = in the watchdog's drop-in|sed -i 's|^RuntimeDirectoryMode=0700$|&\n ReadWritePaths = /|' $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf
# The network: the firewall's chains for the supervisor's user and the fetcher's, and the packet filter
firewall: no jump for the supervisor's user|sed -i '/meta skuid 942 jump supervisor_out/d' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: no jump for the fetcher's user|sed -i '/meta skuid 943 jump fetcher_out/d' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: both users may send anything|sed -i 's/^\t\tcounter drop$/\t\taccept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: another API port|sed -i 's/^define tinnox_api_port = 443$/define tinnox_api_port = 8443/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the supervisor's chain for another user|sed -i 's/meta skuid 942/meta skuid 1000/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the fetcher's chain for another user|sed -i 's/meta skuid 943/meta skuid 1000/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: UDP to any port|sed -i 's/^\t\tudp dport 53 accept$/\t\tmeta l4proto udp accept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the supervisor's user may send to port 443 again|sed -i 's/^\t\toif lo accept$/&\n\t\ttcp dport 443 accept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the fetcher may send anything on loopback|sed -i 's/^\t\tudp dport 53 accept$/\t\toif lo accept\n&/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
unit: no packet filter|sed -i '/^IPAddressDeny=any$/d; /^IPAddressAllow=localhost$/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a packet filter that drops nothing|sed -i '/^IPAddressDeny=any$/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: the packet filter lets every address through|sed -i 's|^IPAddressAllow=localhost$|IPAddressAllow=any|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: the packet filter lets one more network through|sed -i 's|^IPAddressAllow=localhost$|&\nIPAddressAllow=10.0.0.0/8|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a second IPAddressDeny= that is empty and resets the list|sed -i 's|^IPAddressDeny=any$|&\nIPAddressDeny=|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: an egress BPF program|sed -i 's|^SocketBindDeny=any$|&\nIPEgressFilterPath=/sys/fs/bpf/x|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: IPAddressDeny=multicast beside the reviewed two|sed -i 's|^SocketBindDeny=any$|&\nIPAddressDeny=multicast|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: a packet filter line in the watchdog's drop-in|echo 'IPAddressAllow=any' >> $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf
unit: IPv6 sockets back for the supervisor|sed -i 's|^RestrictAddressFamilies=AF_UNIX AF_INET$|& AF_INET6|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: no fetcher socket for the supervisor|sed -i '/^Environment=TINNOX_SUPERVISOR_FETCHER_SOCKET=/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: another socket than the fetcher's|sed -i 's|^Environment=TINNOX_SUPERVISOR_FETCHER_SOCKET=.*|Environment=TINNOX_SUPERVISOR_FETCHER_SOCKET=/data/update/fetcher.sock|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: the supervisor not in the fetcher's group|sed -i '/^SupplementaryGroups=tinnox-fetcher$/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service
unit: the supervisor in one more group|sed -i 's|^SupplementaryGroups=tinnox-fetcher$|& systemd-journal|' $fs/usr/lib/systemd/system/tinnox-supervisor.service
# The fetcher: its file, its user, its unit and its socket
fetcher: no fetcher.mjs|rm $fs/opt/tinnox/fetcher/fetcher.mjs
fetcher: not the one build.sh built|printf '\n' >> $fs/opt/tinnox/fetcher/fetcher.mjs
fetcher: a second file beside it|cp $fs/opt/tinnox/fetcher/fetcher.mjs $fs/opt/tinnox/fetcher/old.mjs
fetcher: fetcher.mjs writable by the supervisor|chown 942:942 $fs/opt/tinnox/fetcher/fetcher.mjs
fetcher: one that asks any address, with BUILD-INFO made to agree|sed -i 's|  return "destination";|  return { url, api: false };|' $fs/opt/tinnox/fetcher/fetcher.mjs && ! grep -q 'return "destination";' $fs/opt/tinnox/fetcher/fetcher.mjs && cp $fs/opt/tinnox/fetcher/fetcher.mjs $app/fetcher.mjs && s=$(cd $fs/opt/tinnox && sha256sum fetcher/fetcher.mjs) && sed -i "s|^image: .*  fetcher/fetcher.mjs\$|image: $s|" $fs/opt/tinnox/BUILD-INFO
fetcher: one that sends a token to the file host, with BUILD-INFO made to agree|sed -i 's|if (!target.api) return "authorization";||' $fs/opt/tinnox/fetcher/fetcher.mjs && ! grep -q 'return "authorization";' $fs/opt/tinnox/fetcher/fetcher.mjs && cp $fs/opt/tinnox/fetcher/fetcher.mjs $app/fetcher.mjs && s=$(cd $fs/opt/tinnox && sha256sum fetcher/fetcher.mjs) && sed -i "s|^image: .*  fetcher/fetcher.mjs\$|image: $s|" $fs/opt/tinnox/BUILD-INFO
fetcher: one whose socket anyone may open, with BUILD-INFO made to agree|sed -i 's|process.umask(79);|process.umask(0);|; s|chmod(config.socketPath, 432)|chmod(config.socketPath, 438)|' $fs/opt/tinnox/fetcher/fetcher.mjs && grep -q 'chmod(config.socketPath, 438)' $fs/opt/tinnox/fetcher/fetcher.mjs && cp $fs/opt/tinnox/fetcher/fetcher.mjs $app/fetcher.mjs && s=$(cd $fs/opt/tinnox && sha256sum fetcher/fetcher.mjs) && sed -i "s|^image: .*  fetcher/fetcher.mjs\$|image: $s|" $fs/opt/tinnox/BUILD-INFO
fetcher: its unit not enabled|rm $fs/etc/systemd/system/multi-user.target.wants/tinnox-fetcher.service
fetcher: another API origin|sed -i 's|^Environment=TINNOX_FETCHER_API_ORIGIN=.*|Environment=TINNOX_FETCHER_API_ORIGIN=https://app.other.tinnox-one.com.au|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: another file host than the factory release's|sed -i 's|^Environment=TINNOX_FETCHER_FILE_BASE=.*|Environment=TINNOX_FETCHER_FILE_BASE=https://files.other.example|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: another socket than the supervisor is given|sed -i 's|^Environment=TINNOX_FETCHER_SOCKET=.*|Environment=TINNOX_FETCHER_SOCKET=/run/tinnox-fetcher/other.sock|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: one more certificate authority for it|sed -i 's|^Environment=TINNOX_FETCHER_SOCKET=.*|&\nEnvironment=NODE_EXTRA_CA_CERTS=/data/update/ca.pem|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: certificates not checked|sed -i 's|^Environment=TINNOX_FETCHER_SOCKET=.*|&\nEnvironment=NODE_TLS_REJECT_UNAUTHORIZED=0|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: an EnvironmentFile|sed -i 's|^ExecStart=.*|&\nEnvironmentFile=-/data/fetcher.env|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a second User=root|sed -i 's|^User=tinnox-fetcher$|&\nUser=root|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: run as the supervisor's user|sed -i 's|^User=tinnox-fetcher$|User=tinnox-supervisor|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a second ExecStart|sed -i 's|^ExecStart=.*|&\nExecStart=/usr/bin/node /data/update/fetcher.mjs|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a command before it starts|sed -i 's|^ExecStart=.*|ExecStartPre=/bin/true\n&|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a socket directory anyone may enter|sed -i 's|^RuntimeDirectoryMode=0750$|RuntimeDirectoryMode=0755|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a umask that opens its socket to all|sed -i 's|^UMask=0007$|UMask=0000|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a packet filter that would stop every update|sed -i 's|^SocketBindDeny=any$|&\nIPAddressDeny=any|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: it may bind a port|sed -i '/^SocketBindDeny=any$/d' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a path it may write|sed -i 's|^ProtectSystem=strict$|&\nReadWritePaths=/data|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: Restart=on-failure|sed -i 's/^Restart=always$/Restart=on-failure/' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a line with spaces around the =|sed -i 's|^ProtectSystem=strict$|&\nProtectSystem = no|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a file of the supervisor's bound over its program|sed -i 's|^ProtectSystem=strict$|&\nBindReadOnlyPaths=/data/update/f.mjs:/opt/tinnox/fetcher/fetcher.mjs|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: another root directory|sed -i 's|^ProtectSystem=strict$|&\nRootDirectory=/data/update/root|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a condition that runs a command as root|sed -i 's|^ExecStart=.*|ExecCondition=+/data/update/run\n&|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: a working directory on /data|sed -i 's|^ExecStart=.*|&\nWorkingDirectory=/data/update|' $fs/usr/lib/systemd/system/tinnox-fetcher.service
fetcher: the browser's unit in its group by number|printf '[Service]\nSupplementaryGroups=943\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/60-fetcher.conf
fetcher: the compositor's unit run as its group by number|printf '[Service]\nGroup=943\n' > $fs/usr/lib/systemd/system/tinnox-compositor.service.d/60-fetcher.conf
fetcher: a drop-in for it|mkdir -p $fs/etc/systemd/system/tinnox-fetcher.service.d && printf '[Service]\nUser=root\n' > $fs/etc/systemd/system/tinnox-fetcher.service.d/90-root.conf
fetcher: a second unit file for it in /etc|cp $fs/usr/lib/systemd/system/tinnox-fetcher.service $fs/etc/systemd/system/tinnox-fetcher.service
fetcher: the kiosk user in its group|sed -i 's/^tinnox-fetcher:x:943:$/&kiosk/' $fs/etc/group && grep -q '^tinnox-fetcher:x:943:kiosk$' $fs/etc/group
fetcher: the browser's unit in its group|printf '[Service]\nSupplementaryGroups=tinnox-fetcher\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/60-fetcher.conf
fetcher: its user with a shell|sed -i 's|^\(tinnox-fetcher:.*\):/usr/sbin/nologin$|\1:/bin/bash|' $fs/etc/passwd && grep -q '^tinnox-fetcher:.*:/bin/bash$' $fs/etc/passwd
fetcher: its user in the supervisor's group|sed -i 's/^tinnox-supervisor:x:942:$/&tinnox-fetcher/' $fs/etc/group && grep -q '^tinnox-supervisor:x:942:tinnox-fetcher$' $fs/etc/group
fetcher: a directory of its own on /data|install -d -m 0700 -o 943 -g 943 $fs/data/fetcher
fetcher: a file of its group's in /etc|install -m 0640 -g 943 /dev/null $fs/etc/tinnox/fetcher.conf
fetcher: a sudo rule for it|mkdir -p $fs/etc/sudoers.d && echo 'tinnox-fetcher ALL=(ALL) NOPASSWD: ALL' > $fs/etc/sudoers.d/fetcher
# The image's features (README.md 19.12, board card CMS-82): the file, its form, what it lists
features: no image-features file|rm $fs/opt/tinnox/image-features
features: a link in its place|mv $fs/opt/tinnox/image-features $fs/etc/tinnox-image-features && ln -s /etc/tinnox-image-features $fs/opt/tinnox/image-features
features: writable by its group|chmod 0664 $fs/opt/tinnox/image-features
features: the supervisor's|chown 942:942 $fs/opt/tinnox/image-features
features: no line feed at the end|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\nweb-frame-1\nweb-window-1' > $f; done
features: a carriage return|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\r\nweb-frame-1\r\nweb-window-1\r\n' > $f; done
features: an empty line|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\n\nweb-frame-1\nweb-window-1\n' > $f; done
features: a comment|for f in $fs/opt/tinnox/image-features $app/image-features; do printf '# what the image has\nfetcher-1\nweb-frame-1\nweb-window-1\n' > $f; done
features: a name twice|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\nfetcher-1\nweb-frame-1\nweb-window-1\n' > $f; done
features: not sorted|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\nweb-window-1\nweb-frame-1\n' > $f; done
features: a name without its version|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher\nweb-frame-1\nweb-window-1\n' > $f; done
features: a name in capitals|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'Fetcher-1\nweb-frame-1\nweb-window-1\n' > $f; done
features: an unknown name|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\nteleport-1\nweb-frame-1\nweb-window-1\n' > $f; done
features: a reserved name the image does not have|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'display-mode-1\nfetcher-1\nweb-frame-1\nweb-window-1\n' > $f; done
features: fetcher-1 left out while the fetcher is there|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'web-frame-1\nweb-window-1\n' > $f; done
features: fetcher-1 claimed without the fetcher|rm -r $fs/opt/tinnox/fetcher $fs/usr/lib/systemd/system/tinnox-fetcher.service $fs/etc/systemd/system/multi-user.target.wants/tinnox-fetcher.service && sed -i '/^Environment=TINNOX_SUPERVISOR_FETCHER_SOCKET=/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service
features: not the one build.sh handed in|printf 'display-mode-1\nfetcher-1\nweb-frame-1\nweb-window-1\n' > $app/image-features
features: the factory release needs a reserved name the image lacks|swap_factory /in/factory-display-mode-1
EXPECT-PASS: the factory release needs fetcher-1, which the image has|swap_factory /in/factory-fetcher-1
# Web pages on screens (CMS-18, README.md section 20): the web window's unit, each line a control hangs on
web: the unit enabled at boot|ln -s /usr/lib/systemd/system/tinnox-web.service $fs/etc/systemd/system/multi-user.target.wants/tinnox-web.service
web: bound to nothing|sed -i '/^BindsTo=/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: not bound to root's lease nor to the supervisor|sed -i 's/^BindsTo=.*/BindsTo=tinnox-compositor.service tinnox-web-display.service/' $fs/usr/lib/systemd/system/tinnox-web.service
web: a polite stop signal|sed -i '/^KillSignal=SIGKILL$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: a long stop|sed -i 's/^TimeoutStopSec=2$/TimeoutStopSec=90/' $fs/usr/lib/systemd/system/tinnox-web.service
web: only the main process is killed|sed -i 's/^KillMode=control-group$/KillMode=process/' $fs/usr/lib/systemd/system/tinnox-web.service
web: an OOM kill not the unit's end|sed -i 's/^OOMPolicy=stop$/OOMPolicy=continue/' $fs/usr/lib/systemd/system/tinnox-web.service
web: every signal a clean end, a crash too|sed -i 's/^SuccessExitStatus=SIGKILL$/SuccessExitStatus=SIGKILL SIGSEGV SIGABRT SIGTRAP/' $fs/usr/lib/systemd/system/tinnox-web.service
web: no file system of its own for the profile|sed -i '/^TemporaryFileSystem=\/var\/lib\/tinnox-web/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: its file system without a size|sed -i 's/^\(TemporaryFileSystem=\/var\/lib\/tinnox-web:\)size=256M,/\1/' $fs/usr/lib/systemd/system/tinnox-web.service && ! grep -q 'size=256M' $fs/usr/lib/systemd/system/tinnox-web.service
web: the host's /tmp|sed -i '/^PrivateTmp=yes$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: the host's IPC|sed -i '/^PrivateIPC=yes$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: its IPC objects kept|sed -i '/^RemoveIPC=yes$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: may send to loopback|sed -i 's/^IPAddressDeny=.*/IPAddressDeny=link-local multicast/' $fs/usr/lib/systemd/system/tinnox-web.service
web: no packet filter of its own|sed -i '/^IPAddressDeny=/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: may bind a port|sed -i '/^SocketBindDeny=any$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: may bind the supervisor's port|sed -i 's/^SocketBindDeny=any$/SocketBindAllow=tcp:7421\n&/' $fs/usr/lib/systemd/system/tinnox-web.service
web: another socket family|sed -i 's/^RestrictAddressFamilies=.*/& AF_NETLINK/' $fs/usr/lib/systemd/system/tinnox-web.service
web: no memory limit|sed -i '/^MemoryMax=/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: no CPU limit|sed -i '/^CPUQuota=/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: no task limit|sed -i '/^TasksMax=/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: not the first to go when memory runs out|sed -i 's/^OOMScoreAdjust=500$/OOMScoreAdjust=-500/' $fs/usr/lib/systemd/system/tinnox-web.service
web: with the devices (the GPU)|sed -i '/^PrivateDevices=yes$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: the GPU bound in|sed -i 's/^PrivateDevices=yes$/&\nBindPaths=\/dev\/dri/' $fs/usr/lib/systemd/system/tinnox-web.service
web: a writable system|sed -i 's/^ProtectSystem=strict$/ProtectSystem=full/' $fs/usr/lib/systemd/system/tinnox-web.service
web: /data in reach|sed -i '/^InaccessiblePaths=\/data$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: other units' processes in sight|sed -i '/^ProtectProc=invisible$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: the kiosk's policy, not its own|sed -i '/^BindReadOnlyPaths=\/usr\/share\/tinnox\/web\/policy:/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: the host's /run, with the system bus|sed -i '/^TemporaryFileSystem=\/run:/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: the kiosk's runtime directory bound in (the plain compositor socket)|sed -i 's|^BindReadOnlyPaths=/run/tinnox-web /run/tinnox-web-display$|& /run/user|' $fs/usr/lib/systemd/system/tinnox-web.service && grep -q 'tinnox-web-display /run/user$' $fs/usr/lib/systemd/system/tinnox-web.service
web: the plain compositor socket by name|sed -i 's|^Environment=WAYLAND_DISPLAY=.*|Environment=WAYLAND_DISPLAY=/run/user/995/wayland-0|' $fs/usr/lib/systemd/system/tinnox-web.service
web: as the kiosk user|sed -i 's/^User=tinnox-web$/User=kiosk/' $fs/usr/lib/systemd/system/tinnox-web.service
web: in the kiosk's group too|sed -i 's/^Group=tinnox-web$/&\nSupplementaryGroups=kiosk/' $fs/usr/lib/systemd/system/tinnox-web.service
web: with new privileges|sed -i '/^NoNewPrivileges=yes$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: with a capability|sed -i 's/^CapabilityBoundingSet=$/CapabilityBoundingSet=CAP_NET_RAW/' $fs/usr/lib/systemd/system/tinnox-web.service
web: restarted by itself|sed -i 's/^Restart=no$/Restart=always/' $fs/usr/lib/systemd/system/tinnox-web.service
web: systemd gives up after quick starts|sed -i '/^StartLimitIntervalSec=0$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: no memory check before the launcher|sed -i '/^ExecStartPre=\/usr\/libexec\/tinnox\/web-memory$/d' $fs/usr/lib/systemd/system/tinnox-web.service
web: the memory check after the launcher's|sed -i -e '/^ExecStartPre=\/usr\/libexec\/tinnox\/web-memory$/d' -e 's|^ExecStartPre=/usr/libexec/tinnox/web-window check$|&\nExecStartPre=/usr/libexec/tinnox/web-memory|' $fs/usr/lib/systemd/system/tinnox-web.service && [ "$(grep -c '^ExecStartPre=' $fs/usr/lib/systemd/system/tinnox-web.service)" = 2 ]
web: the memory check may fail|sed -i 's|^ExecStartPre=/usr/libexec/tinnox/web-memory$|ExecStartPre=-/usr/libexec/tinnox/web-memory|' $fs/usr/lib/systemd/system/tinnox-web.service
web: a command before the launcher|sed -i 's|^ExecStart=.*|ExecStartPre=/bin/true\n&|' $fs/usr/lib/systemd/system/tinnox-web.service
web: a command of root's in the web unit|sed -i 's|^ExecStart=.*|&\nExecStopPost=+/usr/libexec/tinnox/web-root ended|' $fs/usr/lib/systemd/system/tinnox-web.service
web: the lease's end says nothing|sed -i '/^ExecStopPost=/d' $fs/usr/lib/systemd/system/tinnox-web-lease.service
web: the directories not made at boot|rm $fs/usr/lib/tmpfiles.d/tinnox-web.conf
web: root's directory the web user's|sed -i 's|^d /run/tinnox-web 0755 root root|d /run/tinnox-web 0755 tinnox-web root|' $fs/usr/lib/tmpfiles.d/tinnox-web.conf
web: another tmpfiles file on root's directory|echo 'd /run/tinnox-web 0777 root root -' > $fs/etc/tmpfiles.d/zz-web.conf
web: another tmpfiles file on it by a glob|echo 'z /run/tinnox-we* 0777 root root -' > $fs/etc/tmpfiles.d/zz-web.conf
web: another tmpfiles file on it through a link|echo 'd /run/tinnox-web 0777 root root -' > $fs/usr/share/zz-web && ln -s /usr/share/zz-web $fs/etc/tmpfiles.d/zz-web.conf
web: another tmpfiles file on a file inside it by a glob|echo 'z /run/tinnox-we*/request 0644 root root -' > $fs/etc/tmpfiles.d/zz-web.conf
web: another tmpfiles file on it, quoted and with no newline|printf 'd "/run//tinnox-web" 0777 root root -' > $fs/etc/tmpfiles.d/zz-web.conf
web: a tmpfiles file of the same name in /etc|ln -s /dev/null $fs/etc/tmpfiles.d/tinnox-web.conf
web: a tmpfiles file that opens all of /run|echo 'Z /run 0777 - - -' > $fs/etc/tmpfiles.d/zz-run.conf
web: a directory made by a command of the unit again|sed -i 's|^ExecStart=.*|ExecStartPre=+/usr/bin/install -d /run/tinnox-web-display\n&|' $fs/usr/lib/systemd/system/tinnox-web-display.service
web: a drop-in in /etc that empties the packet filter|mkdir -p $fs/etc/systemd/system/tinnox-web.service.d && printf '[Service]\nIPAddressDeny=\n' > $fs/etc/systemd/system/tinnox-web.service.d/override.conf
web: a drop-in in /usr/lib|mkdir -p $fs/usr/lib/systemd/system/tinnox-web.service.d && printf '[Service]\nPrivateDevices=no\n' > $fs/usr/lib/systemd/system/tinnox-web.service.d/50-x.conf
web: a line systemd reads and a check by line would not|printf '  PrivateDevices = no\n' >> $fs/usr/lib/systemd/system/tinnox-web.service
web: a unit of the same name in /etc|cp $fs/usr/lib/systemd/system/tinnox-web.service $fs/etc/systemd/system/tinnox-web.service
web: a setting moved under a section systemd does not read it in|sed -i -e '/^IPAddressDeny=/d' -e 's/^\[Unit\]$/&\nIPAddressDeny=localhost link-local multicast/' $fs/usr/lib/systemd/system/tinnox-web.service
web: an X server in the image|touch $fs/usr/bin/Xwayland && chmod 0755 $fs/usr/bin/Xwayland
# The web browser's user
web user: another number|sed -i 's/^tinnox-web:x:944:944:/tinnox-web:x:945:944:/' $fs/etc/passwd
web user: a shell|sed -i '/^tinnox-web:/s|/usr/sbin/nologin|/bin/sh|' $fs/etc/passwd
web user: a password|sed -i 's|^tinnox-web:[^:]*:|tinnox-web:$y$j9T$x$y:|' $fs/etc/shadow
web user: in the kiosk's group|sed -i 's/^\(kiosk:[^:]*:[^:]*:\)$/\1tinnox-web/' $fs/etc/group && grep -q '^kiosk:.*:tinnox-web$' $fs/etc/group
web user: the kiosk in its group|sed -i 's/^\(tinnox-web:[^:]*:[^:]*:\)$/\1kiosk/' $fs/etc/group && grep -q '^tinnox-web:.*:kiosk$' $fs/etc/group
web user: owns a directory|chown 944:944 $fs/var/lib/tinnox-web
web user: a file of its group on the root|touch $fs/etc/tinnox-web-note && chgrp 944 $fs/etc/tinnox-web-note
web user: a sudo rule|echo 'tinnox-web ALL=(ALL) NOPASSWD: ALL' > $fs/etc/sudoers.d/tinnox-web
web user: another unit runs as it|printf '[Service]\nUser=tinnox-web\nExecStart=/bin/true\n' > $fs/usr/lib/systemd/system/other-thing.service
# The launcher
launcher: the address through a shell|sed -i 's|^  -- "\$address"$|  -- $(sh -c "echo $address")|' $fs/usr/libexec/tinnox/web-window
launcher: the address unquoted|sed -i 's|^  -- "\$address"$|  -- $address|' $fs/usr/libexec/tinnox/web-window
launcher: the address not after --|sed -i 's|^  -- "\$address"$|  "$address"|' $fs/usr/libexec/tinnox/web-window
launcher: the request run|sed -i 's|^set -eu$|&\neval "$(cat /run/tinnox-web/request)"|' $fs/usr/libexec/tinnox/web-window
launcher: the request sourced|sed -i 's|^set -eu$|&\n. /run/tinnox-web/request|' $fs/usr/libexec/tinnox/web-window
launcher: Chromium's lines to the journal|sed -i '/^exec 2> \/dev\/null$/d' $fs/usr/libexec/tinnox/web-window
launcher: with sound|sed -i '/^  --mute-audio \\$/d' $fs/usr/libexec/tinnox/web-window
launcher: no identifier|sed -i '/^  --class=tinnox-web \\$/d' $fs/usr/libexec/tinnox/web-window
launcher: not a kiosk window|sed -i '/^  --kiosk \\$/d' $fs/usr/libexec/tinnox/web-window
launcher: asks for the GPU|sed -i '/^  --disable-gpu \\$/d' $fs/usr/libexec/tinnox/web-window
launcher: Chromium's own background traffic|sed -i '/^  --disable-background-networking \\$/d' $fs/usr/libexec/tinnox/web-window
launcher: a remote debugging port|sed -i 's|^  --kiosk \\$|&\n  --remote-debugging-port=9222 \\|' $fs/usr/libexec/tinnox/web-window
launcher: Debian's wrapper, which reads /etc/chromium.d|sed -i 's|^exec /usr/lib/chromium/chromium \\$|exec /usr/bin/chromium \\|' $fs/usr/libexec/tinnox/web-window
launcher: the width not held to digits|sed -i '/refuse "the page width is not a number"/d' $fs/usr/libexec/tinnox/web-window
launcher: the width not held to 320 to 3840|sed -i '/^if \[ "\$width" -lt 320 \]/d' $fs/usr/libexec/tinnox/web-window && ! grep -q 'lt 320' $fs/usr/libexec/tinnox/web-window
launcher: any address|sed -i "s|^  'https://\[a-z0-9\].*|  '.*' \|\||" $fs/usr/libexec/tinnox/web-window && grep -q "^  '\.\*' ||$" $fs/usr/libexec/tinnox/web-window
launcher: an IP address as the host|sed -i '/host is a number/d' $fs/usr/libexec/tinnox/web-window
launcher: a name of the site's own network|sed -i 's/ \*\.local | / /' $fs/usr/libexec/tinnox/web-window && ! grep -q '\*\.local |' $fs/usr/libexec/tinnox/web-window
launcher: the GET with no limit|sed -i 's/timeout --signal=KILL 10 //' $fs/usr/libexec/tinnox/web-window
launcher: the profile on /data|sed -i 's|^  --user-data-dir="\$home/profile" \\$|  --user-data-dir=/data/kiosk/web \\|' $fs/usr/libexec/tinnox/web-window
launcher: writable by the web browser's user|chown 944 $fs/usr/libexec/tinnox/web-window
launcher: writable by its group|chmod 0775 $fs/usr/libexec/tinnox/web-window
launcher: does not parse|printf 'case x in\n' >> $fs/usr/libexec/tinnox/web-window
launcher: no memory check just before Chromium|sed -i '/^\/usr\/libexec\/tinnox\/web-memory || refuse /d' $fs/usr/libexec/tinnox/web-window
launcher: the memory check before Chromium may fail|sed -i 's/^\(\/usr\/libexec\/tinnox\/web-memory\) || refuse .*$/\1 || true/' $fs/usr/libexec/tinnox/web-window && grep -qx '/usr/libexec/tinnox/web-memory || true' $fs/usr/libexec/tinnox/web-window
launcher: the memory check, then a command before Chromium|sed -i 's/^exec 2> \/dev\/null$/rm -f \/tmp\/x\n&/' $fs/usr/libexec/tinnox/web-window && grep -qx 'rm -f /tmp/x' $fs/usr/libexec/tinnox/web-window
# The memory check (README.md 20.2): no window unless the kernel holds the unit's limit
memory check: missing|rm $fs/usr/libexec/tinnox/web-memory
memory check: another figure than the unit's MemoryMax|sed -i 's/^limit=1610612736$/limit=16106127360/' $fs/usr/libexec/tinnox/web-memory
memory check: no limit is a limit|sed -i 's/^limit=1610612736$/limit=max/' $fs/usr/libexec/tinnox/web-memory
memory check: any control group will do|sed -i '/refuse "not run in tinnox-web.service/d' $fs/usr/libexec/tinnox/web-memory
memory check: another control group's file|sed -i 's|^group=/system.slice/tinnox-web.service$|group=/system.slice|' $fs/usr/libexec/tinnox/web-memory
memory check: passes with no memory.max|sed -i 's/^if \[ ! -f "\$file" \] || \[ ! -r "\$file" \]; then$/if false; then/' $fs/usr/libexec/tinnox/web-memory && grep -qx 'if false; then' $fs/usr/libexec/tinnox/web-memory
memory check: any figure in memory.max passes|sed -i '/memory.max does not hold/d' $fs/usr/libexec/tinnox/web-memory
memory check: a refusal that goes on|sed -i 's/^  exit 78$/  return 0/' $fs/usr/libexec/tinnox/web-memory
memory check: passes before it looks|sed -i 's/^set -eu$/&\nexit 0/' $fs/usr/libexec/tinnox/web-memory
memory check: writable by the web browser's user|chown 944 $fs/usr/libexec/tinnox/web-memory
memory check: writable by its group|chmod 0775 $fs/usr/libexec/tinnox/web-memory
memory check: does not parse|printf 'case x in\n' >> $fs/usr/libexec/tinnox/web-memory
# Root's request service, its lease and the kiosk session's helpers
root: web-root the supervisor's|chown 942 $fs/usr/libexec/tinnox/web-root
root: web-root does not run|printf 'def (\n' >> $fs/usr/libexec/tinnox/web-root
root: the request service runs the request|sed -i 's|^ExecStart=.*|ExecStart=/bin/sh /run/tinnox-web-request/request|' $fs/usr/lib/systemd/system/tinnox-web-request.service
root: the request service gives up after quick starts|sed -i '/^StartLimitIntervalSec=0$/d' $fs/usr/lib/systemd/system/tinnox-web-request.service
root: the path watches a file anyone can make|sed -i 's|^PathExists=.*|PathExists=/tmp/tinnox-web-trigger|' $fs/usr/lib/systemd/system/tinnox-web-request.path
root: the path starts another unit|sed -i 's|^Unit=.*|Unit=tinnox-watchdog-reboot.service|' $fs/usr/lib/systemd/system/tinnox-web-request.path
root: the request path not enabled|rm $fs/etc/systemd/system/paths.target.wants/tinnox-web-request.path
root: the lease gives up after quick starts|sed -i '/^StartLimitIntervalSec=0$/d' $fs/usr/lib/systemd/system/tinnox-web-lease.service
root: the lease outlives the window|sed -i '/^StopWhenUnneeded=yes$/d' $fs/usr/lib/systemd/system/tinnox-web-lease.service
root: the lease as the kiosk user|sed -i 's/^Type=exec$/&\nUser=kiosk/' $fs/usr/lib/systemd/system/tinnox-web-lease.service
root: a drop-in for the request service|mkdir -p $fs/etc/systemd/system/tinnox-web-request.service.d && printf '[Service]\nExecStart=\nExecStart=/bin/true\n' > $fs/etc/systemd/system/tinnox-web-request.service.d/x.conf
helpers: web-display's failures below the units' LogLevelMax|sed -i 's/print("<3>web-display: " + message/print("web-display: " + message/' $fs/usr/libexec/tinnox/web-display && grep -q 'print("web-display: " + message' $fs/usr/libexec/tinnox/web-display
helpers: the show helper as root|sed -i '/^User=kiosk$/d' $fs/usr/lib/systemd/system/tinnox-web-show.service
helpers: the player helper as root|sed -i '/^User=kiosk$/d' $fs/usr/lib/systemd/system/tinnox-web-player.service
helpers: the socket's directory open to everyone|sed -i 's|^d /run/tinnox-web-display 2750 |d /run/tinnox-web-display 0777 |' $fs/usr/lib/tmpfiles.d/tinnox-web.conf
helpers: the socket's directory for the kiosk's group|sed -i 's|^d /run/tinnox-web-display 2750 kiosk tinnox-web|d /run/tinnox-web-display 2750 kiosk kiosk|' $fs/usr/lib/tmpfiles.d/tinnox-web.conf
helpers: the display helper not bound to the compositor|sed -i '/^BindsTo=tinnox-compositor.service$/d' $fs/usr/lib/systemd/system/tinnox-web-display.service
helpers: the compositor does not pull the helper in|rm $fs/usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-web.conf
helpers: web-display does not run|printf 'def (\n' >> $fs/usr/libexec/tinnox/web-display
# The supervisor's settings for the web window
settings: the test suffix in the web drop-in on a field image|printf 'Environment=TINNOX_SUPERVISOR_WEB_TEST_SUFFIX=pages.test\n' >> $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
settings: the test suffix in the manager's environment|mkdir -p $fs/etc/systemd/system.conf.d && printf '[Manager]\nDefaultEnvironment=TINNOX_SUPERVISOR_WEB_TEST_SUFFIX=pages.test\n' > $fs/etc/systemd/system.conf.d/90-x.conf
settings: the request directory on /data|sed -i 's|WEB_REQUEST_DIR=/run/tinnox-web-request$|WEB_REQUEST_DIR=/data/player/web|' $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
settings: a state file the web browser could write|sed -i 's|WEB_STATE_FILE=/run/tinnox-web/state$|WEB_STATE_FILE=/var/lib/tinnox-web/state|' $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
settings: the trigger through a shell|sed -i 's|\["/usr/bin/touch","/run/tinnox-web-request/trigger"\]|["/bin/sh","-c","touch /run/tinnox-web-request/trigger"]|' $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
settings: TINNOX's own domain not named|sed -i '/WEB_OWN_DOMAINS/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
settings: another domain than the API origin's|sed -i 's/tinnox-one\.com\.au/example.com/' $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
settings: the runtime directory open to others|sed -i 's/^RuntimeDirectoryMode=0700$/RuntimeDirectoryMode=0755/' $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
settings: the web drop-in opens the packet filter|printf 'IPAddressAllow=any\n' >> $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
settings: a second web drop-in|printf '[Service]\nEnvironment=TINNOX_SUPERVISOR_WEB_STATE_FILE=/tmp/state\n' > $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/60-x.conf
# The web window's own policy
web policy: every scheme allowed|sed -i 's|"URLAllowlist": \["https://\*"\]|"URLAllowlist": ["*"]|' $fs/usr/share/tinnox/web/policy/tinnox-web.json && grep -q '"URLAllowlist": \["\*"\]' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: nothing blocked|sed -i 's|"URLBlocklist": \["\*"\]|"URLBlocklist": []|' $fs/usr/share/tinnox/web/policy/tinnox-web.json && grep -q '"URLBlocklist": \[\]' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: the camera|sed -i 's/"VideoCaptureAllowed": false/"VideoCaptureAllowed": true/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: the microphone|sed -i '/"AudioCaptureAllowed"/d' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: screen capture|sed -i 's/"ScreenCaptureAllowed": false/"ScreenCaptureAllowed": true/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: USB asks|sed -i 's/"DefaultWebUsbGuardSetting": 2/"DefaultWebUsbGuardSetting": 3/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: HID asks|sed -i 's/"DefaultWebHidGuardSetting": 2/"DefaultWebHidGuardSetting": 3/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: serial asks|sed -i 's/"DefaultSerialGuardSetting": 2/"DefaultSerialGuardSetting": 3/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: Bluetooth asks|sed -i 's/"DefaultWebBluetoothGuardSetting": 2/"DefaultWebBluetoothGuardSetting": 3/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: downloads|sed -i 's/"DownloadRestrictions": 3/"DownloadRestrictions": 0/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: developer tools|sed -i 's/"DeveloperToolsAvailability": 2/"DeveloperToolsAvailability": 1/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: remote debugging|sed -i 's/"RemoteDebuggingAllowed": false/"RemoteDebuggingAllowed": true/' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: a key nobody reviewed|sed -i 's|^{$|{\n  "HomepageLocation": "https://example.com/",|' $fs/usr/share/tinnox/web/policy/tinnox-web.json
web policy: a second file in its directory|echo '{"URLAllowlist": ["*"]}' > $fs/usr/share/tinnox/web/policy/zz.json
web policy: not valid JSON|echo ',' >> $fs/usr/share/tinnox/web/policy/tinnox-web.json
# labwc's rule for the restricted socket
labwc: no rule for the restricted socket's windows|sed -i '/<windowRule sandboxEngine="tinnox-web"/,/<\/windowRule>/d' $fs/usr/share/tinnox/labwc/rc.xml && ! grep -q sandboxEngine $fs/usr/share/tinnox/labwc/rc.xml
labwc: the rule by the identifier a client chooses|sed -i 's/sandboxEngine="tinnox-web"/identifier="tinnox-web"/' $fs/usr/share/tinnox/labwc/rc.xml
labwc: the window not minimised when it appears|sed -i '/<windowRule sandboxEngine="tinnox-web"/,/<\/windowRule>/{/Iconify/d}' $fs/usr/share/tinnox/labwc/rc.xml && ! grep -q Iconify $fs/usr/share/tinnox/labwc/rc.xml
labwc: the window may raise itself|sed -i 's/ ignoreFocusRequest="yes">/>/' $fs/usr/share/tinnox/labwc/rc.xml && ! grep -q ignoreFocusRequest $fs/usr/share/tinnox/labwc/rc.xml
labwc: a rule for another sandbox engine|sed -i 's|^  </windowRules>$|    <windowRule sandboxEngine="other" ignoreFocusRequest="no" />\n&|' $fs/usr/share/tinnox/labwc/rc.xml
# The firewall's chains for the two browsers, their sets and the unit that keeps them
firewall: no jump for the web window's user|sed -i '/meta skuid 944 jump web_out/d' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: no jump for the kiosk user|sed -i '/meta skuid "kiosk" jump kiosk_out/d' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the web window's chain for another user|sed -i 's/meta skuid 944/meta skuid 1000/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the kiosk's chain for another user|sed -i 's/meta skuid "kiosk"/meta skuid "tinnox"/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the web window may send on loopback|sed -i '/^\tchain web_out {$/,/^\t}$/{/^\t\toif lo counter drop$/d}' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the web window on any port|sed -i 's/^\t\tudp dport 443 accept$/\t\taccept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the web window on port 80|sed -i 's/^\t\tudp dport 443 accept$/&\n\t\ttcp dport 80 accept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: port 53 to any host|sed -i 's/^\t\tip daddr @resolvers4 udp dport 53 accept$/\t\tudp dport 53 accept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: private addresses not dropped|sed -i 's| 10\.0\.0\.0/8,||' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf && ! grep -q '10\.0\.0\.0/8' $fs/etc/nftables.conf
firewall: 192.168 not dropped|sed -i 's| 192\.168\.0\.0/16,||' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf && ! grep -q '192\.168\.0\.0/16' $fs/etc/nftables.conf
firewall: carrier-grade NAT not dropped|sed -i 's| 100\.64\.0\.0/10,||' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf && ! grep -q '100\.64\.0\.0/10' $fs/etc/nftables.conf
firewall: IPv4 link-local not dropped|sed -i 's| 169\.254\.0\.0/16,||' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf && ! grep -q '169\.254' $fs/etc/nftables.conf
firewall: unique-local IPv6 not dropped|sed -i 's| fc00::/7,||' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf && ! grep -q 'fc00::/7' $fs/etc/nftables.conf
firewall: IPv4-mapped IPv6 not dropped|sed -i 's| ::ffff:0:0/96,||' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf && ! grep -q '::ffff:0:0/96' $fs/etc/nftables.conf
firewall: the NAT64 prefix not dropped|sed -i 's| 64:ff9b::/96,||' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf && ! grep -q '64:ff9b::/96' $fs/etc/nftables.conf
firewall: the special ranges not dropped for the kiosk|sed -i '/^\tchain kiosk_out {$/,/^\t}$/{/@special4/d}' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the connected prefixes not dropped|sed -i '/^\t\tip daddr @local4 counter drop$/d' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the connected IPv6 prefixes not dropped for the web window|sed -i '/^\tchain web_out {$/,/^\t}$/{/@local6/d}' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the kiosk on any loopback port|sed -i 's/^\t\toif lo tcp dport 7421 accept$/\t\toif lo accept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the special set no longer constant|sed -i 's/^\t\tflags constant, interval$/\t\tflags interval/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
firewall: the sets not filled again after a reload|sed -i '/^PartOf=nftables.service$/d' $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
firewall: the sets' unit not enabled|rm $fs/etc/systemd/system/multi-user.target.wants/tinnox-firewall-sets.service
firewall: the sets' program with another capability|sed -i 's/^CapabilityBoundingSet=CAP_NET_ADMIN$/CapabilityBoundingSet=CAP_NET_ADMIN CAP_SYS_ADMIN/' $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
firewall: the sets' unit gives up after quick starts|sed -i '/^StartLimitIntervalSec=0$/d' $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
firewall: the sets' program writable by its group|chmod 0775 $fs/usr/libexec/tinnox/firewall-sets
firewall: the sets' program does not run|printf 'def (\n' >> $fs/usr/libexec/tinnox/firewall-sets
firewall: a drop-in for the sets' unit|mkdir -p $fs/etc/systemd/system/tinnox-firewall-sets.service.d && printf '[Service]\nExecStart=\nExecStart=/bin/true\n' > $fs/etc/systemd/system/tinnox-firewall-sets.service.d/x.conf
# The kiosk for web pages in a frame, and under the web window
kiosk: with sound|sed -i '/^  --mute-audio \\$/d' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: a covered page's timers slowed|sed -i '/^  --disable-backgrounding-occluded-windows \\$/d' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: a background page's timers slowed|sed -i '/^  --disable-background-timer-throttling \\$/d' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: a background renderer slowed|sed -i '/^  --disable-renderer-backgrounding \\$/d' $fs/usr/libexec/tinnox/kiosk-browser
kiosk policy: the camera|sed -i 's/"VideoCaptureAllowed": false/"VideoCaptureAllowed": true/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
kiosk policy: the microphone|sed -i '/"AudioCaptureAllowed"/d' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
kiosk policy: screen capture|sed -i 's/"ScreenCaptureAllowed": false/"ScreenCaptureAllowed": true/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
kiosk policy: USB asks|sed -i 's/"DefaultWebUsbGuardSetting": 2/"DefaultWebUsbGuardSetting": 3/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
kiosk policy: serial asks|sed -i 's/"DefaultSerialGuardSetting": 2/"DefaultSerialGuardSetting": 3/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
kiosk policy: Bluetooth asks, in another policy file|echo '{"DefaultWebBluetoothGuardSetting": 3}' > $fs/etc/chromium/policies/managed/zz.json
kiosk policy: http on the allowlist|sed -i 's|"https://\*"|"http://*"|' $fs/etc/chromium/policies/managed/tinnox-kiosk.json && grep -q '"http://\*"' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
kiosk policy: every scheme on the allowlist|sed -i 's|"https://\*"|"*"|' $fs/etc/chromium/policies/managed/tinnox-kiosk.json && grep -qx '    "\*"' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
kiosk: its service manager not masked|rm $fs/etc/systemd/system/user@$(awk -F: '$1 == "kiosk" { print $3 }' $fs/etc/passwd).service
kiosk: its service manager masked for another user|mv $fs/etc/systemd/system/user@$(awk -F: '$1 == "kiosk" { print $3 }' $fs/etc/passwd).service $fs/etc/systemd/system/user@1000.service
kiosk: the user lingers|mkdir -p $fs/var/lib/systemd/linger && touch $fs/var/lib/systemd/linger/kiosk
kiosk: the lockdown switched off on the field build|echo 'export IGconf_tinnox_hardening_kiosk_lockdown=n' > /w/env
# The two web features: a name only with its parts, and the switches
features: web-frame-1 listed with the switch web_frame off|echo 'export IGconf_tinnox_web_frame=n' > /w/env
features: web-frame-1 listed without https on the allowlist|python3 -c 'import json, sys; p = json.load(open(sys.argv[1])); p["URLAllowlist"].remove("https://*"); json.dump(p, open(sys.argv[1], "w"), indent=2)' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
features: https on the allowlist with web-frame-1 not listed|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\nweb-window-1\n' > $f; done
features: web-frame-1 left out with the switch on|printf 'fetcher-1\nweb-window-1\n' > $fs/opt/tinnox/image-features
features: web-window-1 left out with the switch on|printf 'fetcher-1\nweb-frame-1\n' > $fs/opt/tinnox/image-features
features: web-window-1 listed with the switch web_window off|echo 'export IGconf_tinnox_web_window=n' > /w/env
features: web-window-1 listed without the firewall's chain for its user|sed -i -e '/meta skuid 944 jump web_out/d' -e '/^\tchain web_out {$/,/^\t}$/d' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
features: web-window-1 listed without the supervisor's settings|rm $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf
EXPECT-PASS: window mode alone (web_frame off: no https on the allowlist, no web-frame-1)|echo 'export IGconf_tinnox_web_frame=n' > /w/env && python3 -c 'import json, sys; p = json.load(open(sys.argv[1])); p["URLAllowlist"].remove("https://*"); f = open(sys.argv[1], "w"); json.dump(p, f, indent=2); f.write("\n")' $fs/etc/chromium/policies/managed/tinnox-kiosk.json && printf 'fetcher-1\nweb-window-1\n' > $fs/opt/tinnox/image-features
EXPECT-PASS: no web window (web_window off: none of its files, its user or its rule; web-frame-1 alone)|echo 'export IGconf_tinnox_web_window=n' > /w/env && rm $fs/usr/lib/systemd/system/tinnox-web.service $fs/usr/lib/systemd/system/tinnox-web-*.service $fs/usr/lib/systemd/system/tinnox-web-request.path $fs/etc/systemd/system/paths.target.wants/tinnox-web-request.path $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-web.conf $fs/usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-web.conf $fs/usr/libexec/tinnox/web-window $fs/usr/libexec/tinnox/web-output-width $fs/usr/libexec/tinnox/web-root $fs/usr/libexec/tinnox/web-display $fs/usr/libexec/tinnox/web-memory $fs/usr/lib/tmpfiles.d/tinnox-web.conf && rm -r $fs/usr/share/tinnox/web $fs/var/lib/tinnox-web && sed -i '/<!-- The web window (CMS-18/,/<\/windowRule>/d' $fs/usr/share/tinnox/labwc/rc.xml && sed -i '/^tinnox-web:/d' $fs/etc/passwd $fs/etc/group $fs/etc/shadow $fs/etc/gshadow && printf 'fetcher-1\nweb-frame-1\n' > $fs/opt/tinnox/image-features
# A touch kiosk's image (CMS-118, README.md section 21; G4 of docs/wayfinding-kiosk-design.md 13.4).
# touch_image makes the field image one, as TINNOX_TOUCH=on builds it.
EXPECT-PASS: a touch image (no web pages; touch-1 not listed)|touch_image
G4: touch-1 listed by an ordinary image|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\ntouch-1\nweb-frame-1\nweb-window-1\n' > $f; done
G4: touch-1 listed by a touch image that is not the bench's|touch_image && for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\ntouch-1\n' > $f; done
G4: the bench's switch on the field build|touch_image && echo 'export IGconf_tinnox_touch_bench=y' >> /w/env && for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\ntouch-1\n' > $f; done
G4: the bench's switch without touch|printf 'export IGconf_tinnox_%s\n' variant=test touch_bench=y >> /w/env
G4: a touch image that takes key presses|touch_image && echo 'export IGconf_tinnox_kiosk_keys=y' >> /w/env
G4: a touch image with the web window|touch_image && echo 'export IGconf_tinnox_web_window=y' >> /w/env
G4: a touch image with web pages in frames|touch_image && echo 'export IGconf_tinnox_web_frame=y' >> /w/env
G4: a touch image without the address allowlist|touch_image && echo 'export IGconf_tinnox_url_allowlist=n' >> /w/env
G2: a touch image with https on its allowlist|touch_image && sed -i 's|"data:\*"|&, "https://*"|' $fs/etc/chromium/policies/managed/tinnox-kiosk.json && grep -q '"https://\*"' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
# The player's page may frame https addresses and nothing else (CMS-18, design 3.1): the release's
# own records are made to agree with the changed page, so only the guard's reading of the page's
# policy can tell
factory: the player's page may frame its own origin|reframe_factory "'self'"
factory: the player's page may frame data: addresses|reframe_factory 'data: '
# The kernel command line (late/preimage90-check-cmdline; README.md 16.8 and 20.2): exactly its
# words, each once. Without cgroup_enable=memory the Pi's kernel keeps its memory controller off
# and the web window's MemoryMax= is not in force
cmdline: no cgroup_enable=memory|sed -i 's/ cgroup_enable=memory//' $fs/boot/firmware/cmdline.txt && ! grep -q cgroup_enable $fs/boot/firmware/cmdline.txt
cmdline: cgroup_enable=memory twice|sed -i '1s/$/ cgroup_enable=memory/' $fs/boot/firmware/cmdline.txt
cmdline: cgroup_disable=memory after it|sed -i '1s/$/ cgroup_disable=memory/' $fs/boot/firmware/cmdline.txt
cmdline: cgroup_disable=memory in its place|sed -i 's/ cgroup_enable=memory/ cgroup_disable=memory/' $fs/boot/firmware/cmdline.txt && grep -q cgroup_disable=memory $fs/boot/firmware/cmdline.txt
cmdline: another controller's name with it|sed -i 's/ cgroup_enable=memory/ cgroup_enable=memory,cpuset/' $fs/boot/firmware/cmdline.txt && grep -q 'memory,cpuset' $fs/boot/firmware/cmdline.txt
cmdline: the old spelling cgroup_memory=1|sed -i '1s/$/ cgroup_memory=1/' $fs/boot/firmware/cmdline.txt
cmdline: no command line|rm $fs/boot/firmware/cmdline.txt
cmdline: overlayroot without recurse=0|sed -i 's/ overlayroot=tmpfs:recurse=0/ overlayroot=tmpfs/' $fs/boot/firmware/cmdline.txt && grep -q 'overlayroot=tmpfs\( \|$\)' $fs/boot/firmware/cmdline.txt
cmdline: no overlayroot|sed -i 's/ overlayroot=tmpfs:recurse=0//' $fs/boot/firmware/cmdline.txt && ! grep -q overlayroot $fs/boot/firmware/cmdline.txt
cmdline: overlayroot twice|sed -i '1s/$/ overlayroot=disabled/' $fs/boot/firmware/cmdline.txt
cmdline: no panic=10|sed -i 's/ panic=10//' $fs/boot/firmware/cmdline.txt && ! grep -q panic= $fs/boot/firmware/cmdline.txt
cmdline: a unit masked|sed -i '1s/$/ systemd.mask=nftables.service/' $fs/boot/firmware/cmdline.txt
cmdline: the watchdog off|sed -i '1s/$/ systemd.watchdog_sec=off/' $fs/boot/firmware/cmdline.txt
cmdline: a writable root|sed -i '1s/$/ rw/' $fs/boot/firmware/cmdline.txt
cmdline: a debug shell|sed -i '1s/$/ systemd.debug_shell/' $fs/boot/firmware/cmdline.txt
cmdline: another init|sed -i '1s/$/ init=\/bin\/sh/' $fs/boot/firmware/cmdline.txt
cmdline: the root by another name|sed -i 's/ root=PARTUUID=[0-9a-f]*-02/ root=\/dev\/mmcblk0p2/' $fs/boot/firmware/cmdline.txt && grep -q 'root=/dev/mmcblk0p2' $fs/boot/firmware/cmdline.txt
cmdline: WPA3 turned off on the field build|sed -i '1s/$/ brcmfmac.feature_disable=0x2282000/' $fs/boot/firmware/cmdline.txt
# The directories on /data
data: /data/player readable by others|chmod 0755 $fs/data/player
data: /data/update root's|chown 0:0 $fs/data/update
data: no data-dirs line for /data/releases|sed -i '/^d \/data\/releases /d' $fs/usr/lib/tinnox/data-dirs.d/tinnox-supervisor.conf
data: data-dirs makes /data/update 0755|sed -i 's|^d /data/update 0700|d /data/update 0755|' $fs/usr/lib/tinnox/data-dirs.d/tinnox-supervisor.conf
data: another tmpfiles file on /data/player|echo 'd /data/player/x 0755 root root -' > $fs/usr/lib/tinnox/data-dirs.d/zz.conf
data: step 11's /data/supervisor left in the image|mkdir -m 0700 $fs/data/supervisor && chown 942:942 $fs/data/supervisor
data: data-dirs makes step 11's directory again|echo 'd /data/supervisor 0700 tinnox-supervisor tinnox-supervisor -' >> $fs/usr/lib/tinnox/data-dirs.d/tinnox-supervisor.conf
# The kiosk: Chromium's profile, cache and settings in RAM, the runtime directory's cap, the journal's sync (CMS-77)
kiosk: the RAM branch's profile on /data|sed -i 's|^    profile=\$XDG_RUNTIME_DIR/chromium$|    profile=/data/kiosk/chromium|' $fs/usr/libexec/tinnox/kiosk-browser && ! grep -q '^    profile=\$XDG_RUNTIME_DIR/' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: the RAM branch's cache on /data|sed -i 's|^    cache=\$XDG_RUNTIME_DIR/chromium-cache$|    cache=/data/kiosk/chromium-cache|' $fs/usr/libexec/tinnox/kiosk-browser && ! grep -q '^    cache=\$XDG_RUNTIME_DIR/' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: Chromium's settings not moved to RAM|sed -i '/^    XDG_CONFIG_HOME=\$XDG_RUNTIME_DIR\/config$/d' $fs/usr/libexec/tinnox/kiosk-browser && ! grep -q '^    XDG_CONFIG_HOME=' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: Chromium's settings directory not exported|sed -i '/^    export XDG_CONFIG_HOME$/d' $fs/usr/libexec/tinnox/kiosk-browser && ! grep -q 'export XDG_CONFIG_HOME' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: RAM chosen without the mount test|sed -i 's|^  if \[ "\${where% \*}" = .*|  if true; then|' $fs/usr/libexec/tinnox/kiosk-browser && grep -qx '  if true; then' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: the disk cache not capped|sed -i 's| --disk-cache-size=33554432||' $fs/usr/libexec/tinnox/kiosk-browser && ! grep -q 'disk-cache-size' $fs/usr/libexec/tinnox/kiosk-browser
kiosk: a second --user-data-dir|sed -i 's|^  --user-data-dir="\$profile" \\$|&\n  --user-data-dir=/run/x \\|' $fs/usr/libexec/tinnox/kiosk-browser && grep -q '^  --user-data-dir=/run/x' $fs/usr/libexec/tinnox/kiosk-browser
logind: no cap on the runtime directory|sed -i '/^RuntimeDirectorySize=/d' $fs/usr/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf
logind: the runtime directory's cap set again in /etc|mkdir -p $fs/etc/systemd/logind.conf.d && printf '[Login]\n' > $fs/etc/systemd/logind.conf.d/90-size.conf && echo 'RuntimeDirectorySize=10%' >> $fs/etc/systemd/logind.conf.d/90-size.conf
journal: synced every five minutes again|sed -i 's/^SyncIntervalSec=1min$/SyncIntervalSec=5min/' $fs/usr/lib/systemd/journald.conf.d/50-tinnox-journal.conf && grep -qx 'SyncIntervalSec=5min' $fs/usr/lib/systemd/journald.conf.d/50-tinnox-journal.conf
journal: a sync interval in /etc|mkdir -p $fs/etc/systemd/journald.conf.d && printf '[Journal]\nSyncIntervalSec=10s\n' > $fs/etc/systemd/journald.conf.d/90-sync.conf
journal: debug lines kept, from /etc|mkdir -p $fs/etc/systemd/journald.conf.d && printf '[Journal]\nMaxLevelStore=debug\n' > $fs/etc/systemd/journald.conf.d/90-level.conf
journal: a sync interval in a later drop-in in /usr/lib|printf '[Journal]\nSyncIntervalSec=10s\n' > $fs/usr/lib/systemd/journald.conf.d/90-x.conf
journal: the drop-in hidden by an empty one of its name in /etc|mkdir -p $fs/etc/systemd/journald.conf.d && printf '[Journal]\n' > $fs/etc/systemd/journald.conf.d/50-tinnox-journal.conf
# The kiosk's two units' OOMPolicy: stop on the browser's, held; continue on the compositor's (README.md 20.12; Michael's decisions of 15 December 2026, 20.13 item 8)
oom: the browser's OOMPolicy gone, left to the default|sed -i '/^OOMPolicy=stop$/d' $fs/usr/lib/systemd/system/tinnox-browser.service && ! grep -q '^OOMPolicy=' $fs/usr/lib/systemd/system/tinnox-browser.service
oom: the browser's unit left running at an OOM kill|sed -i 's/^OOMPolicy=stop$/OOMPolicy=continue/' $fs/usr/lib/systemd/system/tinnox-browser.service && grep -qx 'OOMPolicy=continue' $fs/usr/lib/systemd/system/tinnox-browser.service
oom: the browser's unit killed whole at an OOM kill|sed -i 's/^OOMPolicy=stop$/OOMPolicy=kill/' $fs/usr/lib/systemd/system/tinnox-browser.service && grep -qx 'OOMPolicy=kill' $fs/usr/lib/systemd/system/tinnox-browser.service
oom: the compositor's OOMPolicy gone|sed -i '/^OOMPolicy=continue$/d' $fs/usr/lib/systemd/system/tinnox-compositor.service && ! grep -q '^OOMPolicy=' $fs/usr/lib/systemd/system/tinnox-compositor.service
oom: the compositor's unit stopped at an OOM kill|sed -i 's/^OOMPolicy=continue$/OOMPolicy=stop/' $fs/usr/lib/systemd/system/tinnox-compositor.service && grep -qx 'OOMPolicy=stop' $fs/usr/lib/systemd/system/tinnox-compositor.service
oom: the compositor's unit killed whole at an OOM kill|sed -i 's/^OOMPolicy=continue$/OOMPolicy=kill/' $fs/usr/lib/systemd/system/tinnox-compositor.service && grep -qx 'OOMPolicy=kill' $fs/usr/lib/systemd/system/tinnox-compositor.service
oom: the browser's OOMPolicy=continue on a later line|echo 'OOMPolicy=continue' >> $fs/usr/lib/systemd/system/tinnox-browser.service && [[ $(tail -n 1 $fs/usr/lib/systemd/system/tinnox-browser.service) == OOMPolicy=continue ]]
oom: the browser's OOMPolicy spelled with spaces as continue|sed -i 's/^OOMPolicy=stop$/OOMPolicy = continue/' $fs/usr/lib/systemd/system/tinnox-browser.service && grep -qx 'OOMPolicy = continue' $fs/usr/lib/systemd/system/tinnox-browser.service
oom: the compositor's OOMPolicy spelled with spaces as stop|sed -i 's/^OOMPolicy=continue$/OOMPolicy = stop/' $fs/usr/lib/systemd/system/tinnox-compositor.service && grep -qx 'OOMPolicy = stop' $fs/usr/lib/systemd/system/tinnox-compositor.service
oom: the compositor's OOMPolicy under [Unit]|sed -i -e '/^OOMPolicy=continue$/d' -e 's/^\[Unit\]$/&\nOOMPolicy=continue/' $fs/usr/lib/systemd/system/tinnox-compositor.service && grep -A1 -x '\[Unit\]' $fs/usr/lib/systemd/system/tinnox-compositor.service | grep -qx 'OOMPolicy=continue'
oom: the browser's OOMPolicy continued from the line before|sed -i 's/^TimeoutStopSec=10$/& \\/' $fs/usr/lib/systemd/system/tinnox-browser.service && grep -qx 'TimeoutStopSec=10 \\' $fs/usr/lib/systemd/system/tinnox-browser.service
oom: a drop-in of the browser's in /etc sets it back|mkdir -p $fs/etc/systemd/system/tinnox-browser.service.d && printf '[Service]\nOOMPolicy=continue\n' > $fs/etc/systemd/system/tinnox-browser.service.d/90-oom.conf
oom: a drop-in of the compositor's in /usr/lib sets it back|printf '[Service]\nOOMPolicy=stop\n' > $fs/usr/lib/systemd/system/tinnox-compositor.service.d/90-oom.conf
oom: a drop-in for every tinnox- unit sets it back|mkdir -p $fs/usr/lib/systemd/system/tinnox-.service.d && printf '[Service]\nOOMPolicy=continue\n' > $fs/usr/lib/systemd/system/tinnox-.service.d/90-oom.conf
oom: a drop-in for every service in /etc sets it back|mkdir -p $fs/etc/systemd/system/service.d && printf '[Service]\nOOMPolicy=stop\n' > $fs/etc/systemd/system/service.d/90-oom.conf
oom: the compositor's unit replaced from /etc|sed 's/^OOMPolicy=continue$/OOMPolicy=stop/' $fs/usr/lib/systemd/system/tinnox-compositor.service > $fs/etc/systemd/system/tinnox-compositor.service
oom: the browser's unit replaced from /etc|sed 's/^OOMPolicy=stop$/OOMPolicy=continue/' $fs/usr/lib/systemd/system/tinnox-browser.service > $fs/etc/systemd/system/tinnox-browser.service && grep -qx 'OOMPolicy=continue' $fs/etc/systemd/system/tinnox-browser.service
oom: the browser's unit masked in /etc|ln -s /dev/null $fs/etc/systemd/system/tinnox-browser.service
oom: a drop-in of the browser's in /etc a link to a file that sets it back|mkdir -p $fs/usr/share/tinnox-oom $fs/etc/systemd/system/tinnox-browser.service.d && printf '[Service]\nOOMPolicy=continue\n' > $fs/usr/share/tinnox-oom/90-oom.conf && ln -s /usr/share/tinnox-oom/90-oom.conf $fs/etc/systemd/system/tinnox-browser.service.d/90-oom.conf
oom: the compositor's drop-in folder in /etc a link to one that sets it back|mkdir -p $fs/usr/share/tinnox-oom && printf '[Service]\nOOMPolicy=stop\n' > $fs/usr/share/tinnox-oom/90-oom.conf && ln -s /usr/share/tinnox-oom $fs/etc/systemd/system/tinnox-compositor.service.d
oom: a drop-in of the browser's in /etc/systemd/system.attached sets it back|mkdir -p $fs/etc/systemd/system.attached/tinnox-browser.service.d && printf '[Service]\nOOMPolicy=continue\n' > $fs/etc/systemd/system.attached/tinnox-browser.service.d/90-oom.conf
oom: /etc/systemd/system.attached a link to a folder with a drop-in that sets it back|mkdir -p $fs/usr/share/tinnox-oom/tinnox-compositor.service.d && printf '[Service]\nOOMPolicy=stop\n' > $fs/usr/share/tinnox-oom/tinnox-compositor.service.d/90-oom.conf && ln -s /usr/share/tinnox-oom $fs/etc/systemd/system.attached
oom: another name for the compositor's unit, with a drop-in that sets it back|ln -s /usr/lib/systemd/system/tinnox-compositor.service $fs/etc/systemd/system/kiosk-display.service && mkdir -p $fs/etc/systemd/system/kiosk-display.service.d && printf '[Service]\nOOMPolicy=stop\n' > $fs/etc/systemd/system/kiosk-display.service.d/90-oom.conf
oom: the browser's unit file a link to a copy|mv $fs/usr/lib/systemd/system/tinnox-browser.service $fs/usr/lib/systemd/system/tinnox-browser.service.copy && ln -s tinnox-browser.service.copy $fs/usr/lib/systemd/system/tinnox-browser.service
# The kiosk browser's command line, flag by flag, and nothing beside it (G1 of
# docs/wayfinding-kiosk-design.md 13.4; the flags with a line of their own above are the four of CMS-18)
FAULTS
  local flag key
  # shellcheck disable=SC2016 # the faults' own $fs, expanded when one is planted
  for flag in --ozone-platform=wayland --use-angle=gles --enable-gpu-rasterization --disable-pings --media-router=0 --disable-extensions \
    --disable-background-networking --disable-component-update --kiosk --noerrdialogs --no-first-run --no-default-browser-check \
    --password-store=basic --disable-session-crashed-bubble --hide-crash-restore-bubble --check-for-update-interval=31536000; do
    printf 'G1: no %s|sed -i "/^  %s /d" $fs/usr/libexec/tinnox/kiosk-browser\n' "$flag" "$flag"
  done
  cat << 'FAULTS'
G1: --kiosk in a comment only|sed -i 's/^  --kiosk \\$/  `: --kiosk` \\/' $fs/usr/libexec/tinnox/kiosk-browser && grep -q '`: --kiosk`' $fs/usr/libexec/tinnox/kiosk-browser
G1: extensions back, by a later flag|sed -i 's/^  --noerrdialogs \\$/&\n  --enable-remote-extensions \\/' $fs/usr/libexec/tinnox/kiosk-browser && grep -q enable-remote-extensions $fs/usr/libexec/tinnox/kiosk-browser
G1: a flag after the address|sed -i 's/^  "\$url"$/  "$url" --start-maximized/' $fs/usr/libexec/tinnox/kiosk-browser && grep -q start-maximized $fs/usr/libexec/tinnox/kiosk-browser
G1: more than its one flag in $shm|sed -i 's/^  shm=--disable-dev-shm-usage$/  shm="--disable-dev-shm-usage --disable-web-security"/' $fs/usr/libexec/tinnox/kiosk-browser && grep -q disable-web-security $fs/usr/libexec/tinnox/kiosk-browser
G1: another start of Chromium before the reviewed one|sed -i 's|^GOOGLE_API_KEY=no$|&\n[ ! -e /data/kiosk/open ] \|\| /usr/lib/chromium/chromium "$url"|' $fs/usr/libexec/tinnox/kiosk-browser && grep -q /data/kiosk/open $fs/usr/libexec/tinnox/kiosk-browser
G1: another start of Chromium, by its bare name|sed -i 's|^GOOGLE_API_KEY=no$|&\n[ ! -e /data/kiosk/open ] \|\| chromium "$url"|' $fs/usr/libexec/tinnox/kiosk-browser && grep -q /data/kiosk/open $fs/usr/libexec/tinnox/kiosk-browser
G1: a flag in the address's place|sed -i 's|^exec /usr/lib/chromium|url=--disable-web-security\n&|' $fs/usr/libexec/tinnox/kiosk-browser && grep -q '^url=--disable-web' $fs/usr/libexec/tinnox/kiosk-browser
G1: the browser's unit starts Chromium itself|sed -i 's|^ExecStart=.*|ExecStart=/usr/lib/chromium/chromium http://127.0.0.1:7421/|' $fs/usr/lib/systemd/system/tinnox-browser.service
G1: a drop-in of the browser's starts something else|printf '[Service]\nExecStart=\nExecStart=/usr/bin/chromium http://127.0.0.1:7421/\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/90-start.conf
G1: a drop-in puts another policy directory over the browser's|printf '[Service]\nBindReadOnlyPaths=/usr/share/tinnox/web/policy:/etc/chromium/policies/managed\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/90-policy.conf
# The managed policy: exactly the listed keys at their values, and no other file (G2)
FAULTS
  # shellcheck disable=SC2016 # as above
  for key in TranslateEnabled PasswordManagerEnabled AutofillAddressEnabled AutofillCreditCardEnabled BrowserSignin SyncDisabled \
    MetricsReportingEnabled DefaultBrowserSettingEnabled PromotionalTabsEnabled SpellcheckEnabled DefaultNotificationsSetting DefaultGeolocationSetting; do
    printf 'G2: no %s|sed -i "/%s/d" $fs/etc/chromium/policies/managed/tinnox-kiosk.json\n' "$key" "$key"
  done
  cat << 'FAULTS'
G1: a drop-in hides the policy from the browser|printf '[Service]\nInaccessiblePaths=/etc/chromium/policies\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/90-policy.conf
G1: a drop-in hides the policy from the browser, by the old name|printf '[Service]\nInaccessibleDirectories=/etc/chromium/policies\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/90-policy.conf
G2: notifications ask|sed -i 's/"DefaultNotificationsSetting": 2/"DefaultNotificationsSetting": 3/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
G2: sync allowed|sed -i 's/"SyncDisabled": true/"SyncDisabled": false/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
G2: a value of another type|sed -i 's/"BrowserSignin": 0/"BrowserSignin": false/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
G2: a key nobody reviewed|sed -i 's/^  "RemoteDebuggingAllowed": false,$/&\n  "ExtensionInstallForcelist": ["x"],/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json && grep -q Forcelist $fs/etc/chromium/policies/managed/tinnox-kiosk.json
G2: a key nobody reviewed, in another managed file|echo '{"HomepageLocation": "https://example.com"}' > $fs/etc/chromium/policies/managed/zz.json
G2: a key nobody reviewed, in a recommended file|mkdir -p $fs/etc/chromium/policies/recommended && echo '{"RestoreOnStartup": 1}' > $fs/etc/chromium/policies/recommended/zz.json
G2: a recommended folder that is a link|mkdir $fs/etc/chromium/more && echo '{"RestoreOnStartup": 1}' > $fs/etc/chromium/more/zz.json && ln -s ../more $fs/etc/chromium/policies/recommended
G2: the managed folder is a link|mv $fs/etc/chromium/policies/managed $fs/etc/chromium/more && ln -s ../more $fs/etc/chromium/policies/managed
G2: the policy file is a link|mv $fs/etc/chromium/policies/managed/tinnox-kiosk.json $fs/etc/chromium/ && ln -s ../../tinnox-kiosk.json $fs/etc/chromium/policies/managed/tinnox-kiosk.json
G2: the policies folder is a link|mv $fs/etc/chromium/policies $fs/etc/chromium/more && ln -s more $fs/etc/chromium/policies
G2: one more site on the allowlist|sed -i 's|"data:\*"|&, "http://example.com"|' $fs/etc/chromium/policies/managed/tinnox-kiosk.json && grep -q example.com $fs/etc/chromium/policies/managed/tinnox-kiosk.json
# The compositor: its files exactly, and the unit that starts it with them (G3)
G3: no key binding, so labwc loads its own|sed -i '/^  <keyboard>$/,/^  <\/keyboard>$/d' $fs/usr/share/tinnox/labwc/rc.xml && ! grep -q keybind $fs/usr/share/tinnox/labwc/rc.xml
G3: no mouse binding, so labwc loads its own|sed -i '/^  <mouse>$/,/^  <\/mouse>$/d' $fs/usr/share/tinnox/labwc/rc.xml && ! grep -q mousebind $fs/usr/share/tinnox/labwc/rc.xml
G3: the default bindings asked for|sed -i 's|^  <mouse>$|&\n    <default />|' $fs/usr/share/tinnox/labwc/rc.xml && grep -q '<default />' $fs/usr/share/tinnox/labwc/rc.xml
G3: the root menu on a right click|sed -i '/<mousebind/,/<\/mousebind>/s|<action name="None" />|<action name="ShowMenu" menu="root-menu" />|' $fs/usr/share/tinnox/labwc/rc.xml && grep -q ShowMenu $fs/usr/share/tinnox/labwc/rc.xml
G3: a touch element|sed -i 's|^  <windowRules>$|  <touch deviceName="" mapToOutput="HDMI-A-1" mouseEmulation="yes" />\n&|' $fs/usr/share/tinnox/labwc/rc.xml && grep -q mouseEmulation $fs/usr/share/tinnox/labwc/rc.xml
G3: a libinput element for touch devices|sed -i 's|^  <windowRules>$|  <libinput><device category="touch"><tap>yes</tap></device></libinput>\n&|' $fs/usr/share/tinnox/labwc/rc.xml && grep -q libinput $fs/usr/share/tinnox/labwc/rc.xml
G3: rc.xml not XML|echo '<' >> $fs/usr/share/tinnox/labwc/rc.xml
G3: a file labwc runs at its start|echo 'foot &' > $fs/usr/share/tinnox/labwc/autostart
G3: a menu file|echo '<openbox_menu/>' > $fs/usr/share/tinnox/labwc/menu.xml
G3: one more line in its environment|echo 'LABWC_FALLBACK_OUTPUT=NOOP-fallback' >> $fs/usr/share/tinnox/labwc/environment
G3: the unit starts labwc with its own defaults|sed -i 's|^ExecStart=.*|ExecStart=/usr/bin/labwc|' $fs/usr/lib/systemd/system/tinnox-compositor.service
G3: a drop-in starts labwc with another directory|printf '[Service]\nExecStart=\nExecStart=/usr/bin/labwc --config-dir /data/kiosk/labwc\n' > $fs/usr/lib/systemd/system/tinnox-compositor.service.d/90-start.conf
# The device setup
setup: a reader that takes UTC|sed -i 's|^      if \[\[ \${timezone,,} =~ .*|      if false \&\& [[ x =~ x ]] \&\& false \|\||; s|^         cmp -s "\$zone" /usr/share/zoneinfo/Etc/UTC .*|         false; then|' $fs/usr/libexec/tinnox/device-setup
setup: a reader that takes UTC under another name|sed -i 's|cmp -s "\$zone" /usr/share/zoneinfo/Etc/UTC \|\| cmp -s "\$zone" /usr/share/zoneinfo/Etc/GMT|false|; s#(utc|uct|universal|zulu|gmt|gmt\[+-\]?0|greenwich)#(utc)#' $fs/usr/libexec/tinnox/device-setup
setup: a zone linked by the name it was given|sed -i '/^      timezone=\${zone#\/usr\/share\/zoneinfo\/}$/d' $fs/usr/libexec/tinnox/device-setup && ! grep -q '^      timezone=\${zone#' $fs/usr/libexec/tinnox/device-setup
setup: a window of 29 minutes taken|sed -i 's|if ((length < 30)); then|if ((length < 29)); then|' $fs/usr/libexec/tinnox/device-setup
setup: a window that is never written|sed -i 's|^window_file=\$update_dir/window.json$|window_file=$update_dir/window.txt|' $fs/usr/libexec/tinnox/device-setup
setup: a window key that is not read|sed -i 's|^         TINNOX_UPDATE_WINDOW) window=\$value ;;$|         TINNOX_UPDATE_WINDOW) ;;|' $fs/usr/libexec/tinnox/device-setup
setup: the window file read before its tests|sed -i 's/^      if \[\[ -f \$window_file \&\& ! -L \$window_file \&\& \$(head -c 256 -- "\$window_file" 2> \/dev\/null) == "\$json" \]\]; then$/      if [[ $(cat "$window_file" 2> \/dev\/null) == "$json" \&\& -f $window_file \&\& ! -L $window_file ]]; then/' $fs/usr/libexec/tinnox/device-setup && grep -q 'if \[\[ \$(cat "\$window_file"' $fs/usr/libexec/tinnox/device-setup
setup: a reader that follows a link to the window file|sed -i 's/^      if \[\[ -f \$window_file \&\& ! -L \$window_file \&\& \$(head -c 256 -- "\$window_file" 2> \/dev\/null) == "\$json" \]\]; then$/      if [[ ! -d $window_file \&\& $(head -c 256 -- "$window_file" 2> \/dev\/null) == "$json" ]]; then/' $fs/usr/libexec/tinnox/device-setup && grep -q 'if \[\[ ! -d \$window_file' $fs/usr/libexec/tinnox/device-setup
setup: the image's own zone UTC|ln -sfn /usr/share/zoneinfo/Etc/UTC $fs/etc/localtime
setup: the image's own zone Etc/Zulu|ln -sfn /usr/share/zoneinfo/Etc/Zulu $fs/etc/localtime
setup: the image's own zone GMT|ln -sfn /usr/share/zoneinfo/GMT $fs/etc/localtime
FAULTS
}

# Part 2, inside the builder container (privileged, for the overlay mounts and the chroot): the
# repository's infra/player-image at /pi and the throwaway trust files and the image check at /in,
# both read-only; /w is the container's own volume.
in_container() {
  local img=/pi/out/field/tinnox-player-field.img recipe=/pi/recipe w=/w
  local caught=0 passed=0 bad=0 name snippet pair refusal
  start() {
    sfdisk --json "$img" | python3 -c 'import json, sys; print(json.load(sys.stdin)["partitiontable"]["partitions"][int(sys.argv[1])]["start"] * 512)' "$1"
  }
  echo "test-guards: reading the root and data partitions out of the image"
  mkdir -p $w/lower $w/lowerdata
  debugfs -R "rdump / $w/lower" "$img?offset=$(start 1)" > /dev/null 2>&1
  debugfs -R "rdump / $w/lowerdata" "$img?offset=$(start 2)" > /dev/null 2>&1
  # After the root is read out: rdump skips a directory that is already there.
  mkdir -p $w/lower/boot/firmware
  mcopy -s -n -i "$img@@$(start 0)" '::*' $w/lower/boot/firmware/
  [[ -e $w/lower/etc/passwd && -d $w/lowerdata/player ]] || {
    echo "test-guards: the image's partitions could not be read"
    return 1
  }
  # The app directory as build.sh hands it in, taken from the image itself, and the image check
  # built from this working tree.
  mkdir -p $w/appbase/trust
  cp -a $w/lower/opt/tinnox/factory $w/appbase/factory
  cp $w/lower/opt/tinnox/launcher/launcher.mjs $w/appbase/
  cp $w/lower/opt/tinnox/fetcher/fetcher.mjs $w/appbase/
  cp $w/lower/opt/tinnox/trust/* $w/appbase/trust/
  cp $w/lower/opt/tinnox/image-features $w/appbase/
  sed -n '/^image: /q;p' $w/lower/opt/tinnox/BUILD-INFO > $w/appbase/factory.BUILD-INFO
  cp /in/image-check.mjs $w/appbase/
  # The build's own settings (rpi-image-gen's record of them), and its `igconf isy`.
  while IFS= read -r pair; do
    export "${pair?}"
  done < <(sed -n 's/^  \(IGconf_[A-Za-z0-9_]*\): \(.*\)$/\1=\2/p' /pi/out/field/config.yaml)
  igconf() {
    local v="IGconf_$2"
    [[ $1 == isy && ${!v:-n} == y ]]
  }
  export -f igconf

  unmount() { # the overlay and what a guard mounted in it; lazily when something still holds it
    local at
    for at in $w/m/proc $w/m/data $w/m; do
      if mountpoint -q $at; then umount -q $at 2> /dev/null || umount -q -l $at; fi
    done
  }
  # For a fault: the image's factory release replaced by one the release tool built outside (at
  # /in), as the layer's hook installs it, in the image and the app directory, with BUILD-INFO's
  # release line made to agree. Called by a fault's commands, which see run_one's $fs and $app.
  swap_factory() { # the built release's directory
    local from=$1 line
    line=$(grep '^release: sequence [0-9]*, manifest [0-9a-f]*$' "$from.BUILD-INFO") || return 1
    rm -rf "$fs/opt/tinnox/factory" "$app/factory" &&
      cp -R "$from" "$fs/opt/tinnox/factory" && cp -R "$from" "$app/factory" &&
      chown -R 0:0 "$fs/opt/tinnox/factory" &&
      find "$fs/opt/tinnox/factory" -type d -exec chmod 0755 {} + &&
      find "$fs/opt/tinnox/factory" -type f -exec chmod 0644 {} + &&
      sed -i "s|^release: .*|$line|" "$fs/opt/tinnox/BUILD-INFO" "$app/factory.BUILD-INFO" &&
      grep -qxF "$line" "$fs/opt/tinnox/BUILD-INFO"
  }
  # For a fault: the field image made a touch kiosk's, as TINNOX_TOUCH=on builds it: what the two
  # EXPECT-PASS lines for the web switches do, together, with the switches they leave.
  touch_image() {
    local part
    for part in 'no web window' 'window mode alone'; do
      eval "$(faults | sed -n "s/^EXPECT-PASS: $part [^|]*|//p")" || return 1
    done
    printf 'fetcher-1\n' > "$fs/opt/tinnox/image-features"
    printf 'export IGconf_tinnox_%s\n' web_window=n web_frame=n touch=y > /w/env
  }
  # For a fault: the factory release's page made to frame something else than https, in the image
  # and the app directory, with the release's own records made to agree (the page's hash in the
  # manifest, the manifest's hash in BUILD-INFO), so that only the guard's own reading of the
  # page's policy can refuse it. The new source has the length of the old one, so no size changes.
  reframe_factory() { # the frame source in place of `https:`, six characters
    python3 - "$fs" "$app" "$1" << 'EOF'
import hashlib, sys
fs, app, source = sys.argv[1:4]
old, new = b"frame-src https:", b"frame-src " + source.encode()
assert len(old) == len(new), "the new frame source is not six characters"
page = open(fs + "/opt/tinnox/factory/bundle/index.html", "rb").read()
assert page.count(old) == 1, "the page has no single frame-src https:"
changed = page.replace(old, new)
envelope, manifest = open(fs + "/opt/tinnox/factory/release.json", "rb").read().split(b"\n")[:2]
was, now = hashlib.sha256(page).hexdigest().encode(), hashlib.sha256(changed).hexdigest().encode()
assert manifest.count(was) == 1, "the manifest does not name the page's hash"
rewritten = manifest.replace(was, now)
info = open(fs + "/opt/tinnox/BUILD-INFO").read()
for tail in (b"", b"\n"):
    recorded = hashlib.sha256(manifest + tail).hexdigest()
    if recorded in info:
        agreed = hashlib.sha256(rewritten + tail).hexdigest()
        break
else:
    sys.exit("BUILD-INFO does not record the manifest's hash in a form this knows")
for root in (fs + "/opt/tinnox/factory", app + "/factory"):
    open(root + "/bundle/index.html", "wb").write(changed)
    open(root + "/release.json", "wb").write(envelope + b"\n" + rewritten + b"\n")
for path in (fs + "/opt/tinnox/BUILD-INFO", app + "/factory.BUILD-INFO"):
    text = open(path).read()
    assert recorded in text
    open(path, "w").write(text.replace(recorded, agreed))
EOF
  }
  run_one() { # name, commands
    local name=$1 snippet=$2 out rc=0 fs=$w/m app=$w/app
    unmount
    rm -rf $w/up $w/work $w/upd $w/workd $w/m $w/app $w/env
    mkdir -p $w/up $w/work $w/upd $w/workd $w/m
    mount -t overlay overlay -o lowerdir=$w/lower,upperdir=$w/up,workdir=$w/work $w/m &&
      mount -t overlay overlay -o lowerdir=$w/lowerdata,upperdir=$w/upd,workdir=$w/workd $w/m/data || {
      echo "NOT RUN (no overlay): $name"
      bad=$((bad + 1))
      return
    }
    cp -a $w/appbase $w/app
    if ! (cd $w/m && eval "$snippet"); then
      echo "PLANT FAILED: $name"
      bad=$((bad + 1))
      unmount
      return
    fi
    out=$(
      export IGconf_tinnox_app_dir=$w/app
      # shellcheck disable=SC1091 # written by a fault that sets a build switch
      if [[ -f $w/env ]]; then source $w/env; fi
      LAYER_DOTD=$recipe/layer/tinnox-base.d bash $recipe/layer/tinnox-base.d/hooks/postbuild10-check-variant $w/m 2>&1 &&
        LAYER_DOTD=$recipe/layer/tinnox-supervisor.d bash $recipe/layer/tinnox-supervisor.d/hooks/postbuild20-check-supervisor $w/m 2>&1 &&
        LAYER_DOTD=$recipe/layer/tinnox-setup.d bash $recipe/layer/tinnox-setup.d/hooks/postbuild30-check-setup $w/m 2>&1 &&
        LAYER_DOTD=$recipe/layer/tinnox-base.d bash $recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline $w/m 2>&1
    ) || rc=$?
    unmount
    if [[ $name == baseline || $name == EXPECT-PASS* ]]; then
      if ((rc == 0)); then
        echo "passed as it should: $name"
        passed=$((passed + 1))
      else
        echo "WRONGLY REFUSED: $name"
        printf '%s\n' "$out" | tail -n 12 | sed 's/^/    /'
        bad=$((bad + 1))
      fi
    elif ((rc == 0)); then
      echo "MISSED: $name"
      bad=$((bad + 1))
    else
      refusal=$(printf '%s\n' "$out" | grep -E '^tinnox: .*(build|supervisor|setup): ' | grep -vE 'checked$|parse on Node|installed for|started the factory' | tail -n 1)
      # An oom: fault must be refused by the OOMPolicy check of the kiosk's units, whose every
      # message names OOMPolicy: some of its files are also refused by other guards' lists (the
      # Wi-Fi backstop's, the supervisor's), which would hide a check that no longer sees them.
      if [[ $name == oom:* && $refusal != *OOMPolicy* ]]; then
        echo "REFUSED FOR ANOTHER REASON: $name: $(printf '%s' "$refusal" | cut -c1-220)"
        bad=$((bad + 1))
      # A G1:, G2:, G3: or G4: fault by the lockdown check of that name, for the same reason.
      elif { [[ $name == G4:* && $refusal != *touch* ]] ||
        [[ $name == G1:* && $refusal != *kiosk-browser* && $refusal != *tinnox-browser.service* ]] ||
        [[ $name == G2:* && $refusal != *"Chromium's policy"* ]] || [[ $name == G3:* && $refusal != *labwc* && $refusal != *tinnox-compositor.service* ]]; }; then
        echo "REFUSED FOR ANOTHER REASON: $name: $(printf '%s' "$refusal" | cut -c1-220)"
        bad=$((bad + 1))
      else
        echo "caught: $name: $(printf '%s' "$refusal" | cut -c1-220)"
        caught=$((caught + 1))
      fi
    fi
  }

  while IFS='|' read -r name snippet; do
    [[ -z $name || $name == '#'* ]] && continue
    run_one "$name" "$snippet"
    # A copy that fails without a fault would make every fault look caught.
    if [[ $name == baseline ]] && ((bad > 0)); then
      echo "test-guards: the copy without a fault does not pass: no fault was planted"
      return 1
    fi
  done < <(faults)
  echo "test-guards: planted faults: $caught caught, $passed passed as they should, $bad wrong"
  ((bad == 0 && caught > 0 && passed > 0))
}

if [ "${1:-}" = --in-container ]; then
  in_container
  exit $?
fi
[ $# -eq 0 ] || {
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

fail() {
  echo "test-guards.sh: $*" >&2
  exit 1
}
image=$here/out/field/tinnox-player-field.img
[ -f "$image" ] && [ -f "$here/out/field/config.yaml" ] || fail "no field image in $here/out/field: run infra/player-image/ci.sh check first"
command -v docker > /dev/null || fail "needs docker"
repo=$(cd "$here/../.." && pwd)
api=$(sed -n 's/^  api_origin: *//p' "$here/recipe/config/tinnox-common.yaml")
commit=$(git -C "$here" describe --always --dirty --abbrev=12 2> /dev/null || echo unknown)
built=$(sed -n 's/^  IGconf_artefact_version: //p' "$here/out/field/config.yaml")

mkdir -p "$here/out"
inputs=$(mktemp -d "$here/out/.guards.XXXXXX")
chmod 700 "$inputs"
container="tinnox-player-guards-$$"
ran=no
cleanup() {
  trap - EXIT INT TERM
  if [ "$ran" = yes ]; then docker rm -f --volumes "$container" > /dev/null 2>&1 || true; fi
  rm -rf "$inputs"
}
trap cleanup EXIT
trap 'echo "test-guards.sh: interrupted" >&2; exit 130' INT
trap 'exit 143' TERM

echo "test-guards.sh: commit $commit, against the field image built from $built"
[ "$commit" = "$built" ] || echo "test-guards.sh: the image was not built from this tree as it is now; build it again for a result that speaks for this commit"

# Throwaway trust files (their private keys are deleted): for the refusals of part 1 and the
# faults of part 2.
"$here/make-throwaway-trust.sh" "$inputs/trustdev" development "$api" > /dev/null
"$here/make-throwaway-trust.sh" "$inputs/trustother" root "$api" > /dev/null
"$here/make-throwaway-trust.sh" "$inputs/trustelsewhere" root https://app.other.tinnox-one.com.au > /dev/null

# Part 1. Each command must fail and say why, and must not reach docker: the first directory on
# its PATH holds a `docker` that only fails.
mkdir "$inputs/bin" "$inputs/empty"
printf '#!/bin/sh\necho "test-guards: docker was reached" >&2\nexit 97\n' > "$inputs/bin/docker"
chmod 755 "$inputs/bin/docker"
wrong=0
refuses() { # name, a text the output must hold, then the command with its environment
  local name=$1 want=$2 out rc=0
  shift 2
  out=$(env -u TINNOX_FILE_HOST -u TINNOX_FACTORY_SEQUENCE -u TINNOX_TRUST_DIR -u TINNOX_TRUST_DEVELOPMENT_ROOT \
    -u TINNOX_SSH_PUBKEY -u TINNOX_RELEASE_TAG -u TINNOX_RELEASE_PUBKEY -u TINNOX_HOSTNAME -u TINNOX_WIFI_SAE -u TINNOX_TOUCH TINNOX_WIFI_FILE=none \
    PATH="$inputs/bin:$PATH" "$@" 2>&1) || rc=$?
  if [ "$rc" -ne 0 ] && [ "$rc" -ne 97 ] && printf '%s\n' "$out" | grep -qF -- "$want"; then
    echo "refused: $name"
  else
    echo "NOT REFUSED: $name (exit $rc): $(printf '%s\n' "$out" | tail -n 2 | cut -c1-200)"
    wrong=$((wrong + 1))
  fi
}
host=https://files.example.com
plain=$inputs/trustother
refuses "build.sh: no file host" 'TINNOX_FILE_HOST must name' TINNOX_TRUST_DIR="$plain" "$here/build.sh" field
refuses "build.sh: no trust files" 'no roots.json in' TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$inputs/empty" "$here/build.sh" field
refuses "build.sh: the factory sequence 0" 'TINNOX_FACTORY_SEQUENCE must be a whole number from 1' \
  TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$plain" TINNOX_FACTORY_SEQUENCE=0 "$here/build.sh" field
refuses "build.sh: the test build without a key" 'the test build needs TINNOX_SSH_PUBKEY' \
  TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$plain" "$here/build.sh" test
refuses "build.sh: a file host on a port the firewall drops" 'is on port 8443' \
  TINNOX_FILE_HOST=https://files.example.com:8443 TINNOX_TRUST_DIR="$plain" "$here/build.sh" field
refuses "build.sh: an http file host" 'the file host must be https://' \
  TINNOX_FILE_HOST=http://files.example.com TINNOX_TRUST_DIR="$plain" "$here/build.sh" field
refuses "build.sh: a field build with a development root" 'holds a development root, which a field image refuses' \
  TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$inputs/trustdev" "$here/build.sh" field
refuses "build.sh: a field build with a development root, the removed switch set" 'holds a development root, which a field image refuses' \
  TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$inputs/trustdev" TINNOX_TRUST_DEVELOPMENT_ROOT=y "$here/build.sh" field
refuses "build.sh: WPA3 kept on a field build" 'TINNOX_WIFI_SAE must be off or on, and on only for the test build' \
  TINNOX_WIFI_SAE=on "$here/build.sh" field
refuses "build.sh: TINNOX_WIFI_SAE neither off nor on" 'TINNOX_WIFI_SAE must be off or on' \
  TINNOX_WIFI_SAE=yes "$here/build.sh" field
refuses "build.sh: the bench's touch on a field build" 'TINNOX_TOUCH must be off, on or bench, and bench only for the test build' \
  TINNOX_TOUCH=bench "$here/build.sh" field
refuses "build.sh: TINNOX_TOUCH none of its values" 'TINNOX_TOUCH must be off, on or bench' TINNOX_TOUCH=y "$here/build.sh" test
refuses "ci.sh release: no file host" 'TINNOX_FILE_HOST must name' "$here/ci.sh" release
refuses "ci.sh release: an http file host" 'must be an https address' TINNOX_FILE_HOST=http://files.example.com "$here/ci.sh" release
refuses "ci.sh release: the placeholder host" 'which is never resolved' TINNOX_FILE_HOST=https://player-releases.invalid "$here/ci.sh" release
refuses "ci.sh release: localhost" 'is the device itself' TINNOX_FILE_HOST=https://localhost/releases "$here/ci.sh" release
refuses "ci.sh release: 127.0.0.1" 'is the device itself' TINNOX_FILE_HOST=https://127.0.0.1:8443 "$here/ci.sh" release
refuses "ci.sh release: ::1" 'is the device itself' 'TINNOX_FILE_HOST=https://[::1]/releases' "$here/ci.sh" release
refuses "ci.sh release: a user in the file host" 'must not name a user' TINNOX_FILE_HOST=https://user@localhost/ "$here/ci.sh" release
refuses "ci.sh release: no factory sequence" 'TINNOX_FACTORY_SEQUENCE must be set' TINNOX_FILE_HOST=$host "$here/ci.sh" release
refuses "ci.sh release: no tag" 'TINNOX_RELEASE_TAG must be' TINNOX_FILE_HOST=$host TINNOX_FACTORY_SEQUENCE=2 "$here/ci.sh" release
rm -rf "$inputs/bin" "$inputs/empty"
echo "test-guards.sh: refusals before a build: $wrong wrong"

# Part 2. The image check as this tree builds it, then the faults in the builder container.
(cd "$repo" && node_modules/.bin/tsx scripts/player-release/main.ts image-check --out "$inputs/image-check.mjs") > /dev/null ||
  fail "the release tool could not build the image check"
# Two factory releases that need an image feature (README.md 19.12), built as build.sh builds the
# image's (its origin, file host and sequence) with the release tool's --image-feature: one needs
# display-mode-1, a reserved name no image has, which the image check must refuse; one needs
# fetcher-1, which the image has, and must pass and start like the image's own. `build` refuses a
# reserved name unless it is given --allow-reserved-feature (scripts/player-release/features.ts);
# fetcher-1 does not need it.
file_host=$(sed -n 's/^factory release file host: //p' "$here/out/field/inspection.txt")
factory_sequence=$(sed -n 's/^build-info release: sequence \([0-9]*\), manifest .*/\1/p' "$here/out/field/inspection.txt")
[ -n "$file_host" ] && [ -n "$factory_sequence" ] || fail "the field image's inspection names no factory file host or sequence"
for need in display-mode-1 fetcher-1; do
  (cd "$repo" && node_modules/.bin/tsx scripts/player-release/main.ts build --origin "$api" --file-host "$file_host" \
    --sequence "$factory_sequence" --min-sequence 0 --version "test-guards-$need" --image-feature "$need" \
    --allow-reserved-feature --out "$inputs/factory-$need" &&
    node_modules/.bin/tsx scripts/player-release/main.ts sign "$inputs/factory-$need" --unsigned) > /dev/null ||
    fail "the release tool could not build a factory release that needs $need"
done
docker build --quiet --tag tinnox-player-image-builder - < "$here/Dockerfile" > /dev/null
ran=yes
rc=0
docker run --rm --privileged --name "$container" --volume /w \
  --volume "$here:/pi:ro" --volume "$inputs:/in:ro" \
  tinnox-player-image-builder bash /pi/test-guards.sh --in-container &
wait $! || rc=$?
ran=no

echo
if [ "$rc" -eq 0 ] && [ "$wrong" -eq 0 ]; then
  echo "test-guards.sh: passed for commit $commit (the field image built from $built)"
else
  echo "test-guards.sh: FAILED for commit $commit: see the lines NOT REFUSED, MISSED, WRONGLY REFUSED or PLANT FAILED above"
  exit 1
fi
