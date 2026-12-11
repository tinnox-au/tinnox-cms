#!/usr/bin/env bash
# Tests the image build's own checks, by hand (README.md section 19.7): the build guards
# (postbuild10-check-variant, postbuild20-check-supervisor, postbuild30-check-setup) are the image's
# only check, so a guard that was loosened by an edit would pass unnoticed. This plants one fault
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
#      image file once, and for each fault an overlay over them gets the fault, then the three
#      guards run on it as the build runs them (with the values of out/field/config.yaml). The
#      copy without a fault must pass, each fault must make a guard fail, and each line named
#      EXPECT-PASS must pass. A fault whose plant no longer applies shows as MISSED.
#
# The field image must be one built without tinnox.trust_development_root, from trust files with a
# plain root, as `ci.sh check` builds it. Prints one line per check and a summary naming the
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
# that needs the build switch tinnox.trust_development_root set writes it to /w/env.
faults() {
  cat << 'FAULTS'
baseline|true
# The trust files
trust: a development root on the field build without the switch|cp /in/trustdev/roots.json /in/trustdev/keyset.json $fs/opt/tinnox/trust/ && cp /in/trustdev/roots.json /in/trustdev/keyset.json $app/trust/ && for f in trust/roots.json trust/keyset.json; do s=$(cd $fs/opt/tinnox && sha256sum $f); sed -i "s|^image: .*  $f\$|image: $s|" $fs/opt/tinnox/BUILD-INFO; done
EXPECT-PASS: a development root on the field build with the switch|cp /in/trustdev/roots.json /in/trustdev/keyset.json $fs/opt/tinnox/trust/ && cp /in/trustdev/roots.json /in/trustdev/keyset.json $app/trust/ && for f in trust/roots.json trust/keyset.json; do s=$(cd $fs/opt/tinnox && sha256sum $f); sed -i "s|^image: .*  $f\$|image: $s|" $fs/opt/tinnox/BUILD-INFO; done && sed -i 's/^trust_development_root: n$/trust_development_root: y/' $fs/opt/tinnox/BUILD-INFO && echo 'export IGconf_tinnox_trust_development_root=y' > /w/env
trust: the switch with no development root|sed -i 's/^trust_development_root: n$/trust_development_root: y/' $fs/opt/tinnox/BUILD-INFO && echo 'export IGconf_tinnox_trust_development_root=y' > /w/env
trust: the switch and a development root, BUILD-INFO says n|cp /in/trustdev/roots.json /in/trustdev/keyset.json $fs/opt/tinnox/trust/ && cp /in/trustdev/roots.json /in/trustdev/keyset.json $app/trust/ && for f in trust/roots.json trust/keyset.json; do s=$(cd $fs/opt/tinnox && sha256sum $f); sed -i "s|^image: .*  $f\$|image: $s|" $fs/opt/tinnox/BUILD-INFO; done && echo 'export IGconf_tinnox_trust_development_root=y' > /w/env
trust: BUILD-INFO without the switch line|sed -i '/^trust_development_root: /d' $fs/opt/tinnox/BUILD-INFO
trust: BUILD-INFO with the switch line twice|echo 'trust_development_root: n' >> $fs/opt/tinnox/BUILD-INFO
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
features: no line feed at the end|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1' > $f; done
features: a carriage return|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\r\n' > $f; done
features: an empty line|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\n\n' > $f; done
features: a comment|for f in $fs/opt/tinnox/image-features $app/image-features; do printf '# what the image has\nfetcher-1\n' > $f; done
features: a name twice|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\nfetcher-1\n' > $f; done
features: not sorted|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\ndisplay-mode-1\n' > $f; done
features: a name without its version|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher\n' > $f; done
features: a name in capitals|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'Fetcher-1\n' > $f; done
features: an unknown name|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\nteleport-1\n' > $f; done
features: a reserved name the image does not have|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'display-mode-1\nfetcher-1\n' > $f; done
features: fetcher-1 left out while the fetcher is there|for f in $fs/opt/tinnox/image-features $app/image-features; do : > $f; done
features: fetcher-1 claimed without the fetcher|rm -r $fs/opt/tinnox/fetcher $fs/usr/lib/systemd/system/tinnox-fetcher.service $fs/etc/systemd/system/multi-user.target.wants/tinnox-fetcher.service && sed -i '/^Environment=TINNOX_SUPERVISOR_FETCHER_SOCKET=/d' $fs/usr/lib/systemd/system/tinnox-supervisor.service
features: not the one build.sh handed in|printf 'display-mode-1\nfetcher-1\n' > $app/image-features
features: the factory release needs a reserved name the image lacks|swap_factory /in/factory-display-mode-1
EXPECT-PASS: the factory release needs fetcher-1, which the image has|swap_factory /in/factory-fetcher-1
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
  local caught=0 passed=0 bad=0 name snippet pair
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
        LAYER_DOTD=$recipe/layer/tinnox-setup.d bash $recipe/layer/tinnox-setup.d/hooks/postbuild30-check-setup $w/m 2>&1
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
      echo "caught: $name: $(printf '%s\n' "$out" | grep -E '^tinnox: .*(build|supervisor|setup): ' | grep -vE 'checked$|parse on Node|installed for|started the factory' | tail -n 1 | cut -c1-220)"
      caught=$((caught + 1))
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
grep -qx '  IGconf_tinnox_trust_development_root: n' "$here/out/field/config.yaml" ||
  fail "the field image in out/field was built with tinnox.trust_development_root; this needs the one ci.sh check builds"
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
    -u TINNOX_SSH_PUBKEY -u TINNOX_RELEASE_TAG -u TINNOX_RELEASE_PUBKEY -u TINNOX_HOSTNAME -u TINNOX_WIFI_SAE TINNOX_WIFI_FILE=none \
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
refuses "build.sh: a switch that is not y or n" 'TINNOX_TRUST_DEVELOPMENT_ROOT must be y or n' \
  TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$plain" TINNOX_TRUST_DEVELOPMENT_ROOT=yes "$here/build.sh" field
refuses "build.sh: the test build without a key" 'the test build needs TINNOX_SSH_PUBKEY' \
  TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$plain" "$here/build.sh" test
refuses "build.sh: a file host on a port the firewall drops" 'is on port 8443' \
  TINNOX_FILE_HOST=https://files.example.com:8443 TINNOX_TRUST_DIR="$plain" "$here/build.sh" field
refuses "build.sh: an http file host" 'the file host must be https://' \
  TINNOX_FILE_HOST=http://files.example.com TINNOX_TRUST_DIR="$plain" "$here/build.sh" field
refuses "build.sh: a field build with a development root and no switch" 'holds a development root, which a field image refuses' \
  TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$inputs/trustdev" "$here/build.sh" field
refuses "build.sh: the switch with no development root" 'lists no development root' \
  TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$plain" TINNOX_TRUST_DEVELOPMENT_ROOT=y "$here/build.sh" field
refuses "build.sh: WPA3 kept on a field build" 'TINNOX_WIFI_SAE must be off or on, and on only for the test build' \
  TINNOX_WIFI_SAE=on "$here/build.sh" field
refuses "build.sh: TINNOX_WIFI_SAE neither off nor on" 'TINNOX_WIFI_SAE must be off or on' \
  TINNOX_WIFI_SAE=yes "$here/build.sh" field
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
