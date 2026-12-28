#!/usr/bin/env bash
# Tests the image build's own checks, by hand (README.md section 19.7): the build guards
# (postbuild10-check-variant, postbuild20-check-supervisor, postbuild30-check-setup,
# recipe/hooks/postbuild50-check-contents for what is installed, postbuild60-check-pi5 for what a Pi 5
# starts from, and late/preimage90-check-cmdline and preimage91-check-configtxt for the kernel command
# line and config.txt) are the image's only check, so a guard that was loosened by an edit would pass
# unnoticed. This plants one fault at a time and requires the checks to refuse each.
#
#   infra/player-image/ci.sh check          first: it builds the field and test images this needs
#   infra/player-image/test-guards.sh
#   infra/player-image/test-guards.sh --only <prefix>[,<prefix>]
#
# --only leaves out part 1 and plants only the faults whose name starts with a prefix (`step4` is
# `step4: ...` and `test: step4: ...`; `test` is every fault of the test image), after both copies
# without a fault and every EXPECT-PASS line. Its last line says so: it does not stand for the whole.
#
# Run it after any change to a guard, to a file a guard reads (the unit, device-setup, the
# firewall, the layer's hooks, recipe/policy), to a refusal of build.sh, ci.sh, check-size.sh,
# check-names.sh, check-opens.sh, expected-filters.sh or keep-metadata.sh, or to this list; and add a fault here with every new guard check.
# CI (ci.sh check) runs --only the prefixes whose faults name a text; a new prefix joins them there,
# or this script stops.
#
# Two parts:
#   1. What build.sh and ci.sh must refuse before an image is built, each run with a `docker` that
#      only fails, or (a second build of a variant) that holds the lock in a container with nothing
#      to build from, so a refusal that is gone cannot start a build. What build.sh
#      must refuse after the build, a hook of the recipe that was not run, with rpi-image-gen's own
#      runner on hooks that do nothing. And what check-size.sh,
#      check-names.sh, check-opens.sh and expected-filters.sh must refuse, on out/field's inspection,
#      manifest and record of Chromium's libraries with one thing changed, and on a planted trim layer.
#      And what keep-metadata.sh must keep out of a pull request's artifact, and that ci.sh and the boot
#      test put nothing in it another way.
#   2. The planted faults (the list, faults() below), in the builder container on a copy of
#      the field image in out/field/, or, for a fault named `test: ...`, of the test image in
#      out/test/: each image's root and data partitions are read out of the
#      image file once (the boot partition's files with them, at /boot/firmware), and for each
#      fault an overlay over them gets the fault, then the guards run on it as the build runs them
#      (with the values of that image's config.yaml);
#      postbuild50-check-contents only for the copies without a fault, the EXPECT-PASS lines and the
#      faults planted for it (`pkg: ...`, `priv: ...`, `paths: ...`, `content: ...`,
#      `dangling: ...`, `units: ...`), for those the
#      one section they name; postbuild60-check-pi5 likewise for the faults named `pi5: ...`;
#      and preimage80-record-contents with check-opens.sh, as the build and
#      ci.sh run them, for the copies without a fault, the EXPECT-PASS lines and `dangling: opens`. The
#      copy without a fault must pass, each fault must make a guard fail, and each line named
#      EXPECT-PASS must pass. A fault whose plant no longer applies shows as MISSED. A fault named
#      `name => text` must be refused with a message that holds the text, so that a check which no
#      longer sees its fault cannot hide behind another; every new fault is written so. A fault named
#      `oom: ...` must be refused with a message that names OOMPolicy (the kiosk units' check),
#      since other guards also refuse some of the files it plants; `G1: ...` to
#      `G4: ...` (the lockdown checks of docs/wayfinding-kiosk-design.md 13.4) likewise by theirs.
#
# The field image must be one built from trust files with a plain root, as `ci.sh check` builds
# it. Prints one line per check and a summary naming the
# commit; exits 1 when anything was missed. It writes nothing to out/field/ or out/test/ and leaves no
# container or volume (the container's work is an anonymous volume, removed with it). The trust
# files it plants are throwaway ones (make-throwaway-trust.sh: their private keys are deleted).
# Takes about twenty minutes on a Mac, `--only step4` about one and a half.
# Runs on macOS's own bash 3.2; needs Docker, Node and `npm ci` done.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)

# The planted faults: name|commands. A new one's name ends with ` => ` and a text its refusal must
# hold, with no `|` in it (the 516 that came before this form have none, and no other may: below).
# The commands run in the overlay's root with $fs (the root,
# its data partition mounted on $fs/data), $app (the app directory build.sh hands the build) and
# /in (throwaway trust files: trustdev with a development root, trustother signed by another root,
# trustelsewhere for another API origin; factory-display-mode-1 and factory-fetcher-1, factory
# releases that need that image feature, which swap_factory puts in place of the image's). A fault
# that needs a build switch set another way (since CMS-18 web_window, web_frame and
# hardening_kiosk_lockdown; watchdog_actions and browser_nightly_restart; and
# trust_development_root, removed, to show it lets nothing through) writes it to /w/env.
# reframe_factory changes what the factory release's page may frame, with the release's records made
# to agree.
faults() {
  cat << 'FAULTS'
baseline|true
test: baseline|true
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
# The watchdog's actions and the nightly restart (README.md 17.7): each switched off, and each link
# gone, or one that systemd ignores, with its switch on
EXPECT-PASS: the watchdog's actions switched off|echo 'export IGconf_tinnox_watchdog_actions=n' > /w/env && rm $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf $fs/etc/systemd/system/paths.target.wants/tinnox-watchdog-browser.path $fs/etc/systemd/system/paths.target.wants/tinnox-watchdog-reboot.path
EXPECT-PASS: the nightly restart switched off|echo 'export IGconf_tinnox_browser_nightly_restart=n' > /w/env && rm $fs/etc/systemd/system/timers.target.wants/tinnox-browser-nightly.timer
watchdog: its actions switched off, the browser path enabled => watchdog_actions is n but the browser path is enabled|echo 'export IGconf_tinnox_watchdog_actions=n' > /w/env && rm $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf $fs/etc/systemd/system/paths.target.wants/tinnox-watchdog-reboot.path
watchdog: its actions switched off, the reboot path enabled => watchdog_actions is n but the reboot path is enabled|echo 'export IGconf_tinnox_watchdog_actions=n' > /w/env && rm $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf $fs/etc/systemd/system/paths.target.wants/tinnox-watchdog-browser.path
watchdog: the nightly restart switched off, its timer enabled => browser_nightly_restart is n but its timer is enabled|echo 'export IGconf_tinnox_browser_nightly_restart=n' > /w/env
watchdog: the browser path not enabled => supervisor: tinnox-watchdog-browser.path is not enabled|rm $fs/etc/systemd/system/paths.target.wants/tinnox-watchdog-browser.path
watchdog: the reboot path not enabled => supervisor: tinnox-watchdog-reboot.path is not enabled|rm $fs/etc/systemd/system/paths.target.wants/tinnox-watchdog-reboot.path
watchdog: the nightly restart not enabled => supervisor: tinnox-browser-nightly.timer is not enabled|rm $fs/etc/systemd/system/timers.target.wants/tinnox-browser-nightly.timer
watchdog: the browser path's link leads to /dev/null => supervisor: tinnox-watchdog-browser.path is not enabled|ln -sfn /dev/null $fs/etc/systemd/system/paths.target.wants/tinnox-watchdog-browser.path
watchdog: the reboot path's link leads to /dev/null => supervisor: tinnox-watchdog-reboot.path is not enabled|ln -sfn /dev/null $fs/etc/systemd/system/paths.target.wants/tinnox-watchdog-reboot.path
watchdog: the nightly restart's link leads to /dev/null => supervisor: tinnox-browser-nightly.timer is not enabled|ln -sfn /dev/null $fs/etc/systemd/system/timers.target.wants/tinnox-browser-nightly.timer
watchdog: the nightly restart's link leads to an empty file => supervisor: tinnox-browser-nightly.timer is not enabled|: > $fs/usr/share/tinnox/empty.timer && ln -sfn /usr/share/tinnox/empty.timer $fs/etc/systemd/system/timers.target.wants/tinnox-browser-nightly.timer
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
  for flag in --ozone-platform=wayland --use-angle=gles --enable-gpu-rasterization --no-pings --media-router=0 --disable-extensions \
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
# The hardening of step 4 (README.md section 16), each refused for its own reason: the faults
# planted by hand on 3 December 2026 (16.9), but those with a line of their own above, and the
# checks since. One has none: a missing nft, which nft's own reading of the rules refuses before the
# check of the sets' tools can. The kernel's settings:
step4: no restart after a panic => does not set kernel.panic = 10|sed -i '/^kernel\.panic = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: the SysRq keys not off => does not set kernel.sysrq = 0|sed -i '/^kernel\.sysrq = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: the kernel log for everyone => does not set kernel.dmesg_restrict = 1|sed -i '/^kernel\.dmesg_restrict = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: another user's link followed in /tmp => does not set fs.protected_symlinks = 1|sed -i '/^fs\.protected_symlinks = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: a hard link to anyone's file => does not set fs.protected_hardlinks = 1|sed -i '/^fs\.protected_hardlinks = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: another user's FIFO opened in /tmp => does not set fs.protected_fifos = 1|sed -i '/^fs\.protected_fifos = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: another user's file opened in /tmp => does not set fs.protected_regular = 2|sed -i '/^fs\.protected_regular = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: IPv4 redirects not refused => does not set net.ipv4.conf.*.accept_redirects = 0|sed -i '/^net\.ipv4\.conf\.\*\.accept_redirects = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: IPv4 secure redirects not refused => does not set net.ipv4.conf.*.secure_redirects = 0|sed -i '/^net\.ipv4\.conf\.\*\.secure_redirects = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: IPv6 redirects not refused => does not set net.ipv6.conf.*.accept_redirects = 0|sed -i '/^net\.ipv6\.conf\.\*\.accept_redirects = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: IPv4 packets with a false source taken => does not set net.ipv4.conf.*.rp_filter = 2|sed -i '/^net\.ipv4\.conf\.\*\.rp_filter = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: the strict source check, which silences the second interface => does not set net.ipv4.conf.*.rp_filter = 2|sed -i 's/^\(net\.ipv4\.conf\.\*\.rp_filter\) = 2$/\1 = 1/' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: source-routed packets not refused => does not set net.ipv4.conf.*.accept_source_route = 0|sed -i '/^net\.ipv4\.conf\.\*\.accept_source_route = /d' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: IPv4 redirects refused for "all" only => does not set net.ipv4.conf.*.accept_redirects = 0|sed -i 's/^net\.ipv4\.conf\.\*\.accept_redirects = /net.ipv4.conf.all.accept_redirects = /' $fs/usr/lib/sysctl.d/50-tinnox-*.conf
step4: the SysRq keys on again, later in /etc => /etc/sysctl.d/90-keys.conf sets kernel.sysrq after step 4's setting|echo 'kernel.sysrq = 1' > $fs/etc/sysctl.d/90-keys.conf
step4: the SysRq keys on again, later in /usr/lib => /usr/lib/sysctl.d/90-keys.conf sets kernel.sysrq after step 4's setting|echo 'kernel.sysrq = 1' > $fs/usr/lib/sysctl.d/90-keys.conf
step4: the kernel log for everyone, in /etc/sysctl.conf => /etc/sysctl.conf sets kernel.dmesg_restrict after step 4's setting|echo 'kernel.dmesg_restrict=0' >> $fs/etc/sysctl.conf
step4: redirects taken on eth0, later in /etc => /etc/sysctl.d/90-eth0.conf sets net.ipv4.conf.*.accept_redirects after step 4's setting|echo 'net.ipv4.conf.eth0.accept_redirects = 1' > $fs/etc/sysctl.d/90-eth0.conf
step4: the SysRq keys on again, later in /run => /run/sysctl.d/90-keys.conf sets kernel.sysrq after step 4's setting|mkdir -p $fs/run/sysctl.d && echo 'kernel.sysrq = 1' > $fs/run/sysctl.d/90-keys.conf
step4: the SysRq keys on again, later in /usr/local/lib => /usr/local/lib/sysctl.d/90-keys.conf sets kernel.sysrq after step 4's setting|mkdir -p $fs/usr/local/lib/sysctl.d && echo 'kernel.sysrq = 1' > $fs/usr/local/lib/sysctl.d/90-keys.conf
step4: the panic setting hidden by a link to nothing => /etc/sysctl.d/50-tinnox-panic.conf hides|ln -s /nowhere $fs/etc/sysctl.d/50-tinnox-panic.conf
step4: the SysRq keys on again, in a file named like ours => /usr/local/lib/sysctl.d/50-tinnox-zz.conf sets kernel.sysrq after step 4's setting|mkdir -p $fs/usr/local/lib/sysctl.d && echo 'kernel.sysrq = 1' > $fs/usr/local/lib/sysctl.d/50-tinnox-zz.conf
step4: another user's file opened in /tmp, later in /etc => /etc/sysctl.d/90-fs.conf sets fs.protected_regular after step 4's setting|echo 'fs.protected_regular = 0' > $fs/etc/sysctl.d/90-fs.conf
step4: the panic setting dropped by a bare -key, later => /etc/sysctl.d/90-panic.conf sets kernel.panic after step 4's setting|echo '-kernel.panic' > $fs/etc/sysctl.d/90-panic.conf
step4: the SysRq keys on again, the key spelt with slashes => /etc/sysctl.d/90-keys.conf sets kernel.sysrq after step 4's setting|echo '- /kernel//sysrq/ = 1' > $fs/etc/sysctl.d/90-keys.conf
step4: the SysRq keys on again, behind a comment's carriage return => /etc/sysctl.d/90-keys.conf sets kernel.sysrq after step 4's setting|printf '# x\rkernel.sysrq = 1\n' > $fs/etc/sysctl.d/90-keys.conf
step4: the SysRq keys on again, in one more file of ours => hold a line that is not one of step 4's settings: kernel.sysrq = 1|echo 'kernel.sysrq = 1' > $fs/usr/lib/sysctl.d/50-tinnox-zz.conf
step4: the panic setting twice in one file of ours => hold a line that is not one of step 4's settings: kernel.panic = 0|echo 'kernel.panic = 0' >> $fs/usr/lib/sysctl.d/50-tinnox-panic.conf
step4: links followed in /tmp, behind a carriage return in a file of ours => hold a line that is not one of step 4's settings: fs.protected_symlinks = 0|printf '# x\rfs.protected_symlinks = 0\n' >> $fs/usr/lib/sysctl.d/50-tinnox-kernel.conf
step4: redirects taken on all, in an earlier file => /usr/lib/sysctl.d/10-all.conf names an interface of net.ipv4.conf.*.accept_redirects|echo 'net.ipv4.conf.all.accept_redirects = 1' > $fs/usr/lib/sysctl.d/10-all.conf
step4: all left out of the redirects' glob, in an earlier file => /usr/lib/sysctl.d/10-all.conf names an interface of net.ipv4.conf.*.accept_redirects|echo '-net.ipv4.conf.all.accept_redirects' > $fs/usr/lib/sysctl.d/10-all.conf
step4: redirects taken on a VLAN of eth0, in an earlier file => /usr/lib/sysctl.d/10-vlan.conf names an interface of net.ipv6.conf.*.accept_redirects|echo 'net/ipv6/conf/eth0.100/accept_redirects = 1' > $fs/usr/lib/sysctl.d/10-vlan.conf
step4: the strict source check on all, in an earlier file => /usr/lib/sysctl.d/10-all.conf names an interface of net.ipv4.conf.*.rp_filter|echo 'net.ipv4.conf.all.rp_filter = 1' > $fs/usr/lib/sysctl.d/10-all.conf
step4: source routes taken on eth0, in an earlier file => /usr/lib/sysctl.d/10-eth0.conf names an interface of net.ipv4.conf.*.accept_source_route|echo 'net.ipv4.conf.eth0.accept_source_route = 1' > $fs/usr/lib/sysctl.d/10-eth0.conf
step4: redirects taken by a glob of another form => a sysctl file sets keys by a glob, which could reach step 4's: /etc/sysctl.d/90-x.conf|echo 'net.ipv4.conf.*.accept_red* = 1' > $fs/etc/sysctl.d/90-x.conf
step4: redirects taken by a credential => a credential gives systemd-sysctl more settings, which win over step 4's: /usr/lib/credstore/sysctl.extra|mkdir -p $fs/usr/lib/credstore && echo 'net.ipv4.conf.*.accept_redirects = 1' > $fs/usr/lib/credstore/sysctl.extra
# No shell without a password, no identity in the image, nothing that starts by itself, /data's directories
step4: an emergency shell without a password => something sets SYSTEMD_SULOGIN_FORCE: /etc/systemd/system/emergency.service.d/90-shell.conf|mkdir -p $fs/etc/systemd/system/emergency.service.d && printf '[Service]\nEnvironment=SYSTEMD_SULOGIN_FORCE=1\n' > $fs/etc/systemd/system/emergency.service.d/90-shell.conf
step4: an emergency shell without a password, from /usr/local => something sets SYSTEMD_SULOGIN_FORCE: /usr/local/lib/systemd/system/emergency.service.d/90-shell.conf|mkdir -p $fs/usr/local/lib/systemd/system/emergency.service.d && printf '[Service]\nEnvironment=SYSTEMD_SULOGIN_FORCE=1\n' > $fs/usr/local/lib/systemd/system/emergency.service.d/90-shell.conf
step4: an emergency shell without a password, through a link => a settings file is a link, which the checks do not follow: /usr/lib/systemd/system/emergency.service.d/90-shell.conf|mkdir -p $fs/usr/lib/systemd/system/emergency.service.d && printf '[Service]\nEnvironment=SYSTEMD_SULOGIN_FORCE=1\n' > $fs/usr/share/tinnox/x.conf && ln -s /usr/share/tinnox/x.conf $fs/usr/lib/systemd/system/emergency.service.d/90-shell.conf
step4: a machine identity => /etc/machine-id is not an empty file|echo 0123456789abcdef0123456789abcdef > $fs/etc/machine-id
step4: no machine-id file => /etc/machine-id is not an empty file|rm $fs/etc/machine-id
step4: a machine identity of D-Bus's => /var/lib/dbus/machine-id holds an identity|rm -f $fs/var/lib/dbus/machine-id && echo 0123456789abcdef0123456789abcdef > $fs/var/lib/dbus/machine-id
step4: a random seed => the image carries a random seed|head -c 512 /dev/urandom > $fs/var/lib/systemd/random-seed
step4: the build machine's resolver file => /etc/resolv.conf holds a line that is not a comment (line 5)|printf '%s\n' '# Generated by Docker Engine.' '# This file can be edited; Docker Engine will not make further changes once it' '# has been modified.' '' 'nameserver 192.168.65.7' > $fs/etc/resolv.conf
step4: a name server in the image => /etc/resolv.conf holds a line that is not a comment (line 3)|echo 'nameserver 192.0.2.53' >> $fs/etc/resolv.conf
step4: a search domain in the image => /etc/resolv.conf holds a line that is not a comment (line 3)|echo 'search build.example' >> $fs/etc/resolv.conf
step4: no resolver file => /etc/resolv.conf is not a regular file|rm $fs/etc/resolv.conf
step4: the resolver file a link to NetworkManager's => /etc/resolv.conf is not a regular file|ln -sfn ../run/NetworkManager/resolv.conf $fs/etc/resolv.conf
step4: the resolver file a link to a file of the image => /etc/resolv.conf is not a regular file|ln -sfn hostname $fs/etc/resolv.conf
step4: the resolver file writable by all => /etc/resolv.conf is not root's with mode 0644|chmod 0666 $fs/etc/resolv.conf
step4: the resolver file for root alone => /etc/resolv.conf is not root's with mode 0644|chmod 0600 $fs/etc/resolv.conf
step4: the resolver file another user's => /etc/resolv.conf is not root's with mode 0644|chown 1000:1000 $fs/etc/resolv.conf
step4: NetworkManager told not to write the resolver file => /etc/NetworkManager/conf.d/90-other.conf sets rc-manager or dns|printf '[main]\nrc-manager=unmanaged\n' > $fs/etc/NetworkManager/conf.d/90-other.conf
step4: NetworkManager with another DNS mode, in /usr/lib => /usr/lib/NetworkManager/conf.d/90-other.conf sets rc-manager or dns|printf '[main]\ndns = none\n' > $fs/usr/lib/NetworkManager/conf.d/90-other.conf
step4: NetworkManager with another DNS mode, in /run => /run/NetworkManager/conf.d/90-other.conf sets rc-manager or dns|mkdir -p $fs/run/NetworkManager/conf.d && printf '[main]\ndns=none\n' > $fs/run/NetworkManager/conf.d/90-other.conf
step4: NetworkManager with another DNS mode, in its main file => /etc/NetworkManager/NetworkManager.conf sets rc-manager or dns|sed -i 's/^plugins=/dns=dnsmasq\nplugins=/' $fs/etc/NetworkManager/NetworkManager.conf && grep -qx 'dns=dnsmasq' $fs/etc/NetworkManager/NetworkManager.conf
step4: NetworkManager told through a link => /etc/NetworkManager/conf.d/90-link.conf sets rc-manager or dns|printf '[main]\nrc-manager=file\n' > $fs/usr/share/tinnox/other-nm.conf && ln -s ../../../usr/share/tinnox/other-nm.conf $fs/etc/NetworkManager/conf.d/90-link.conf
step4: a resolvconf program => /usr/sbin/resolvconf is installed|install -m 0755 /dev/null $fs/usr/sbin/resolvconf
step4: a resolvconf link to nothing => /usr/sbin/resolvconf is installed|ln -s ../bin/resolvectl $fs/usr/sbin/resolvconf
step4: the build container's host name => /etc/hostname is not the image's name|echo 3f9c2a7d41be > $fs/etc/hostname
step4: no host name file => /etc/hostname is not the image's name|rm $fs/etc/hostname
EXPECT-PASS: an rc-manager line that is a comment|printf '[main]\n# rc-manager=file\n' > $fs/etc/NetworkManager/conf.d/90-other.conf
test: step4: a name server in the test image => /etc/resolv.conf holds a line that is not a comment (line 3)|echo 'nameserver 192.0.2.53' >> $fs/etc/resolv.conf
step4: the package lists refreshed by a timer => apt-daily.timer is not masked|rm $fs/etc/systemd/system/apt-daily.timer
step4: packages upgraded by a timer => apt-daily-upgrade.timer is not masked|rm $fs/etc/systemd/system/apt-daily-upgrade.timer
step4: the package database backed up by a timer => dpkg-db-backup.timer is not masked|rm $fs/etc/systemd/system/dpkg-db-backup.timer
step4: no tinnox-data-dirs.service => no tinnox-data-dirs.service|rm $fs/usr/lib/systemd/system/tinnox-data-dirs.service
step4: no lines that make the journal's and the clock's directories => /usr/lib/tinnox/data-dirs.d does not make /data/log/journal|rm $fs/usr/lib/tinnox/data-dirs.d/tinnox-hardening.conf
step4: the clock's directory on /data root's => /data/system/timesync is missing or not systemd-timesync's|chown 0:0 $fs/data/system/timesync
# The read-only root: the initramfs, in both its places, and overlayroot's own configuration
step4: an initramfs that cannot be read => cannot list /boot/firmware/initramfs_2712|for f in $fs/boot/initrd.img-* $fs/boot/firmware/initramfs_2712; do echo x > $f; done && record_boot
step4: an initramfs without overlayroot's script => the initramfs has no overlayroot script|hide_in_initramfs scripts/init-bottom/overlayroot
step4: an initramfs without the overlay module => the initramfs has no overlay module|hide_in_initramfs kernel/fs/overlayfs/overlay.ko.xz
step4: an initramfs without busybox => the initramfs has no busybox|hide_in_initramfs usr/bin/busybox
step4: an initramfs without tinnox-machine-id => the initramfs has no tinnox-machine-id script|hide_in_initramfs scripts/init-bottom/tinnox-machine-id
step4: an initramfs without sha256sum => the initramfs has no sha256sum|hide_in_initramfs usr/bin/sha256sum
step4: overlayroot.conf decides => /etc/overlayroot.conf's settings are not exactly Debian's two|sed -i 's/^overlayroot=""$/overlayroot="disabled"/' $fs/etc/overlayroot.conf
step4: overlayroot.conf names a device to read more from => /etc/overlayroot.conf's settings are not exactly Debian's two|sed -i 's/^overlayroot_cfgdisk="disabled"$/overlayroot_cfgdisk="LABEL=OROOTCFG"/' $fs/etc/overlayroot.conf
step4: overlayroot.conf runs a command => /etc/overlayroot.conf's settings are not exactly Debian's two|echo 'touch /run/planted' >> $fs/etc/overlayroot.conf
step4: an initramfs with a configuration of overlayroot's => the initramfs holds /conf/conf.d/overlayroot|add_to_initramfs conf/conf.d/overlayroot 'overlayroot="disabled"'
step4: overlayroot.local.conf a link to nothing => /etc/overlayroot.local.conf exists|ln -s /nowhere $fs/etc/overlayroot.local.conf
step4: an overlayroot.local.conf => /etc/overlayroot.local.conf exists|echo 'overlayroot="disabled"' > $fs/etc/overlayroot.local.conf
# The image's record, and which copy of the initramfs the checks above read: the firmware's
initramfs: one byte of the boot partition's initramfs changed => kernel_2712.img and initramfs_2712 are not the ones|change_byte $fs/boot/firmware/initramfs_2712
initramfs: one byte of the boot partition's kernel changed => kernel_2712.img and initramfs_2712 are not the ones|change_byte $fs/boot/firmware/kernel_2712.img
initramfs: the record of the boot files gone => no /usr/share/tinnox/image/boot.sha256|rm $fs/usr/share/tinnox/image/boot.sha256
initramfs: a root copy that differs => /boot/firmware/initramfs_2712 is not /boot/initrd.img-|change_byte $fs/boot/initrd.img-*
initramfs: no root copy and no record of its removal => /usr/share/tinnox/image/removed-paths does not name /boot/initrd.img-|rm $fs/boot/initrd.img-*
initramfs: no overlayroot script, with no root copy => the initramfs has no overlayroot script|hide_in_initramfs scripts/init-bottom/overlayroot && drop_root_initramfs
test: initramfs: no root copy, its removal recorded => only the field build may be without the root's copy|drop_root_initramfs
EXPECT-PASS: no root copy of the initramfs, its removal recorded|drop_root_initramfs
# The journal
step4: the journal not trimmed => tinnox-journal-trim.service is not enabled|rm $fs/etc/systemd/system/sysinit.target.wants/tinnox-journal-trim.service
step4: the journal's cap raised in /etc => another journald configuration changes the journal's storage, caps, level or sync interval: /etc/systemd/journald.conf.d/90-cap.conf|mkdir -p $fs/etc/systemd/journald.conf.d && printf '[Journal]\nSystemMaxUse=4G\n' > $fs/etc/systemd/journald.conf.d/90-cap.conf
step4: no /data/log/journal => /data/log/journal is missing or not the systemd-journal group's|rm -r $fs/data/log/journal
step4: /data/log/journal root's group's => /data/log/journal is missing or not the systemd-journal group's|chgrp 0 $fs/data/log/journal
FAULTS
  local line
  # shellcheck disable=SC2016 # as above
  for line in Storage=auto SystemMaxUse=64M SystemKeepFree=256M RuntimeMaxUse=32M MaxLevelStore=info SyncIntervalSec=1min; do
    printf 'step4: the journal without %s => the journal'\''s configuration lacks %s|sed -i "/^%s$/d" $fs/usr/lib/systemd/journald.conf.d/50-tinnox-journal.conf\n' "$line" "$line" "$line"
  done
  # The commands the two scripts of the initramfs take from busybox (sha256sum has its line above).
  # shellcheck disable=SC2016 # as above
  for line in grep:overlayroot head:overlayroot tr:tinnox-machine-id cut:tinnox-machine-id; do
    printf 'step4: an initramfs without %s => the initramfs has no %s (%s needs it)|hide_in_initramfs usr/bin/%s\n' "${line%:*}" "${line%:*}" "${line#*:}" "${line%:*}"
  done
  # An empty file that hides ours of the same name, in each folder systemd reads before /usr/lib.
  # shellcheck disable=SC2016 # as above
  for line in etc run usr/local/lib; do
    printf 'step4: the panic setting hidden from /%s => /%s/sysctl.d/50-tinnox-panic.conf hides|mkdir -p $fs/%s/sysctl.d && : > $fs/%s/sysctl.d/50-tinnox-panic.conf\n' "$line" "$line" "$line" "$line"
    printf 'step4: the hardware watchdog hidden from /%s => /%s/systemd/system.conf.d/50-tinnox-watchdog.conf hides|mkdir -p $fs/%s/systemd/system.conf.d && : > $fs/%s/systemd/system.conf.d/50-tinnox-watchdog.conf\n' "$line" "$line" "$line" "$line"
  done
  # A link in the place of each settings file, of each folder of them and of a folder on the way: the
  # setting it leads to would count in the image, and nothing here could read it.
  # shellcheck disable=SC2016 # as above
  for line in etc/sysctl.conf etc/sysctl.d/90-x.conf usr/local/lib/sysctl.d etc/modprobe.d/x.conf run/credstore usr/lib/credstore.encrypted \
    run/udev/rules.d etc/NetworkManager/NetworkManager.conf usr/lib/NetworkManager/conf.d/90-x.conf etc/systemd/system.conf run/systemd/system.conf.d \
    etc/systemd/logind.conf usr/lib/systemd/logind.conf.d/90-x.conf etc/systemd/journald.conf etc/systemd/journald.conf.d/50-tinnox-journal.conf \
    usr/lib/systemd/system/NetworkManager.service.d/90-x.conf run/systemd/system/NetworkManager.service.d \
    usr/local usr/local/lib run/udev run/NetworkManager usr/local/lib/systemd; do
    printf 'step4: a link in the place of /%s => a settings file is a link, which the checks do not follow: /%s|mkdir -p $fs/%s && rm -rf $fs/%s && ln -s /usr/share/tinnox/x $fs/%s\n' "$line" "$line" "${line%/*}" "$line" "$line"
  done
  # The watchdog's other settings, and systemd's main file in each folder it may be in.
  # shellcheck disable=SC2016 # as above
  for line in RebootWatchdogSec=0 ShutdownWatchdogSec=0 KExecWatchdogSec=1 RuntimeWatchdogPreSec=10s RuntimeWatchdogPreGovernor=panic WatchdogDevice=/dev/null; do
    printf 'step4: %s in another file => something else sets the hardware watchdog: /usr/lib/systemd/system.conf.d/90-w.conf|printf "[Manager]\\n%s\\n" > $fs/usr/lib/systemd/system.conf.d/90-w.conf\n' "$line" "$line"
  done
  # shellcheck disable=SC2016 # as above
  for line in etc run usr/local/lib usr/lib; do
    printf 'step4: the hardware watchdog off, in /%s/systemd/system.conf => something else sets the hardware watchdog: /%s/systemd/system.conf|mkdir -p $fs/%s/systemd && printf "[Manager]\\nRuntimeWatchdogSec=0\\n" >> $fs/%s/systemd/system.conf\n' "$line" "$line" "$line" "$line"
  done
  # Any piece switched off on the field build; the kiosk's lockdown has its line above.
  for line in overlay bootro watchdog firewall sandbox; do
    printf 'step4: the field build with hardening_%s n => hardening_%s is not y|echo "export IGconf_tinnox_hardening_%s=n" > /w/env\n' "$line" "$line" "$line"
  done
  cat << 'FAULTS'
# The hardware watchdog
step4: no hardware watchdog => the hardware watchdog is not RuntimeWatchdogSec=15s|sed -i '/^RuntimeWatchdogSec=15s$/d' $fs/usr/lib/systemd/system.conf.d/50-tinnox-watchdog.conf
step4: the hardware watchdog off, from /etc => something else sets the hardware watchdog: /etc/systemd/system.conf.d/90-watchdog.conf|mkdir -p $fs/etc/systemd/system.conf.d && printf '[Manager]\nRuntimeWatchdogSec=0\n' > $fs/etc/systemd/system.conf.d/90-watchdog.conf
step4: the hardware watchdog off, from /run => something else sets the hardware watchdog: /run/systemd/system.conf.d/90-watchdog.conf|mkdir -p $fs/run/systemd/system.conf.d && printf '[Manager]\nRuntimeWatchdogSec=0\n' > $fs/run/systemd/system.conf.d/90-watchdog.conf
step4: the hardware watchdog off, from /usr/local/lib => something else sets the hardware watchdog: /usr/local/lib/systemd/system.conf.d/90-watchdog.conf|mkdir -p $fs/usr/local/lib/systemd/system.conf.d && printf '[Manager]\nRuntimeWatchdogSec=0\n' > $fs/usr/local/lib/systemd/system.conf.d/90-watchdog.conf
step4: the hardware watchdog hidden by a link to nothing => /etc/systemd/system.conf.d/50-tinnox-watchdog.conf hides|mkdir -p $fs/etc/systemd/system.conf.d && ln -s /nowhere $fs/etc/systemd/system.conf.d/50-tinnox-watchdog.conf
step4: a restart that hangs not ended by the hardware => the hardware watchdog is not RuntimeWatchdogSec=15s and RebootWatchdogSec=2min alone|sed -i '/^RebootWatchdogSec=2min$/d' $fs/usr/lib/systemd/system.conf.d/50-tinnox-watchdog.conf
step4: the hardware watchdog off, on a later line of our file => the hardware watchdog is not RuntimeWatchdogSec=15s and RebootWatchdogSec=2min alone|echo 'RuntimeWatchdogSec=0' >> $fs/usr/lib/systemd/system.conf.d/50-tinnox-watchdog.conf
step4: the hardware watchdog off, behind a comment and a carriage return => the hardware watchdog is not RuntimeWatchdogSec=15s and RebootWatchdogSec=2min alone|printf '# x\rRuntimeWatchdogSec=0\n' >> $fs/usr/lib/systemd/system.conf.d/50-tinnox-watchdog.conf
step4: the hardware watchdog off, with spaces before the = => something else sets the hardware watchdog: /etc/systemd/system.conf.d/90-w.conf|mkdir -p $fs/etc/systemd/system.conf.d && printf '[Manager]\nRuntimeWatchdogSec = 0\n' > $fs/etc/systemd/system.conf.d/90-w.conf
step4: the hardware watchdog off, its value on the next line => something else sets the hardware watchdog: /etc/systemd/system.conf.d/90-w.conf|mkdir -p $fs/etc/systemd/system.conf.d && printf '[Manager]\nRuntimeWatchdogSec\\\n=0\n' > $fs/etc/systemd/system.conf.d/90-w.conf
# The firewall
step4: the loaded rules not the reviewed file => /etc/nftables.conf is not the TINNOX rule set|echo '# x' >> $fs/etc/nftables.conf
step4: the firewall not enabled => nftables.service is not enabled|rm $fs/etc/systemd/system/sysinit.target.wants/nftables.service
step4: the firewall lets everything in => > type filter hook input priority filter; policy accept;|sed -i 's/hook input priority filter; policy drop;/hook input priority filter; policy accept;/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
step4: one more rule in the firewall's file => > tcp dport 22 accept|sed -i 's/^\t\tiif lo accept$/&\n\t\ttcp dport 22 accept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
step4: every ICMPv6 message let in => > meta l4proto ipv6-icmp accept|sed -i 's/^\t\ticmp type echo-request accept$/&\n\t\tmeta l4proto ipv6-icmp accept/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
step4: ICMP redirects not dropped => < icmp type redirect drop|sed -i '/^\t\ticmp type redirect drop$/d' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
step4: multicast listener queries not let in => < icmpv6 type mld-listener-query|sed -i '/^\t\ticmpv6 type mld-listener-query /d' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
step4: a rule nft does not read (a carriage return at its end) => nft does not accept /etc/nftables.conf|sed -i 's/^\t\tiif lo accept$/&\r/' $fs/etc/nftables.conf $fs/usr/share/tinnox/nftables.conf
step4: a firewall addition on the field build => the firewall has added rules: /etc/tinnox/nftables.d/90-more.nft|mkdir -p $fs/etc/tinnox/nftables.d && echo 'add rule inet tinnox input tcp dport 22 accept' > $fs/etc/tinnox/nftables.d/90-more.nft
step4: the sets' unit runs a second command => > ExecStartPost=/bin/true|sed -i 's|^ExecStart=.*|&\nExecStartPost=/bin/true|' $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
step4: the sets' unit may load modules => < ProtectKernelModules=yes|sed -i '/^ProtectKernelModules=yes$/d' $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
step4: the sets' unit may make any system call => < SystemCallFilter=@system-service|sed -i '/^SystemCallFilter=/d' $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
step4: the sets' unit's sandbox set back on a later line => > RestrictNamespaces = no|sed -i 's/^RestrictNamespaces=yes$/&\nRestrictNamespaces = no/' $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
step4: a line of the sets' unit in the wrong section => > PartOf=nftables.service|sed -i -e '/^PartOf=/d' -e 's/^\[Service\]$/&\nPartOf=nftables.service/' $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
step4: a drop-in for a prefix of the sets' unit's name => systemd would read another file for tinnox-firewall-sets.service: /usr/lib/systemd/system/tinnox-firewall-.service.d|mkdir -p $fs/usr/lib/systemd/system/tinnox-firewall-.service.d && printf '[Service]\nSystemCallFilter=\n' > $fs/usr/lib/systemd/system/tinnox-firewall-.service.d/x.conf
step4: a drop-in for the sets' unit in /run => systemd would read another file for tinnox-firewall-sets.service: /run/systemd/system/tinnox-firewall-sets.service.d|mkdir -p $fs/run/systemd/system/tinnox-firewall-sets.service.d && printf '[Service]\nSystemCallFilter=\n' > $fs/run/systemd/system/tinnox-firewall-sets.service.d/x.conf
step4: another name for the sets' unit => systemd would read another file for tinnox-firewall-sets.service: /etc/systemd/system/x.service|ln -s /usr/lib/systemd/system/tinnox-firewall-sets.service $fs/etc/systemd/system/x.service
step4: the sets' unit a link to another file => systemd would read another file for tinnox-firewall-sets.service: /usr/lib/systemd/system/tinnox-firewall-sets.service|mv $fs/usr/lib/systemd/system/tinnox-firewall-sets.service $fs/usr/lib/systemd/system/x.service && ln -s x.service $fs/usr/lib/systemd/system/tinnox-firewall-sets.service
step4: a drop-in for every TINNOX unit opens the sets' unit => systemd would read another file for tinnox-wifi-backstop.service: /usr/lib/systemd/system/tinnox-.service.d|mkdir -p $fs/usr/lib/systemd/system/tinnox-.service.d && printf '[Service]\nSystemCallFilter=\n' > $fs/usr/lib/systemd/system/tinnox-.service.d/x.conf
step4: a drop-in for every service of the image => systemd would read another file for tinnox-wifi-backstop.service: /etc/systemd/system/service.d|mkdir -p $fs/etc/systemd/system/service.d && printf '[Service]\nSystemCallFilter=\n' > $fs/etc/systemd/system/service.d/x.conf
step4: another name for the Wi-Fi backstop's unit => systemd would read another file for tinnox-wifi-backstop.service: /usr/lib/systemd/system/tinnox-wifi-backstop.service /usr/lib/systemd/system/x.service|ln -s tinnox-wifi-backstop.service $fs/usr/lib/systemd/system/x.service
step4: the Wi-Fi backstop's drop-in folder a link => systemd would read another file for tinnox-wifi-backstop.service: /etc/systemd/system.control/tinnox-wifi-backstop.service.d|mkdir -p $fs/etc/systemd/system.control && ln -s /usr/share/tinnox $fs/etc/systemd/system.control/tinnox-wifi-backstop.service.d
step4: the sets' program reads /etc/resolv.conf => firewall-sets names other files than ip, nft and NetworkManager's two resolver files in /run: "/etc/resolv.conf"|sed -i 's|^RESOLVER_FILES = (|&"/etc/resolv.conf", |' $fs/usr/libexec/tinnox/firewall-sets && grep -q '^RESOLVER_FILES = ("/etc/resolv.conf", ' $fs/usr/libexec/tinnox/firewall-sets
step4: the sets' program falls back to /etc/resolv.conf => "/usr/sbin:/usr/bin" '/etc/resolv.conf'|sed -i "s|^    for path in RESOLVER_FILES:\$|    for path in RESOLVER_FILES if os.path.exists(RESOLVER_FILES[0]) else ('/etc/resolv.conf',):|" $fs/usr/libexec/tinnox/firewall-sets && grep -q "else ('/etc/resolv.conf',):" $fs/usr/libexec/tinnox/firewall-sets
step4: the sets' program reads another resolver file in /run => "/run/systemd/resolve/resolv.conf"|sed -i 's|^RESOLVER_FILES = (|&"/run/systemd/resolve/resolv.conf", |' $fs/usr/libexec/tinnox/firewall-sets && grep -q '^RESOLVER_FILES = ("/run/systemd/' $fs/usr/libexec/tinnox/firewall-sets
step4: the sets' program does not read NetworkManager's file => firewall-sets names other files than ip, nft and NetworkManager's two resolver files in /run: "/run/NetworkManager/no-stub-resolv.conf" "/usr/sbin/ip"|sed -i '/^RESOLVER_FILES = /s|"/run/NetworkManager/resolv.conf", ||' $fs/usr/libexec/tinnox/firewall-sets && grep -qx 'RESOLVER_FILES = ("/run/NetworkManager/no-stub-resolv.conf")' $fs/usr/libexec/tinnox/firewall-sets
step4: no ip for the sets' program => no /usr/sbin/ip for firewall-sets|rm $fs/usr/sbin/ip
# The kiosk's sandbox, and its policy
step4: the browser without NoNewPrivileges => tinnox-browser.service is not sandboxed|sed -i '/^NoNewPrivileges=yes$/d' $fs/usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-sandbox.conf
step4: the compositor without NoNewPrivileges => tinnox-compositor.service is not sandboxed|sed -i '/^NoNewPrivileges=yes$/d' $fs/usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-sandbox.conf
step4: the kiosk's service manager without NoNewPrivileges => field build: user@|sed -i '/^NoNewPrivileges=yes$/d' $fs/usr/lib/systemd/system/user@$(awk -F: '$1 == "kiosk" { print $3 }' $fs/etc/passwd).service.d/50-tinnox-sandbox.conf
step4: the browser's kernel tunables open => tinnox-browser.service is not sandboxed as reviewed|sed -i '/^ProtectKernelTunables=yes$/d' $fs/usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-sandbox.conf
step4: the browser's sandbox set back on a later line => tinnox-browser.service is not sandboxed as reviewed|echo 'ProtectControlGroups=no' >> $fs/usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-sandbox.conf
step4: the compositor may make setuid files => tinnox-compositor.service is not sandboxed as reviewed|sed -i '/^RestrictSUIDSGID=yes$/d' $fs/usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-sandbox.conf
step4: the kiosk's service manager may make setuid files => .service is not sandboxed as reviewed: [Service] NoNewPrivileges=yes |sed -i '/^RestrictSUIDSGID=yes$/d' $fs/usr/lib/systemd/system/user@$(awk -F: '$1 == "kiosk" { print $3 }' $fs/etc/passwd).service.d/50-tinnox-sandbox.conf
step4: a later drop-in opens the browser's sandbox => another file sets the sandbox of tinnox-browser.service: /usr/lib/systemd/system/tinnox-browser.service.d/90-x.conf|printf '[Service]\nNoNewPrivileges=no\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/90-x.conf
step4: a later drop-in opens the compositor's sandbox, its value on the next line => another file sets the sandbox of tinnox-compositor.service: /usr/lib/systemd/system/tinnox-compositor.service.d/90-x.conf|printf '[Service]\nRestrictSUIDSGID\\\n=no\n' > $fs/usr/lib/systemd/system/tinnox-compositor.service.d/90-x.conf
step4: a drop-in for every TINNOX unit opens the kernel's log => another file sets the sandbox of tinnox-browser.service: /usr/lib/systemd/system/tinnox-.service.d/90-x.conf|mkdir -p $fs/usr/lib/systemd/system/tinnox-.service.d && printf '[Service]\nProtectKernelLogs=no\n' > $fs/usr/lib/systemd/system/tinnox-.service.d/90-x.conf
step4: a kernel setting the browser may write again => another file sets the sandbox of tinnox-browser.service: /usr/lib/systemd/system/tinnox-browser.service.d/90-x.conf|printf '[Service]\nReadWritePaths=/proc/sys/kernel\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/90-x.conf
step4: a kernel setting the browser may write again, by the old name => another file sets the sandbox of tinnox-browser.service: /usr/lib/systemd/system/tinnox-browser.service.d/90-x.conf|printf '[Service]\nReadWriteDirectories=/proc/sys/kernel\n' > $fs/usr/lib/systemd/system/tinnox-browser.service.d/90-x.conf
step4: a sandbox line in the browser's unit itself => another file sets the sandbox of tinnox-browser.service: /usr/lib/systemd/system/tinnox-browser.service|echo 'NoNewPrivileges=no' >> $fs/usr/lib/systemd/system/tinnox-browser.service
step4: the browser's sandbox hidden by a drop-in for every TINNOX unit => two drop-ins of tinnox-browser.service have one name, and one hides the other: 50-tinnox-sandbox.conf|mkdir -p $fs/etc/systemd/system/tinnox-.service.d && : > $fs/etc/systemd/system/tinnox-.service.d/50-tinnox-sandbox.conf
step4: the compositor's sandbox hidden by an empty file => two drop-ins of tinnox-compositor.service have one name, and one hides the other: 50-tinnox-sandbox.conf|mkdir -p $fs/run/systemd/system/tinnox-compositor.service.d && : > $fs/run/systemd/system/tinnox-compositor.service.d/50-tinnox-sandbox.conf
step4: Safe Browsing asks Google => Chromium's policy is not as required|sed -i 's/"SafeBrowsingProtectionLevel": 0/"SafeBrowsingProtectionLevel": 1/' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
# The field build's surface
step4: an SSH server => an SSH server is installed|install -m 0755 /dev/null $fs/usr/sbin/sshd
step4: an mDNS responder => an mDNS responder is installed|install -m 0755 /dev/null $fs/usr/sbin/avahi-daemon
step4: a resolver that listens => /usr/lib/systemd/systemd-resolved is installed: a program that listens on the network|install -m 0755 /dev/null $fs/usr/lib/systemd/systemd-resolved
step4: a login prompt started at boot => a login prompt is enabled: /etc/systemd/system/getty.target.wants/getty@tty2.service|mkdir -p $fs/etc/systemd/system/getty.target.wants && ln -s /usr/lib/systemd/system/getty@.service $fs/etc/systemd/system/getty.target.wants/getty@tty2.service
step4: the login prompts not masked => getty@.service is not masked|rm $fs/etc/systemd/system/getty@.service
step4: the login prompts on demand not masked => autovt@.service is not masked|rm $fs/etc/systemd/system/autovt@.service
step4: the serial console's login prompt not masked => serial-getty@.service is not masked|rm $fs/etc/systemd/system/serial-getty@.service
step4: a socket unit with a port => a socket unit listens on the network: /usr/lib/systemd/system/other-thing.socket|printf '[Socket]\nListenStream=8080\n' > $fs/usr/lib/systemd/system/other-thing.socket
step4: a unit nobody listed enabled => a unit not on the field build's list is enabled: timers.target.wants/apt-daily.timer|ln -s /usr/lib/systemd/system/apt-daily.timer $fs/etc/systemd/system/timers.target.wants/apt-daily.timer
# The kernel command line, beside the lines named cmdline: above
step4: panic=0 on the command line => the kernel command line has 'panic=0', which is not on the list|sed -i 's/ panic=10/ panic=0/' $fs/boot/firmware/cmdline.txt
step4: a shell in the initramfs, on the command line => the kernel command line has 'break=init', which is not on the list|sed -i '1s/$/ break=init/' $fs/boot/firmware/cmdline.txt
step4: single-user mode on the command line => the kernel command line has 'single', which is not on the list|sed -i '1s/$/ single/' $fs/boot/firmware/cmdline.txt
step4: another init for the initramfs => the kernel command line has 'rdinit=/bin/sh', which is not on the list|sed -i '1s/$/ rdinit=\/bin\/sh/' $fs/boot/firmware/cmdline.txt
step4: the rescue target on the command line => the kernel command line has 'systemd.unit=rescue.target', which is not on the list|sed -i '1s/$/ systemd.unit=rescue.target/' $fs/boot/firmware/cmdline.txt
step4: a root that is no partition's id => the kernel command line has 'root=PARTUUID=zzzzzzzz-02'|sed -i 's/ root=PARTUUID=[0-9a-f]*-02/ root=PARTUUID=zzzzzzzz-02/' $fs/boot/firmware/cmdline.txt && grep -q ' root=PARTUUID=zzzzzzzz-02 ' $fs/boot/firmware/cmdline.txt
step4: rootwait twice => the kernel command line has 'rootwait' 2 times, not once|sed -i '1s/$/ rootwait/' $fs/boot/firmware/cmdline.txt
# Step 4 on the test build: SSH's host keys, the firewall's two holes, and a piece switched off but
# still installed (only a test image may be built with one off)
test: step4: the host keys not on /data => the SSH host keys are not kept on /data|sed -i '/^HostKey /d' $fs/etc/ssh/sshd_config.d/02-tinnox-hostkeys.conf
test: step4: the host keys' unit not enabled => tinnox-ssh-hostkeys.service is not enabled|rm $fs/etc/systemd/system/multi-user.target.wants/tinnox-ssh-hostkeys.service
test: step4: no SSH through the firewall => the test build's firewall additions are not SSH and mDNS alone|sed -i '/tcp dport 22 accept$/d' $fs/etc/tinnox/nftables.d/test.nft
test: step4: one more hole in the firewall => the test build's firewall additions are not SSH and mDNS alone|echo 'add rule inet tinnox input tcp dport 8080 accept' >> $fs/etc/tinnox/nftables.d/test.nft
test: step4: another file of firewall rules => the test build's firewall additions are not test.nft alone|echo 'add rule inet tinnox input tcp dport 8080 accept' > $fs/etc/tinnox/nftables.d/zz.nft
test: step4: the watchdog switched off, its file there => the watchdog is switched off but its configuration is installed|echo 'export IGconf_tinnox_hardening_watchdog=n' > /w/env
test: step4: the firewall switched off, its sets' unit there => the firewall is switched off but tinnox-firewall-sets is installed|echo 'export IGconf_tinnox_hardening_firewall=n' > /w/env
test: step4: the sandbox switched off, its drop-ins there => the sandbox is switched off but tinnox-browser.service still has it|echo 'export IGconf_tinnox_hardening_sandbox=n' > /w/env
test: step4: the browser's sandbox hidden by an empty file => two drop-ins of tinnox-browser.service have one name, and one hides the other: 50-tinnox-sandbox.conf|mkdir -p $fs/etc/systemd/system/tinnox-browser.service.d && : > $fs/etc/systemd/system/tinnox-browser.service.d/50-tinnox-sandbox.conf
test: step4: the lockdown switched off, its mask there => hardening_kiosk_lockdown is n but user@|echo 'export IGconf_tinnox_hardening_kiosk_lockdown=n' > /w/env
# The other checks of postbuild10-check-variant that had no fault, in the guard's order, and two of
# preimage90-check-cmdline: with these, every line of the two that can refuse has refused a fault. No
# password and no login by itself; nothing that updates the bootloader or installs packages by itself
access: root with a password => the account root has a usable password|sed -i 's/^root:[^:]*:/root:$y$planted:/' $fs/etc/shadow && grep -q '^root:\$y' $fs/etc/shadow
access: the device user with a password => the account tinnox has a usable password|sed -i 's/^tinnox:[^:]*:/tinnox:$y$planted:/' $fs/etc/shadow && grep -q '^tinnox:\$y' $fs/etc/shadow
access: a login prompt that logs in by itself => a getty unit or drop-in under /etc/systemd/system logs in automatically|mkdir -p $fs/etc/systemd/system/getty@tty1.service.d && printf '[Service]\nExecStart=\nExecStart=-/sbin/agetty --autologin tinnox %%I\n' > $fs/etc/systemd/system/getty@tty1.service.d/a.conf
access: a login prompt that logs in by itself, from /usr/lib => a getty unit or drop-in under /usr/lib/systemd/system logs in automatically|printf '[Service]\nExecStart=-/sbin/agetty --autologin tinnox %%I\n' > $fs/usr/lib/systemd/system/my-getty.service
eeprom: rpi-image-gen's updater switched on => bootloader update switch (rpisec.eepromupd) is not n|echo 'export IGconf_rpisec_eepromupd=y' > /w/env
eeprom: the updater's unit not masked => rpi-eeprom-update.service is not masked|rm $fs/etc/systemd/system/rpi-eeprom-update.service
eeprom: the updater's unit wanted at boot => rpi-eeprom-update.service is enabled: /etc/systemd/system/multi-user.target.wants/rpi-eeprom-update.service|ln -s /usr/lib/systemd/system/rpi-eeprom-update.service $fs/etc/systemd/system/multi-user.target.wants/rpi-eeprom-update.service
eeprom: a unit that runs the updater => something runs an EEPROM tool by itself|printf '[Service]\nExecStart=/usr/bin/rpi-eeprom-update -a\n' > $fs/usr/lib/systemd/system/zz.service
packages: unattended-upgrade installed => /usr/bin/unattended-upgrade is installed|touch $fs/usr/bin/unattended-upgrade
packages: PackageKit installed => /usr/libexec/packagekitd is installed|touch $fs/usr/libexec/packagekitd
packages: a cron job that upgrades => something installs packages by itself: /etc/cron.d/upgrade|mkdir -p $fs/etc/cron.d && echo '0 3 * * * root apt-get -y upgrade' > $fs/etc/cron.d/upgrade
eeprom: an update staged on the boot partition => a bootloader update is staged on the boot partition: /boot/firmware/pieeprom.upd|touch $fs/boot/firmware/pieeprom.upd
eeprom: a recovery program on the boot partition => a bootloader update is staged on the boot partition: /boot/firmware/RECOVERY.BIN|touch $fs/boot/firmware/RECOVERY.BIN
eeprom: a USB controller's update on the boot partition => a bootloader update is staged on the boot partition: /boot/firmware/vl805.bin|touch $fs/boot/firmware/vl805.bin
# The kiosk session (README.md section 14): its user, its units, logind, the terminals, the address,
# and the directories on /data
session: no kiosk user => no kiosk user|sed -i '/^kiosk:/d' $fs/etc/passwd
session: the kiosk user with a shell => the kiosk user's home or shell is not|sed -i '/^kiosk:/s|/usr/sbin/nologin|/bin/bash|' $fs/etc/passwd && grep -q '^kiosk:.*bash' $fs/etc/passwd
session: the kiosk user with a password => the kiosk user has a usable password|sed -i 's/^kiosk:[^:]*:/kiosk:$y$planted:/' $fs/etc/shadow && grep -q '^kiosk:\$y' $fs/etc/shadow
session: the kiosk user with an SSH directory => the kiosk user has an .ssh directory|mkdir $fs/data/kiosk/.ssh
session: the compositor not enabled => tinnox-compositor.service is not enabled|rm $fs/etc/systemd/system/graphical.target.wants/tinnox-compositor.service
session: the compositor without the browser => tinnox-compositor.service does not pull in tinnox-browser.service|sed -i '/^Wants=tinnox-browser.service/d' $fs/usr/lib/systemd/system/tinnox-compositor.service
session: login prompts on demand => logind may start login prompts on other virtual terminals|sed -i 's/^NAutoVTs=0$/NAutoVTs=6/' $fs/usr/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf
session: a login prompt in reserve => logind may start login prompts on other virtual terminals|sed -i '/^ReserveVT=0$/d' $fs/usr/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf
session: the power button neither poweroff nor ignore => power_button is 'reboot', not poweroff or ignore|echo 'export IGconf_tinnox_power_button=reboot' > /w/env
session: the power button switches a field device off => the board's power button must not power a field device off|echo 'export IGconf_tinnox_power_button=poweroff' > /w/env
session: logind's drop-in hidden from /etc => /etc/systemd/logind.conf.d/50-tinnox-kiosk.conf hides|mkdir -p $fs/etc/systemd/logind.conf.d && : > $fs/etc/systemd/logind.conf.d/50-tinnox-kiosk.conf
session: logind's drop-in hidden from /run => /run/systemd/logind.conf.d/50-tinnox-kiosk.conf hides|mkdir -p $fs/run/systemd/logind.conf.d && : > $fs/run/systemd/logind.conf.d/50-tinnox-kiosk.conf
session: logind's drop-in hidden from /usr/local => /usr/local/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf hides|mkdir -p $fs/usr/local/lib/systemd/logind.conf.d && : > $fs/usr/local/lib/systemd/logind.conf.d/50-tinnox-kiosk.conf
session: logind's drop-in hidden by a link to nothing => a settings file is a link, which the checks do not follow: /etc/systemd/logind.conf.d/50-tinnox-kiosk.conf|mkdir -p $fs/etc/systemd/logind.conf.d && ln -s /nowhere $fs/etc/systemd/logind.conf.d/50-tinnox-kiosk.conf
session: Ctrl+Alt+Del not masked => ctrl-alt-del.target is not masked|rm $fs/etc/systemd/system/ctrl-alt-del.target
session: seven presses of Ctrl+Alt+Del restart => seven presses of Ctrl+Alt+Del would restart the device|sed -i '/^CtrlAltDelBurstAction=/d' $fs/usr/lib/systemd/system.conf.d/50-tinnox-kiosk.conf
session: seven presses of Ctrl+Alt+Del restart, by another drop-in => another systemd configuration sets CtrlAltDelBurstAction|printf '[Manager]\nCtrlAltDelBurstAction=reboot-force\n' > $fs/usr/lib/systemd/system.conf.d/90-x.conf
session: seven presses of Ctrl+Alt+Del restart, from /run => another systemd configuration sets CtrlAltDelBurstAction: /run/systemd/system.conf.d/90-x.conf|mkdir -p $fs/run/systemd/system.conf.d && printf '[Manager]\nCtrlAltDelBurstAction=reboot-force\n' > $fs/run/systemd/system.conf.d/90-x.conf
session: seven presses of Ctrl+Alt+Del restart, from /usr/local => another systemd configuration sets CtrlAltDelBurstAction: /usr/local/lib/systemd/system.conf.d/90-x.conf|mkdir -p $fs/usr/local/lib/systemd/system.conf.d && printf '[Manager]\nCtrlAltDelBurstAction=reboot-force\n' > $fs/usr/local/lib/systemd/system.conf.d/90-x.conf
session: Ctrl+Alt+Del's drop-in hidden from /etc => /etc/systemd/system.conf.d/50-tinnox-kiosk.conf hides|mkdir -p $fs/etc/systemd/system.conf.d && : > $fs/etc/systemd/system.conf.d/50-tinnox-kiosk.conf
session: Ctrl+Alt+Del's drop-in hidden from /run => /run/systemd/system.conf.d/50-tinnox-kiosk.conf hides|mkdir -p $fs/run/systemd/system.conf.d && : > $fs/run/systemd/system.conf.d/50-tinnox-kiosk.conf
session: Ctrl+Alt+Del's drop-in hidden from /usr/local => /usr/local/lib/systemd/system.conf.d/50-tinnox-kiosk.conf hides|mkdir -p $fs/usr/local/lib/systemd/system.conf.d && : > $fs/usr/local/lib/systemd/system.conf.d/50-tinnox-kiosk.conf
session: tty1 not brought forward => tinnox-compositor.service does not bring tty1 forward|sed -i '/^ExecStartPre=-+\/usr\/bin\/chvt 1$/d' $fs/usr/lib/systemd/system/tinnox-compositor.service
session: no chvt => tinnox-compositor.service does not bring tty1 forward|rm $fs/usr/bin/chvt
session: labwc switches virtual terminals => labwc keeps the Ctrl+Alt+F1 to F12 virtual terminal switch|sed -i '/^XKB_DEFAULT_OPTIONS=/d' $fs/usr/share/tinnox/labwc/environment
session: another default target => the default target is not graphical.target|ln -sfn /usr/lib/systemd/system/multi-user.target $fs/etc/systemd/system/default.target
session: two player addresses => /data/tinnox/player.conf does not hold one valid TINNOX_PLAYER_URL|echo 'TINNOX_PLAYER_URL=http://127.0.0.1:7421/' >> $fs/data/tinnox/player.conf
session: a player address that is a flag => /data/tinnox/player.conf does not hold one valid TINNOX_PLAYER_URL|sed -i 's|^TINNOX_PLAYER_URL=.*|TINNOX_PLAYER_URL=--no-sandbox|' $fs/data/tinnox/player.conf
session: a player address on [::1] => /data/tinnox/player.conf does not hold one valid TINNOX_PLAYER_URL|sed -i 's|^TINNOX_PLAYER_URL=.*|TINNOX_PLAYER_URL=http://[::1]:7421/|' $fs/data/tinnox/player.conf && grep -qxF 'TINNOX_PLAYER_URL=http://[::1]:7421/' $fs/data/tinnox/player.conf
session: a player address without its port => /data/tinnox/player.conf does not hold one valid TINNOX_PLAYER_URL|sed -i 's|^TINNOX_PLAYER_URL=.*|TINNOX_PLAYER_URL=http://127.0.0.1/|' $fs/data/tinnox/player.conf && grep -qxF 'TINNOX_PLAYER_URL=http://127.0.0.1/' $fs/data/tinnox/player.conf
session: kiosk-browser still takes [::1] and no port => kiosk-browser's rule for the address is not the one the build checks|sed -i "s#^      '(https://.*'; then\$#      '(https://[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?|http://(127[.]0[.]0[.]1|[[]::1[]]))(:[0-9]{1,5})?(/[A-Za-z0-9._~%/-]*)?'; then#" $fs/usr/libexec/tinnox/kiosk-browser && grep -qF '|[[]::1[]]))(:[0-9]{1,5})?(/' $fs/usr/libexec/tinnox/kiosk-browser
session: the brake by the clock => kiosk-browser reads the clock|sed -i 's/^if \[ \$((\$(uptime_s) - last))/if [ $(($(date +%s) - last))/' $fs/usr/libexec/tinnox/kiosk-browser && grep -q '^if \[ \$((\$(date +%s) - last))' $fs/usr/libexec/tinnox/kiosk-browser
session: a boot's first start counted as quick => would count the first start after a boot as a quick one|sed -i 's/^last=-60$/last=0/' $fs/usr/libexec/tinnox/kiosk-browser && grep -qx 'last=0' $fs/usr/libexec/tinnox/kiosk-browser
session: the data directories made without the mount => tinnox-data-dirs.service lacks ExecStartPre=/usr/bin/mountpoint -q /data|sed -i '/^ExecStartPre=/d' $fs/usr/lib/systemd/system/tinnox-data-dirs.service
session: the data directories' unit not after the mount => tinnox-data-dirs.service lacks RequiresMountsFor=/data|sed -i '/^RequiresMountsFor=/d' $fs/usr/lib/systemd/system/tinnox-data-dirs.service
session: the data directories' unit makes nothing => tinnox-data-dirs.service lacks ExecStart=|sed -i 's|^ExecStart=.*|ExecStart=/bin/true|' $fs/usr/lib/systemd/system/tinnox-data-dirs.service
session: a directory on /data made by systemd-tmpfiles-setup => systemd-tmpfiles-setup would make something under /data|echo 'd /data/x 0755 root root -' > $fs/usr/lib/tmpfiles.d/zz.conf
session: a unit that requires the data directories => a unit requires tinnox-data-dirs.service|printf '[Unit]\nRequires=tinnox-data-dirs.service\n' > $fs/usr/lib/systemd/system/zz.service
session: the kiosk's directory open to others => /data/kiosk is not in the image as the kiosk user's, mode 0700|chmod 755 $fs/data/kiosk
# No key presses (14.8)
keys: key presses on a field build => kiosk_keys is y; the field build takes no key presses|echo 'export IGconf_tinnox_kiosk_keys=y' > /w/env
test: keys: key presses taken, the rule still there => kiosk_keys is y but the rule that ignores keyboards is there|echo 'export IGconf_tinnox_kiosk_keys=y' > /w/env
keys: the board's button excepted on a field build => excepts the board's power button|sed -i 's|^KERNEL=="event\*", TAG-=.*|DEVPATH=="/devices/platform/pwr_button/*", GOTO="tinnox_kiosk_no_keys_end"\n&|' $fs/usr/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules && grep -q pwr_button $fs/usr/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules
keys: keyboards not inhibited => is not exactly the rule that shuts keyboards off|sed -i '/ATTR{inhibited}/d' $fs/usr/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules
keys: the rule hidden from /etc => /etc/udev/rules.d/90-tinnox-kiosk-no-keys.rules hides the rule|mkdir -p $fs/etc/udev/rules.d && : > $fs/etc/udev/rules.d/90-tinnox-kiosk-no-keys.rules
keys: the rule hidden from /run => /run/udev/rules.d/90-tinnox-kiosk-no-keys.rules hides the rule|mkdir -p $fs/run/udev/rules.d && : > $fs/run/udev/rules.d/90-tinnox-kiosk-no-keys.rules
keys: the rule hidden from /usr/local => /usr/local/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules hides the rule|mkdir -p $fs/usr/local/lib/udev/rules.d && : > $fs/usr/local/lib/udev/rules.d/90-tinnox-kiosk-no-keys.rules
keys: the rule hidden by a link to nothing => a settings file is a link, which the checks do not follow: /etc/udev/rules.d/90-tinnox-kiosk-no-keys.rules|mkdir -p $fs/etc/udev/rules.d && ln -s /nowhere $fs/etc/udev/rules.d/90-tinnox-kiosk-no-keys.rules
keys: a later rule that takes keyboards back => another udev rule touches what shuts keyboards off|echo 'KERNEL=="event*", ENV{LIBINPUT_IGNORE_DEVICE}="0"' > $fs/usr/lib/udev/rules.d/99-x.rules
# Chromium's lines in the journal (17.10), what the browser's unit reads, and no pointer (14.9)
session: Chromium's D-Bus lines kept => tinnox-browser.service does not keep Chromium's D-Bus lines out of the journal|sed -i '/^LogFilterPatterns=~dbus\/bus/d' $fs/usr/lib/systemd/system/tinnox-browser.service
session: no PCRE2 library where the loader's packages put it => no libpcre2-8.so.0 in the image|mv $fs/usr/lib/aarch64-linux-gnu/libpcre2-8.so.0* $fs/usr/lib/
session: the browser's unit puts another policy directory over its own => tinnox-browser.service puts something over the file system it reads|sed -i 's|^\[Service\]$|&\nBindReadOnlyPaths=/usr/share/tinnox/web/policy:/etc/chromium/policies/managed|' $fs/usr/lib/systemd/system/tinnox-browser.service
pointer: a pointer wanted, the invisible one still there => kiosk_pointer is y but the invisible cursor theme is still set up|echo 'export IGconf_tinnox_kiosk_pointer=y' > /w/env
pointer: Chromium without the invisible theme => labwc or Chromium does not use the cursor theme tinnox-none|rm $fs/usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-no-pointer.conf
pointer: a theme that inherits => the cursor theme tinnox-none inherits another theme|echo 'Inherits=Adwaita' >> $fs/usr/share/tinnox/cursors/tinnox-none/index.theme
pointer: another image as the default => the cursor image of tinnox-none is not one transparent pixel|echo x >> $fs/usr/share/tinnox/cursors/tinnox-none/cursors/default
pointer: no text pointer => the cursor theme tinnox-none lacks text|rm $fs/usr/share/tinnox/cursors/tinnox-none/cursors/text
pointer: one more image => the cursor theme tinnox-none holds another image|echo x > $fs/usr/share/tinnox/cursors/tinnox-none/cursors/watch-2
pointer: a second theme in labwc's environment => labwc's environment sets XCURSOR_ more than once|echo 'XCURSOR_SIZE=24' >> $fs/usr/share/tinnox/labwc/environment
pointer: the browser's theme hidden from /etc => two drop-ins of tinnox-browser.service have one name, and one hides the other: 50-tinnox-no-pointer.conf|mkdir -p $fs/etc/systemd/system/tinnox-browser.service.d && : > $fs/etc/systemd/system/tinnox-browser.service.d/50-tinnox-no-pointer.conf
pointer: the browser's theme hidden from /run => two drop-ins of tinnox-browser.service have one name, and one hides the other: 50-tinnox-no-pointer.conf|mkdir -p $fs/run/systemd/system/tinnox-browser.service.d && : > $fs/run/systemd/system/tinnox-browser.service.d/50-tinnox-no-pointer.conf
pointer: the browser's theme hidden from /usr/local => two drop-ins of tinnox-browser.service have one name, and one hides the other: 50-tinnox-no-pointer.conf|mkdir -p $fs/usr/local/lib/systemd/system/tinnox-browser.service.d && : > $fs/usr/local/lib/systemd/system/tinnox-browser.service.d/50-tinnox-no-pointer.conf
pointer: another theme by a drop-in => another drop-in of the kiosk units sets XCURSOR_|printf '[Service]\nEnvironment=XCURSOR_THEME=Adwaita\n' > $fs/usr/lib/systemd/system/tinnox-compositor.service.d/90-x.conf
pointer: another theme by a drop-in in /run => another drop-in of the kiosk units sets XCURSOR_: /run/systemd/system/tinnox-browser.service.d/90-x.conf|mkdir -p $fs/run/systemd/system/tinnox-browser.service.d && printf '[Service]\nEnvironment=XCURSOR_THEME=Adwaita\n' > $fs/run/systemd/system/tinnox-browser.service.d/90-x.conf
# NetworkManager's retries and the Wi-Fi backstop (section 15)
network: a profile given up after four tries => does not keep every profile trying for ever|sed -i '/^autoconnect-retries-default=/d' $fs/usr/lib/NetworkManager/conf.d/50-tinnox-connect-forever.conf
network: the known profiles not read before the start => nm-known-profiles is not run before NetworkManager starts|chmod 644 $fs/usr/libexec/tinnox/nm-known-profiles
network: the retries set again => another NetworkManager configuration sets the retries|printf '[main]\nautoconnect-retries-default=4\n' > $fs/etc/NetworkManager/conf.d/90-x.conf
network: NetworkManager's retries hidden from /etc => /etc/NetworkManager/conf.d/50-tinnox-connect-forever.conf hides|mkdir -p $fs/etc/NetworkManager/conf.d && : > $fs/etc/NetworkManager/conf.d/50-tinnox-connect-forever.conf
network: NetworkManager's retries hidden from /run => /run/NetworkManager/conf.d/50-tinnox-connect-forever.conf hides|mkdir -p $fs/run/NetworkManager/conf.d && : > $fs/run/NetworkManager/conf.d/50-tinnox-connect-forever.conf
network: another drop-in starts something before NetworkManager => another drop-in of NetworkManager.service sets ExecStartPre=|printf '[Service]\nExecStartPre=\n' > $fs/usr/lib/systemd/system/NetworkManager.service.d/90-x.conf
network: the known profiles' drop-in hidden from /etc => /etc/systemd/system/NetworkManager.service.d/50-tinnox-known-profiles.conf hides|mkdir -p $fs/etc/systemd/system/NetworkManager.service.d && : > $fs/etc/systemd/system/NetworkManager.service.d/50-tinnox-known-profiles.conf
network: the known profiles' drop-in hidden from /run => /run/systemd/system/NetworkManager.service.d/50-tinnox-known-profiles.conf hides|mkdir -p $fs/run/systemd/system/NetworkManager.service.d && : > $fs/run/systemd/system/NetworkManager.service.d/50-tinnox-known-profiles.conf
network: the known profiles' drop-in hidden from /usr/local => /usr/local/lib/systemd/system/NetworkManager.service.d/50-tinnox-known-profiles.conf hides|mkdir -p $fs/usr/local/lib/systemd/system/NetworkManager.service.d && : > $fs/usr/local/lib/systemd/system/NetworkManager.service.d/50-tinnox-known-profiles.conf
network: the backstop not enabled => tinnox-wifi-backstop.service is not enabled, or its script is missing|rm $fs/etc/systemd/system/multi-user.target.wants/tinnox-wifi-backstop.service
# Who may use sudo and what network the field build knows; SSH on the test build; WPA3 on both
surface: a member of the sudo group => the sudo group has members|sed -i 's/^\(sudo:.*:\)$/\1tinnox/' $fs/etc/group && grep -q '^sudo:.*:tinnox$' $fs/etc/group
surface: a network profile => a network profile is installed|printf '[connection]\nid=x\n' > $fs/etc/NetworkManager/system-connections/site
surface: the driver's WPA3 off by modprobe => a modprobe configuration turns off the Wi-Fi driver's WPA3|echo 'options brcmfmac feature_disable=0x2282000' > $fs/etc/modprobe.d/x.conf
test: access: no SSH server => no SSH server|rm $fs/usr/sbin/sshd
test: access: SSH takes passwords => SSH is not key-only|sed -i 's/^PasswordAuthentication no$/PasswordAuthentication yes/' $fs/etc/ssh/sshd_config.d/01pubkey-only.conf
test: access: no SSH key => no authorised SSH key|: > $fs/home/tinnox/.ssh/authorized_keys
test: surface: WPA3 off with the switch on => tinnox.wifi_sae is y, but the kernel command line has|echo 'export IGconf_tinnox_wifi_sae=y' > /w/env
test: surface: WPA3 kept with the switch off => the kernel command line lacks brcmfmac.feature_disable=0x2282000|sed -i 's/ brcmfmac.feature_disable=0x2282000//' $fs/boot/firmware/cmdline.txt
# The other checks of postbuild20-check-supervisor and postbuild30-check-setup that had no fault, in
# the guards' order. A fault with `agree` changes a program of the image and what is on record of it, so
# that only a run of that program can refuse it. What still has none: a check that an earlier one always
# comes before (as "api_origin is ..." of the setup's, which the supervisor's checks refuse first), and one
# that judges the recipe's own files. First the files under /opt/tinnox, and Node
files: dpkg cannot be asked for Debian's Node => dpkg-query could not read the image's packages|rm $fs/usr/bin/dpkg-query
files: a library that Node needs gone => the image's Node does not run|rm $fs/usr/lib/aarch64-linux-gnu/libstdc++.so.6
files: a fetcher that does not parse => cannot parse /opt/tinnox/fetcher/fetcher.mjs|echo '}{' >> $fs/opt/tinnox/fetcher/fetcher.mjs
files: no image check handed in => no image-check.mjs in the app directory|rm $app/image-check.mjs
files: an image check that says nothing => the image check did not end with ok|echo 'process.exit(0)' > $app/image-check.mjs
files: /opt/tinnox for root only => /opt/tinnox is not root's with mode 0755|chmod 0700 $fs/opt/tinnox
files: BUILD-INFO readable by root only => not root's, not 0644 or 0755, or not a file or a directory: /opt/tinnox/BUILD-INFO|chmod 600 $fs/opt/tinnox/BUILD-INFO
files: one more file in /opt/tinnox => /opt/tinnox holds other things than|touch $fs/opt/tinnox/x
files: BUILD-INFO with another API origin => BUILD-INFO does not name the API origin|sed -i 's|^api_origin: .*|api_origin: https://example.com|' $fs/opt/tinnox/BUILD-INFO
files: BUILD-INFO without the launcher's hash => BUILD-INFO does not record the SHA-256 of launcher/launcher.mjs|sed -i '/ launcher\/launcher.mjs$/d' $fs/opt/tinnox/BUILD-INFO
files: a source map, with an image check that passes all => the factory release holds source maps|touch $fs/opt/tinnox/factory/bundle/assets/x.js.map && echo 'console.log("image-check: ok")' > $app/image-check.mjs
files: the player's page may connect elsewhere => Content-Security-Policy does not allow exactly 'self' and|repage_factory "connect-src 'self' https://app." "connect-src 'self' https://www."
files: the features not in their form, with an image check that passes all => is not one feature name a line, sorted, each ended by a line feed: the names are not sorted|for f in $fs/opt/tinnox/image-features $app/image-features; do printf 'fetcher-1\nweb-window-1\nweb-frame-1\n' > $f; done && echo 'console.log("image-check: ok")' > $app/image-check.mjs
files: an http file host in the factory release, with an image check that passes all => the factory release names no https file host|sed -i 's|https://|http://|' $fs/opt/tinnox/factory/supervisor/release-config.json && echo 'console.log("image-check: ok")' > $app/image-check.mjs
# The run of the fetcher, the launcher and the supervisor (smoke_run), in the order of what it asks
smoke: a fetcher that ends at its start => the fetcher did not start on Node|sed -i '1s|^|process.exit(1);|' $fs/opt/tinnox/fetcher/fetcher.mjs && agree fetcher/fetcher.mjs
smoke: the kiosk user's own group the fetcher's => the kiosk user can open the fetcher's socket|sed -i 's/^\(kiosk:[^:]*:[^:]*\):[^:]*:/\1:943:/' $fs/etc/passwd
smoke: an access list that lets the supervisor's user in => the supervisor's user can open the fetcher's socket without the fetcher's group|python3 -c 'import os, struct, sys; os.setxattr(sys.argv[1], "system.posix_acl_default", struct.pack("<I", 2) + b"".join(struct.pack("<HHI", *e) for e in ((1, 7, 2**32 - 1), (2, 7, 942), (4, 7, 2**32 - 1), (16, 7, 2**32 - 1), (32, 7, 2**32 - 1))))' $fs/tmp
smoke: a fetcher that keeps the token to itself => the fetcher did not relay as reviewed|sed -i '/out\["authorization"\] = token;/d' $fs/opt/tinnox/fetcher/fetcher.mjs && agree fetcher/fetcher.mjs
smoke: a fetcher that fails when it is stopped => the relaying fetcher did not stop cleanly on SIGTERM|echo 'process.prependListener("SIGTERM", () => process.exit(3));' >> $fs/opt/tinnox/fetcher/fetcher.mjs && agree fetcher/fetcher.mjs
smoke: a launcher that does not hand on the fetcher's socket => the supervisor did not route its updater through the fetcher|sed -i 's/^    TINNOX_SUPERVISOR_DATA_DIR: config.playerDir,$/&\n    TINNOX_SUPERVISOR_FETCHER_SOCKET: undefined,/' $fs/opt/tinnox/launcher/launcher.mjs && agree launcher/launcher.mjs
smoke: a launcher that does not say which key set it uses => the launcher or the supervisor did not log "event":"keyset_in_use"|sed -i 's/"keyset_in_use" :/"keyset_used" :/' $fs/opt/tinnox/launcher/launcher.mjs && agree launcher/launcher.mjs
smoke: a supervisor that keeps the whole partition free => the smoke run on Node|sed -i 's/^    TINNOX_SUPERVISOR_DATA_DIR: config.playerDir,$/&\n    TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES: "900000000000000",/' $fs/opt/tinnox/launcher/launcher.mjs && agree launcher/launcher.mjs
smoke: the trigger's program opens the request directory => did not make its web request directory with mode 0700|plant_touch 'chmod 0755 "${1%/*}" && : > "$1"'
smoke: the trigger's program changes the request => first web request is not the stop of its start|plant_touch 'echo x >> "${1%/*}/request" && : > "$1"'
smoke: the trigger's program does nothing => the supervisor did not touch the web window's trigger|plant_touch 'exit 0'
smoke: web-root refuses the supervisor's stop => web-root does not read the supervisor's own stop request|sed -i 's/tinnox-web-request 1/tinnox-web-request 2/' $fs/usr/libexec/tinnox/web-root && grep -q 'tinnox-web-request 2' $fs/usr/libexec/tinnox/web-root
smoke: a launcher that fails when it is stopped => the launcher did not stop cleanly on SIGTERM|echo 'process.prependListener("SIGTERM", () => process.exit(3));' >> $fs/opt/tinnox/launcher/launcher.mjs && agree launcher/launcher.mjs
smoke: a launcher that kills its child at once => the launcher's child did not stop cleanly|sed -i 's/^    running.handle.kill("SIGTERM");$/    running.handle.kill("SIGKILL");/' $fs/opt/tinnox/launcher/launcher.mjs && agree launcher/launcher.mjs
smoke: a launcher that does not say it stopped => the launcher did not log stopped|sed -i '/this.deps.log("stopped", { code });/d' $fs/opt/tinnox/launcher/launcher.mjs && agree launcher/launcher.mjs
smoke: a launcher that starts the supervisor on an empty directory each time => the state or the asset did not survive a restart|sed -i -e '1s|^|import { mkdirSync as emptyDirectory } from "node:fs";|' -e 's/^    TINNOX_SUPERVISOR_DATA_DIR: config.playerDir,$/    TINNOX_SUPERVISOR_DATA_DIR: ((d) => (emptyDirectory(d, { mode: 0o700 }), d))(config.playerDir + "\/x" + process.pid),/' $fs/opt/tinnox/launcher/launcher.mjs && agree launcher/launcher.mjs
smoke: a launcher that logs a failure and goes on => the launcher or the supervisor logged a failure|sed -i 's/^  log("launcher_started");$/&\n  log("launcher_failed");/' $fs/opt/tinnox/launcher/launcher.mjs && agree launcher/launcher.mjs
smoke: the unit's fetcher alone fails when it is stopped => the fetcher did not stop cleanly on SIGTERM|echo 'if (process.env.TINNOX_FETCHER_API_ORIGIN.startsWith("https:")) process.prependListener("SIGTERM", () => process.exit(3));' >> $fs/opt/tinnox/fetcher/fetcher.mjs && agree fetcher/fetcher.mjs
smoke: a fetcher that logs a failure and goes on => the fetcher logged a failure|sed -i 's/^    log("stopping", { signal });$/&\n    log("start_failed");/' $fs/opt/tinnox/fetcher/fetcher.mjs && agree fetcher/fetcher.mjs
# The supervisor's and the fetcher's users and units, and what the kiosk's units and files say of them
service: a field build without the address allowlist => url_allowlist is not y; the field build has the address allowlist|echo 'export IGconf_tinnox_url_allowlist=n' > /w/env && python3 -c 'import json, sys; p = json.load(open(sys.argv[1])); del p["URLAllowlist"]; p["URLBlocklist"].remove("*"); json.dump(p, open(sys.argv[1], "w"), indent=2)' $fs/etc/chromium/policies/managed/tinnox-kiosk.json
service: the supervisor's user missing => no user tinnox-supervisor|sed -i '/^tinnox-supervisor:/d' $fs/etc/passwd
service: a polkit rule for the supervisor's user => a sudo or polkit rule names tinnox-supervisor|mkdir -p $fs/etc/polkit-1/rules.d && echo '// tinnox-supervisor' > $fs/etc/polkit-1/rules.d/x.rules
service: the supervisor not enabled => tinnox-supervisor.service is not enabled|rm $fs/etc/systemd/system/multi-user.target.wants/tinnox-supervisor.service
service: no unit for the fetcher => no tinnox-fetcher.service|rm $fs/usr/lib/systemd/system/tinnox-fetcher.service
service: a path to write in the watchdog's drop-in => a drop-in of the supervisor's unit sets ReadWritePaths=|echo 'ReadWritePaths=/etc' >> $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf
service: a network of the supervisor's own => sets another network setting than the reviewed ones|sed -i 's/^\[Service\]$/&\nPrivateNetwork=yes/' $fs/usr/lib/systemd/system/tinnox-supervisor.service
service: the browser not after the supervisor => tinnox-browser.service does not start after the supervisor|sed -i '/^After=tinnox-supervisor.service$/d' $fs/usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-supervisor.conf
service: the browser may bind the supervisor's port => tinnox-browser.service may bind the supervisor's port|sed -i '/^SocketBindDeny=/d' $fs/usr/lib/systemd/system/tinnox-browser.service.d/50-tinnox-supervisor.conf
service: the compositor may bind the supervisor's port => tinnox-compositor.service may bind the supervisor's port|sed -i '/^SocketBindDeny=/d' $fs/usr/lib/systemd/system/tinnox-compositor.service.d/50-tinnox-supervisor.conf
service: the kiosk's service manager may bind the supervisor's port => .service may bind the supervisor's port|sed -i '/^SocketBindDeny=/d' $fs/usr/lib/systemd/system/user@*.service.d/50-tinnox-supervisor.conf
service: loopback's packets taken from the network => something sets route_localnet|echo 'net.ipv4.conf.all.route_localnet = 1' > $fs/etc/sysctl.d/x.conf
service: the kiosk opens another address => the kiosk's address is not http://127.0.0.1:7421/|for f in $fs/data/tinnox/player.conf $fs/usr/lib/tinnox/player.conf; do sed -i 's|^TINNOX_PLAYER_URL=.*|TINNOX_PLAYER_URL=https://example.com/|' $f; done
service: no wget for the kiosk's health check => no /usr/bin/wget for kiosk-browser's health check|rm $fs/usr/bin/wget
service: Chromium's profile directory named once more => names Chromium's profile or cache directory on more lines than the two|sed -i 's/^GOOGLE_API_KEY=no$/&\nold=user-data-dir/' $fs/usr/libexec/tinnox/kiosk-browser && grep -qx 'old=user-data-dir' $fs/usr/libexec/tinnox/kiosk-browser
# The watchdog's drop-in, path units and services, and the nightly restart's hour
watchdog: its directory open to others => the watchdog's actions lack the line RuntimeDirectoryMode=0700|sed -i 's/^RuntimeDirectoryMode=0700$/RuntimeDirectoryMode=0755/' $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf
watchdog: a fifth line in its drop-in => the watchdog's actions drop-in has more than its four lines|echo 'Nice=-5' >> $fs/usr/lib/systemd/system/tinnox-supervisor.service.d/50-tinnox-watchdog-actions.conf
watchdog: the browser path on another file => tinnox-watchdog-browser.path does not watch|sed -i 's|^PathExists=.*|PathExists=/tmp/x|' $fs/usr/lib/systemd/system/tinnox-watchdog-browser.path
watchdog: another command than the restart => tinnox-watchdog-reboot.service is not the reviewed rm|sed -i 's|^ExecStart=.*|ExecStart=/usr/bin/systemctl poweroff|' $fs/usr/lib/systemd/system/tinnox-watchdog-reboot.service
watchdog: the nightly restart at noon => the nightly restart is not at 03:30|sed -i 's/^OnCalendar=.*/OnCalendar=*-*-* 12:00:00/' $fs/usr/lib/systemd/system/tinnox-browser-nightly.timer
# The web window: its unit, its programs, its directory, and what is left of it with the switch off
window: a line of its unit that continues on the next => tinnox-web.service has a line that continues on the next|sed -i 's/^ProtectSystem=strict$/& \\/' $fs/usr/lib/systemd/system/tinnox-web.service
window: web-root for root only => /usr/libexec/tinnox/web-root is not root's with mode 0755|chmod 0700 $fs/usr/libexec/tinnox/web-root
window: no timeout for its programs => no /usr/bin/timeout for the web window|rm $fs/usr/bin/timeout
window: a width with no compositor => web-output-width answered with no compositor|printf '#!/bin/sh\necho 1920\n' > $fs/usr/libexec/tinnox/web-output-width
window: a line after the address in its launcher => web-window's last line is not the address as one argument after --|echo '# end' >> $fs/usr/libexec/tinnox/web-window
window: a second program started by its launcher => web-window has more than one exec of a program|sed -i 's|^exec 2> /dev/null$|exec /bin/true\n&|' $fs/usr/libexec/tinnox/web-window && sed -i 's|^exec /bin/true$|[ ! -e /x ] \|\| exit 0\nexec /bin/true|' $fs/usr/libexec/tinnox/web-window
window: the memory check's limit set twice => web-memory sets its limit, its control group or its file more than once|sed -i 's/^limit=.*/&\nlimit=1/' $fs/usr/libexec/tinnox/web-memory
window: the memory check runs something => web-memory runs something|sed -i 's/^set -eu$/&\neval :/' $fs/usr/libexec/tinnox/web-memory
window: the memory check passes outside the unit => outside the unit's control group, not 78|sed -i 's/^set -eu$/&\n[ -e \/sys\/fs\/cgroup\/x ] || exit 0/; ' $fs/usr/libexec/tinnox/web-memory && sed -i 's/|| exit 0$/|| exit "0"/' $fs/usr/libexec/tinnox/web-memory
window: a file in the profile's directory => /var/lib/tinnox-web is not an empty directory of root's|touch $fs/var/lib/tinnox-web/x
window: switched off, one unit left => web_window is n but the web window's units are installed|no_web && printf '[Unit]\n' > $fs/usr/lib/systemd/system/tinnox-web-show.service
window: switched off, one program left => web_window is n but /usr/libexec/tinnox/web-root is installed|no_web && touch $fs/usr/libexec/tinnox/web-root
window: switched off, its policy left => web_window is n but /usr/share/tinnox/web is installed|no_web && mkdir -p $fs/usr/share/tinnox/web
window: switched off, its user left => web_window is n but the user tinnox-web exists|no_web && echo 'tinnox-web:x:944:' >> $fs/etc/group
window: switched off, its directory left => web_window is n but /var/lib/tinnox-web exists|no_web && mkdir $fs/var/lib/tinnox-web
window: switched off, its tmpfiles file left => web_window is n but /usr/lib/tmpfiles.d/tinnox-web.conf is installed|no_web && touch $fs/usr/lib/tmpfiles.d/tinnox-web.conf
# The setup from the installer's card (README.md section 18): the image's own files, the unit, the reader
card: an environment with no origin => no API origin is known for the environment 'production'|echo 'export IGconf_tinnox_environment=production' > /w/env
card: another environment in the image => /usr/lib/tinnox/environment is not test|echo production > $fs/usr/lib/tinnox/environment
card: another address to write => /usr/lib/tinnox/player.conf is not the image's address|sed -i 's|^TINNOX_PLAYER_URL=.*|TINNOX_PLAYER_URL=https://example.com/|' $fs/usr/lib/tinnox/player.conf
card: the address to write not the data partition's => /usr/lib/tinnox/player.conf differs from the player.conf in the data partition|echo '# x' >> $fs/usr/lib/tinnox/player.conf
card: the setup's unit not enabled => tinnox-setup.service is not enabled|rm $fs/etc/systemd/system/sysinit.target.wants/tinnox-setup.service
card: the setup's script not executable => /usr/libexec/tinnox/device-setup is missing or not executable|chmod 644 $fs/usr/libexec/tinnox/device-setup
card: the setup's unit starts something else => tinnox-setup.service does not run device-setup|sed -i 's|^ExecStart=.*|ExecStart=/bin/true|' $fs/usr/lib/systemd/system/tinnox-setup.service
card: the setup not before NetworkManager => is not ordered before NetworkManager, the supervisor and the kiosk|sed -i '/^Before=/s/ NetworkManager.service//' $fs/usr/lib/systemd/system/tinnox-setup.service
card: the setup not after the local file systems => tinnox-setup.service does not wait for the local file systems|sed -i '/^After=local-fs.target$/d' $fs/usr/lib/systemd/system/tinnox-setup.service
card: a drop-in for the setup's unit => a drop-in changes tinnox-setup.service: /usr/lib/systemd/system/tinnox-setup.service.d/x.conf|mkdir $fs/usr/lib/systemd/system/tinnox-setup.service.d && printf '[Service]\nExecStart=\n' > $fs/usr/lib/systemd/system/tinnox-setup.service.d/x.conf
card: a host name of the unit's own => is sandboxed so that it cannot set the host name|echo 'ProtectHostname=yes' >> $fs/usr/lib/systemd/system/tinnox-setup.service
card: no example on the boot partition => no tinnox-setup.example.txt on the boot partition|rm $fs/boot/firmware/tinnox-setup.example.txt
card: a setup file in the image => the image carries a setup file: /boot/firmware/TINNOX-SETUP.TXT|echo 'WIFI_SSID=x' > $fs/boot/firmware/TINNOX-SETUP.TXT
card: a reader that fails => device-setup --check failed on|sed -i '1a [[ ${2:-} != *setup.txt ]] || exit 3' $fs/usr/libexec/tinnox/device-setup
card: a reader that prints the password => device-setup --check printed a password|sed -i 's/characters of password"/characters of password $password"/' $fs/usr/libexec/tinnox/device-setup && grep -q 'password \$password"' $fs/usr/libexec/tinnox/device-setup
card: the example sets a name => the example file is not a valid setup that sets nothing|echo 'TINNOX_DEVICE_NAME=lobby' >> $fs/boot/firmware/tinnox-setup.example.txt
card: a reader that says nothing of a key of 64 hex digits => device-setup does not say that a key of 64 hex digits means no WPA3|sed -i '/hex digits: no WPA3/d' $fs/usr/libexec/tinnox/device-setup
card: a reader that prints the network key => device-setup --check printed the network key|sed -i 's/^\( *\)if hex_key "\$password"; then echo .*/&\n\1echo "$password" | grep -E "^0{60}" || true/' $fs/usr/libexec/tinnox/device-setup && grep -q '0{60}' $fs/usr/libexec/tinnox/device-setup
card: a reader that calls every key a hex key => device-setup says no WPA3 for a passphrase|sed -i 's/^hex_key() .*/hex_key() { true; }/' $fs/usr/libexec/tinnox/device-setup
card: no Etc/GMT in the image => the image has no Etc/UTC or Etc/GMT|rm $fs/usr/share/zoneinfo/Etc/GMT
card: no zone in the image => /etc/localtime does not name a zone of /usr/share/zoneinfo|rm $fs/etc/localtime
card: a zone file that leads nowhere => /etc/localtime does not lead to a file|ln -sfn /nowhere/zoneinfo/Australia/Sydney $fs/etc/localtime
card: a zone linked in one step => device-setup does not link /etc/localtime to the zone it read|sed -i 's|mv -fT /etc/localtime.tinnox-new /etc/localtime|mv /etc/localtime.tinnox-new /etc/localtime|' $fs/usr/libexec/tinnox/device-setup
card: a reader that does not name the default window => device-setup does not say the default update window|sed -i 's/(the default, 02:00-05:00)/(none)/' $fs/usr/libexec/tinnox/device-setup
card: a window of 30 minutes refused => does not take a 30-minute window across midnight|sed -i 's/if ((length < 30)); then/if ((length < 31)); then/' $fs/usr/libexec/tinnox/device-setup
card: the window code under another condition => device-setup has no window block to run|sed -i 's|^if mountpoint -q /data; then$|if true; then|' $fs/usr/libexec/tinnox/device-setup
card: a window file left as a link => device-setup did not write the window over a planted link|sed -i 's/^if mountpoint -q \/data; then$/&\n   if [[ -L $window_file ]]; then log 4 link; window=; window_file=$update_dir\/other; fi/' $fs/usr/libexec/tinnox/device-setup && grep -q 'update_dir/other' $fs/usr/libexec/tinnox/device-setup
card: another environment's card taken => instead of 'environment' for: TINNOX_ENVIRONMENT=elsewhere|sed -i 's/ && \$environment != "\$image_environment" \]\]/ \&\& -z $environment ]]/' $fs/usr/libexec/tinnox/device-setup
# The packages, by dpkg's record (recipe/policy/packages.rules)
pkg: a package half installed => the package wget is 'install ok half-installed'|dpkg_record wget 's/^Status: .*/Status: install ok half-installed/'
pkg: a package that needs a reinstallation => the package wget is 'install reinstreq installed'|dpkg_record wget 's/^Status: .*/Status: install reinstreq installed/'
pkg: a package marked for removal => the package wget is 'purge ok installed' in dpkg's record, not 'install ok installed'|dpkg_record wget 's/^Status: install /Status: purge /'
pkg: sudo not marked, its exception still there => the package sudo is 'install ok installed' in dpkg's record, not 'purge ok installed'|dpkg_record sudo 's/^Status: purge /Status: install /'
pkg: an exception for a package that is gone => a status exception for sudo, which is not installed|dpkg_record sudo d
test: pkg: sudo marked for removal => the package sudo is 'purge ok installed' in dpkg's record, not 'install ok installed'|dpkg_record sudo 's/^Status: install /Status: purge /'
pkg: a package of another architecture => the package wget is for armhf, not for arm64 or all|dpkg_record wget 's/^Architecture: arm64$/Architecture: armhf/'
pkg: a required package gone => the package libbpf1 is not installed|dpkg_record libbpf1 d
test: pkg: a tool of the bench gone => the package nano is not installed|dpkg_record nano d
pkg: a package no build has => the package linux-sysctl-defaults is installed|add_package linux-sysctl-defaults
pkg: a package the field build does not have => the package grim is installed|add_package grim
pkg: raspi-config back => the package raspi-config-core is installed; policy/packages.rules says absent: raspi-config*|add_package raspi-config-core
pkg: flashrom back on the field build => the package flashrom is installed|add_package flashrom
pkg: an editor back on the field build => the package nano is installed|add_package nano
pkg: a foreign architecture => dpkg's architectures are 'arm64 armhf', not 'arm64' alone|echo armhf >> $fs/var/lib/dpkg/arch
pkg: apt would install Recommends => not 99mmdebstrap's "false", but: none|sed -i '/Install-Recommends/d' $fs/etc/apt/apt.conf.d/99mmdebstrap
pkg: apt told to install Recommends by a later file => 99zz: apt::install-recommends "true";|echo 'apt::install-recommends "true";' > $fs/etc/apt/apt.conf.d/99zz
pkg: apt told to install Recommends by apt.conf => /etc/apt/apt.conf: APT::Install-Recommends "1";|echo 'APT::Install-Recommends "1";' > $fs/etc/apt/apt.conf
# The files that run with more rights than who starts them (recipe/policy/privileged-*.list)
priv: a new setuid file => not in policy/privileged-field.list: /usr/bin/wget root:root 4755 -|chmod 4755 $fs/usr/bin/wget
priv: a new setgid file => not in policy/privileged-field.list: /usr/bin/wget root:shadow 2755 -|chroot $fs chgrp shadow /usr/bin/wget && chmod 2755 $fs/usr/bin/wget
priv: a file capability added => not in policy/privileged-field.list: /usr/bin/wget root:root 0755 cap_net_raw=ep|setcap cap_net_raw=ep $fs/usr/bin/wget
priv: a setuid file on the data partition => not in policy/privileged-field.list: /data/tinnox/run root:root 4755 -|install -m 4755 /dev/null $fs/data/tinnox/run
priv: a file of the list for everyone => policy/privileged-field.list has a file that is not so on the image: /usr/lib/dbus-1.0/dbus-daemon-launch-helper root:messagebus 4754 -|chmod 4755 $fs/usr/lib/dbus-1.0/dbus-daemon-launch-helper
priv: a file of the list with another group => policy/privileged-field.list has a file that is not so on the image: /usr/sbin/unix_chkpwd root:shadow 2755 -|chgrp 0 $fs/usr/sbin/unix_chkpwd && chmod 2755 $fs/usr/sbin/unix_chkpwd
test: priv: a new setuid file => not in policy/privileged-test.list: /usr/bin/wget root:root 4755 -|chmod 4755 $fs/usr/bin/wget
# What the packages hold and the image does not, and what is on it changed. The plants with a filter or
# a list's line of their own hold on an image that has the documentation's trim, and on one without.
paths: a package's file gone without a rule => /usr/lib/chromium/icudtl.dat of the package chromium-common is not there, and no filter or removed-paths says why|rm $fs/usr/lib/chromium/icudtl.dat
paths: a file gone that a later path-include keeps => /usr/share/man/man1/wget.1.gz of the package wget is not there, and no filter or removed-paths says why|rm -rf $fs/usr/share/man/* && dpkg_filter 'path-exclude=/usr/share/man/*' 'path-include=/usr/share/man/man1/wget.1.gz'
paths: a filter in a file dpkg does not read => /usr/bin/yes of the package coreutils is not there, and no filter or removed-paths says why|rm $fs/usr/bin/yes && echo 'path-exclude=/usr/bin/yes' > $fs/etc/dpkg/dpkg.cfg.d/old.dpkg-bak
paths: a file among dpkg's filters that dpkg does not read => /etc/dpkg/dpkg.cfg.d/99mmdebstrap.dpkg-old has a name that dpkg does not read|: > $fs/etc/dpkg/dpkg.cfg.d/99mmdebstrap.dpkg-old
paths: a rule that removes nothing => the filter path-exclude=/usr/share/nothing/* keeps nothing off the image|dpkg_filter 'path-exclude=/usr/share/nothing/*'
paths: a translation back => /usr/share/locale/de/LC_MESSAGES/wget.mo of the package wget is there, though path-exclude=/usr/share/locale/* keeps it off|find $fs/usr/share/locale -type f -delete && mkdir -p $fs/usr/share/locale/de/LC_MESSAGES && echo x > $fs/usr/share/locale/de/LC_MESSAGES/wget.mo && dpkg_filter 'path-exclude=/usr/share/locale/*'
paths: a removed-paths line for a file that is there => removed-paths names /usr/bin/yes, which is there|remove_by_hook /usr/bin/yes coreutils && echo x > $fs/usr/bin/yes
paths: a removal for a trim the image was not built with => removed-paths names /usr/bin/yes for planted, which is not a trim of this image|remove_by_hook /usr/bin/yes coreutils && sed -i '/^planted$/d' $fs/usr/share/tinnox/image/trims
paths: a package without its list => the package wget has no list of its files|rm $fs/var/lib/dpkg/info/wget.list
paths: a copyright file gone => the package wget has no /usr/share/doc/wget/copyright|rm $fs/usr/share/doc/wget/copyright
paths: a copyright file that is empty => the package wget has no /usr/share/doc/wget/copyright|: > $fs/usr/share/doc/wget/copyright
paths: a second licence file gone, by a filter => /usr/share/doc/wget/copyright.fonts.gz of the package wget is not there; no trim may take it|echo /usr/share/doc/wget/copyright.fonts.gz >> $fs/var/lib/dpkg/info/wget.list && dpkg_filter 'path-exclude=/usr/share/doc/wget/copyright.fonts.gz'
paths: locale.alias gone, by a filter => /usr/share/locale/locale.alias of the package wget is not there; no trim may take it|rm -f $fs/usr/share/locale/locale.alias && echo /usr/share/locale/locale.alias >> $fs/var/lib/dpkg/info/wget.list && dpkg_filter 'path-exclude=/usr/share/locale/locale.alias'
paths: the VideoCore files' licence gone from the root => /usr/lib/raspi-firmware/LICENCE.broadcom, is not there|rm $fs/usr/lib/raspi-firmware/LICENCE.broadcom
paths: the VideoCore files' licence gone from the boot partition => /boot/firmware/LICENCE.broadcom, is not there|rm $fs/boot/firmware/LICENCE.broadcom
paths: Node's LICENSE gone => Node's licence, /usr/share/doc/node/LICENSE, is not|rm $fs/usr/share/doc/node/LICENSE
paths: Node's LICENSE empty => Node's licence, /usr/share/doc/node/LICENSE, is not|: > $fs/usr/share/doc/node/LICENSE
paths: Node's LICENSE writable by its group => Node's licence, /usr/share/doc/node/LICENSE, is not|chmod 0664 $fs/usr/share/doc/node/LICENSE
paths: Node's LICENSE another user's => Node's licence, /usr/share/doc/node/LICENSE, is not|chown 942:942 $fs/usr/share/doc/node/LICENSE
paths: the locale C.UTF-8 gone => the locale C.UTF-8 has no|rm -r $fs/usr/lib/locale/C.utf8
paths: LANG changed => /etc/locale.conf is not exactly|sed -i 's/^LANG=.*/LANG=en_AU.UTF-8/' $fs/etc/locale.conf
test: paths: a package's file gone without a rule => /usr/bin/nano of the package nano is not there, and no filter|rm $fs/usr/bin/nano
EXPECT-PASS: files left out by a filter and by a trim's hook, both on record|rm -rf $fs/usr/share/info/* && dpkg_filter 'path-exclude=/usr/share/info/*' && remove_by_hook /usr/bin/yes coreutils
content: a packaged file changed => /usr/bin/wget is not the file that the package wget brought|printf x >> $fs/usr/bin/wget
content: a packaged file that is a link now => /usr/bin/wget is not the file that the package wget brought|mv $fs/usr/bin/wget $fs/usr/bin/planted && ln -s planted $fs/usr/bin/wget
content: a package without its sums => the package wget has no MD5 sums of its files|rm $fs/var/lib/dpkg/info/wget.md5sums
content: an exception that is no longer so => content-exceptions.list has /usr/lib/os-release, which is as its package brought it|sed -i '/^IMAGE_ID=/,$d' $fs/usr/lib/os-release
test: content: a packaged file changed => /usr/sbin/sshd is not the file that the package openssh-server brought|printf x >> $fs/usr/sbin/sshd
# What leads to nothing (recipe/policy/runtime-needs.list). The word after `dangling:` is the section of
# recipe/hooks/lib/contents.py that must see it; `opens` is the record of what Chromium opens by name,
# which check-opens.sh judges for ci.sh
dangling: elf: a NEEDED library gone => needs the library libz3.so.4, which is not there|rm $fs/usr/lib/aarch64-linux-gnu/libz3.so.4
dangling: elf: a NEEDED library that is an empty file => needs the library libseat.so.1, which is not there|: > $(readlink -f $fs/usr/lib/aarch64-linux-gnu/libseat.so.1)
dangling: dlopen: libbpf gone => systemd opens libbpf.so.1, which is not there; policy/runtime-needs.list says required|rm $fs/usr/lib/aarch64-linux-gnu/libbpf.so.1
dangling: dlopen: Mesa's GBM backend gone => /usr/lib/aarch64-linux-gnu/gbm/dri_gbm.so is not there|rm $fs/usr/lib/aarch64-linux-gnu/gbm/dri_gbm.so
dangling: dlopen: Mesa's driver gone => /usr/lib/aarch64-linux-gnu/libgallium-*.so is not there|rm $fs/usr/lib/aarch64-linux-gnu/libgallium-*.so
dangling: dlopen: Chromium's cryptographic module gone => libsoftokn3.so is not there|rm $fs/usr/lib/aarch64-linux-gnu/libsoftokn3.so
dangling: dlopen: another EGL library in Mesa's file => Mesa's EGL library libEGL_other.so.0|sed -i 's/libEGL_mesa/libEGL_other/' $fs/usr/share/glvnd/egl_vendor.d/50_mesa.json
dangling: dlopen: Mesa's file for EGL gone => 50_mesa.json, which names Mesa's EGL library, is not there|rm $fs/usr/share/glvnd/egl_vendor.d/50_mesa.json
dangling: dlopen: a library that was reviewed as absent => systemd opens libdw.so.1, which is there; policy/runtime-needs.list says absent|cp $fs/usr/lib/aarch64-linux-gnu/libbpf.so.1 $fs/usr/lib/aarch64-linux-gnu/libdw.so.1
dangling: dlopen: a library nobody reviewed, in systemd's notes => systemd opens libtss2-xx.so.0 by name, which is not in|sed -i 's/libtss2-mu\.so/libtss2-xx.so/g' $fs/usr/lib/aarch64-linux-gnu/systemd/libsystemd-shared-*.so
dangling: dlopen: a library systemd no longer opens => has libtss2-mu.so.0 in systemd-opens, which systemd does not name|sed -i 's/libtss2-mu\.so/libtss2-rc.so/g' $fs/usr/lib/aarch64-linux-gnu/systemd/libsystemd-shared-*.so
dangling: dlopen: systemd's shared library gone => libsystemd-shared-*.so, which says what systemd opens by name, is not there|rm $fs/usr/lib/aarch64-linux-gnu/systemd/libsystemd-shared-*.so
dangling: chromium-opens: libpci gone => Chromium opens libpci.so.3, which is not there; policy/runtime-needs.list says required|rm $fs/usr/lib/aarch64-linux-gnu/libpci.so.3
dangling: chromium-opens: SwiftShader gone => Chromium opens libvk_swiftshader.so, which is not there; policy/runtime-needs.list says present|rm $fs/usr/lib/chromium/libvk_swiftshader.so
dangling: opens: a library name Chromium gained => not in recipe/policy/runtime-needs.list: absent libplanted.so.7; in|printf '\0libplanted.so.7\0' >> $fs/usr/lib/chromium/chromium
dangling: opens: a new library in Chromium's folder => not in recipe/policy/runtime-needs.list: there libplanted.so; in|cp $fs/usr/lib/chromium/libEGL.so $fs/usr/lib/chromium/libplanted.so
dangling: opens: a library that was reviewed as absent => there libGL.so.1; in|cp $fs/usr/lib/aarch64-linux-gnu/libEGL.so.1 $fs/usr/lib/aarch64-linux-gnu/libGL.so.1
dangling: nss: an NSS service nobody reviewed => /etc/nsswitch.conf's service sss has no libnss_sss.so.2|sed -i 's/^passwd: .*/& sss/' $fs/etc/nsswitch.conf
dangling: nss: libnss_files gone => /etc/nsswitch.conf's service files has no libnss_files.so.2|rm $fs/usr/lib/aarch64-linux-gnu/libnss_files.so.2
dangling: nss: an exception that is no longer so => the service nis in nss-absent, which is not so|sed -i 's/^netgroup: .*/netgroup: files/' $fs/etc/nsswitch.conf
dangling: nss: a PAM module gone => names pam_systemd.so, which is not there|rm $fs/usr/lib/aarch64-linux-gnu/security/pam_systemd.so
dangling: programs: a unit's program gone => planted.service starts /usr/bin/absent, which is not there|printf '[Service]\nExecStart=/usr/bin/absent\n' > $fs/usr/lib/systemd/system/planted.service
dangling: programs: a unit's bare program gone => planted.service starts absent, which is not there|printf '[Service]\nExecStart=/usr/bin/true\nExecStopPost=-absent --wait\n' > $fs/usr/lib/systemd/system/planted.service
dangling: programs: a socket's program gone => planted.socket starts /usr/bin/absent, which is not there|printf '[Socket]\nListenStream=/run/planted\nExecStopPre=/usr/bin/absent\n' > $fs/usr/lib/systemd/system/planted.socket
dangling: programs: a drop-in's program gone => /usr/lib/systemd/user/planted.service.d/x.conf starts /usr/bin/absent, which is not there|mkdir $fs/usr/lib/systemd/user/planted.service.d && printf '[Service]\nExecStart=\nExecStart=@/usr/bin/absent absent\n' > $fs/usr/lib/systemd/user/planted.service.d/x.conf
dangling: programs: a unit's program that may not be run => planted.service starts /etc/hostname, which is not there|printf '[Service]\nExecStart=/etc/hostname\n' > $fs/usr/lib/systemd/system/planted.service
dangling: programs: an exception that is no longer so => has /etc/rc.local of /usr/lib/systemd/system/rc-local.service in exec-absent, which is not so|install -m 755 $fs/usr/bin/true $fs/etc/rc.local
dangling: programs: a script's interpreter gone => /usr/sbin/planted runs under /usr/bin/absent, which is not there|printf '#!/usr/bin/absent -e\n' > $fs/usr/sbin/planted && chmod 755 $fs/usr/sbin/planted
dangling: programs: a script's interpreter gone, by env => /usr/libexec/tinnox/planted runs under absent, which is not there|printf '#!/usr/bin/env -S absent -e\n' > $fs/usr/libexec/tinnox/planted && chmod 755 $fs/usr/libexec/tinnox/planted
dangling: programs: growpart gone => the program growpart is not there|rm $fs/usr/bin/growpart
dangling: links: a library's link to nothing => /usr/lib/aarch64-linux-gnu/libplanted.so.1 is a link to libplanted.so.1.0, which is not there|ln -s libplanted.so.1.0 $fs/usr/lib/aarch64-linux-gnu/libplanted.so.1
dangling: links: a firmware file's link to nothing => /usr/lib/firmware/brcm/planted.bin is a link to /usr/lib/firmware/absent.bin, which is not there|ln -s /usr/lib/firmware/absent.bin $fs/usr/lib/firmware/brcm/planted.bin
dangling: links: the kernel's link to nothing => /vmlinuz is a link to boot/absent, which is not there|ln -sfn boot/absent $fs/vmlinuz
dangling: starts: Chromium does not start => `/usr/lib/chromium/chromium --version` does not answer|truncate -s 1M $fs/usr/lib/chromium/chromium
dangling: starts: labwc does not start => `/usr/bin/labwc --version` does not answer|truncate -s 64K $fs/usr/bin/labwc
dangling: starts: a font family gone => Arial` does not answer 'Liberation Sans Regular$'|rm -r $fs/usr/share/fonts/truetype/liberation
dangling: starts: the interface's font gone => system-ui` does not answer 'DejaVu Sans Book$'|rm $fs/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
# What must be enabled, and on the test build what may be (recipe/policy/units-*.list)
units: NetworkManager not enabled => multi-user.target.wants/NetworkManager.service is not enabled|rm $fs/etc/systemd/system/multi-user.target.wants/NetworkManager.service
units: timesyncd not enabled => sysinit.target.wants/systemd-timesyncd.service is not enabled|rm $fs/etc/systemd/system/sysinit.target.wants/systemd-timesyncd.service
units: the grow not wanted by data.mount => data.mount.wants/tinnox-grow-data.service is not enabled|rm $fs/etc/systemd/system/data.mount.wants/tinnox-grow-data.service
units: fstrim enabled by a link to nothing => timers.target.wants/fstrim.timer is not enabled|ln -sfn /dev/null $fs/etc/systemd/system/timers.target.wants/fstrim.timer
test: units: wpa_supplicant not enabled => multi-user.target.wants/wpa_supplicant.service is not enabled|rm $fs/etc/systemd/system/multi-user.target.wants/wpa_supplicant.service
test: units: a unit nobody listed => multi-user.target.wants/planted.service is enabled, masked or added to, and not in|ln -s /usr/lib/systemd/system/ssh.service $fs/etc/systemd/system/multi-user.target.wants/planted.service
test: units: a drop-in nobody listed => ssh.service.d/x.conf is enabled, masked or added to, and not in|mkdir $fs/etc/systemd/system/ssh.service.d && printf '[Service]\nNice=1\n' > $fs/etc/systemd/system/ssh.service.d/x.conf
test: units: a mask nobody listed => NetworkManager.service is enabled, masked or added to, and not in|ln -s /dev/null $fs/etc/systemd/system/NetworkManager.service
test: units: a user's unit nobody listed => user/default.target.wants/planted.service is enabled, masked or added to, and not in|mkdir $fs/etc/systemd/user/default.target.wants && ln -s /usr/lib/systemd/user/ssh-agent.service $fs/etc/systemd/user/default.target.wants/planted.service
# What a Pi 5 starts from and drives its hardware with (recipe/policy/runtime-needs.list, config.txt.reviewed)
pi5: no kernel => the boot partition has no kernel_2712.img with something in it|rm $fs/boot/firmware/kernel_2712.img && { record_boot 2> /dev/null || true; }
pi5: a kernel that is an empty file => the boot partition has no kernel_2712.img with something in it|: > $fs/boot/firmware/kernel_2712.img && record_boot
pi5: no device tree for the Pi 5 => bcm2712-rpi-5-b.dtb is in /usr/lib/modules/|rm $fs/boot/firmware/bcm2712-rpi-5-b.dtb
pi5: a device tree cut short => /boot/firmware/bcm2712d0-rpi-5-b.dtb is not the file in /usr/lib/modules/|truncate -s 4096 $fs/boot/firmware/bcm2712d0-rpi-5-b.dtb
pi5: a kernel package without a device tree for the Pi 5 => the kernel package has no bcm2712*.dtb in /usr/lib/modules/|rm $fs/boot/firmware/bcm2712*.dtb $fs/usr/lib/modules/*/dtb/broadcom/bcm2712*.dtb
pi5: the Pi 5's device tree kept off by a filter => the boot partition has no bcm2712-rpi-5-b.dtb with something in it|rm $fs/boot/firmware/bcm2712-rpi-5-b.dtb $fs/usr/lib/modules/*/dtb/broadcom/bcm2712-rpi-5-b.dtb && dpkg_filter 'path-exclude=/usr/lib/modules/*/dtb/broadcom/bcm2712-rpi-5-b.dtb'
pi5: the Pi 5 D0's device tree gone with a record => the boot partition has no bcm2712d0-rpi-5-b.dtb with something in it|rm $fs/boot/firmware/bcm2712d0-rpi-5-b.dtb && abi=$(ls $fs/usr/lib/modules) && remove_by_hook /usr/lib/modules/$abi/dtb/broadcom/bcm2712d0-rpi-5-b.dtb linux-image-$abi
pi5: no vc4-kms-v3d-pi5 overlay => vc4-kms-v3d-pi5.dtbo is in /usr/lib/modules/|rm $fs/boot/firmware/overlays/vc4-kms-v3d-pi5.dtbo
pi5: no overlays at all => the kernel package has no * in /usr/lib/modules/|rm -r $fs/boot/firmware/overlays $fs/usr/lib/modules/*/dtb/overlays
pi5: an overlay that the kernel package does not have => planted.dtbo is in /boot/firmware/overlays and not in /usr/lib/modules/|echo x > $fs/boot/firmware/overlays/planted.dtbo
pi5: start4.elf on the boot partition only => start4.elf is in /boot/firmware and not in /usr/lib/raspi-firmware|echo x > $fs/boot/firmware/start4.elf && rm -f $fs/usr/lib/raspi-firmware/start4.elf
pi5: start4.elf on the root only => start4.elf is in /usr/lib/raspi-firmware and not in /boot/firmware|echo x > $fs/usr/lib/raspi-firmware/start4.elf && rm -f $fs/boot/firmware/start4.elf
pi5: no config.txt => no config.txt at /boot/firmware/config.txt|rm $fs/boot/firmware/config.txt
pi5: config.txt without auto_initramfs => config.txt is not policy/config.txt.reviewed: < auto_initramfs=1|sed -i 's/^auto_initramfs=1$/#&/' $fs/boot/firmware/config.txt
pi5: config.txt with a line nobody reviewed => config.txt is not policy/config.txt.reviewed: > dtparam=watchdog=off|echo 'dtparam=watchdog=off' >> $fs/boot/firmware/config.txt
pi5: config.txt with a line in another section => config.txt is not policy/config.txt.reviewed: < dtoverlay=vc4-kms-v3d > dtoverlay=vc4-kms-v3d|sed -i -e '/^dtoverlay=vc4-kms-v3d$/d' -e 's/^\[cm4\]$/&\ndtoverlay=vc4-kms-v3d/' $fs/boot/firmware/config.txt
pi5: the firewall's module gone => the kernel's module nf_tables is not there|rm $fs/usr/lib/modules/*/kernel/net/netfilter/nf_tables.ko.xz
pi5: the Wi-Fi driver's vendor module gone => the kernel's module brcmfmac-cyw is not there|rm $fs/usr/lib/modules/*/kernel/drivers/net/wireless/broadcom/brcm80211/brcmfmac/cyw/brcmfmac-cyw.ko.xz
pi5: a module gone from the kernel's list too => the kernel's module v3d is not there|rm $fs/usr/lib/modules/*/kernel/drivers/gpu/drm/v3d/v3d.ko.xz && sed -i '/\/v3d\.ko\.xz:/d' $fs/usr/lib/modules/*/modules.dep
pi5: a module that only the kernel's list names gone => modules.dep names kernel/fs/exfat/exfat.ko.xz, which is not there|rm $fs/usr/lib/modules/*/kernel/fs/exfat/exfat.ko.xz
pi5: the first of two modules of one name gone => modules.dep names kernel/zz/overlay.ko.xz, which is not there|sed -i '1i kernel/zz/overlay.ko.xz:' $fs/usr/lib/modules/*/modules.dep
pi5: the Wi-Fi firmware's target gone => brcmfmac43455-sdio.raspberrypi,500.bin is not there, or leads to nothing|rm $fs/usr/lib/firmware/cypress/cyfmac43455-sdio-standard.bin
pi5: the radio rules lead to nothing => /usr/lib/firmware/regulatory.db is not there, or leads to nothing|ln -sfn /lib/firmware/absent $fs/etc/alternatives/regulatory.db
pi5: the Wi-Fi driver's options gone => /usr/lib/modprobe.d/rpi-brcmfmac.conf is not there, or leads to nothing|rm $fs/usr/lib/modprobe.d/rpi-brcmfmac.conf
test: pi5: two kernels => /usr/lib/modules holds not one kernel's folder: 6.|mkdir $fs/usr/lib/modules/9.99.0-planted
FAULTS
}

# Whether --only runs a line of the list: both copies without a fault, every EXPECT-PASS, and the
# faults whose name starts with one of the prefixes (`step4` is also `test: step4: ...`).
selected() { # the prefixes, comma-separated, or nothing for every line; the line's name
  local rest=${2#test: }
  [[ -z $1 || $rest == baseline || $rest == EXPECT-PASS* || ,$1, == *",${2%%: *},"* || ,$1, == *",${rest%%: *},"* ]]
}

# Part 2, inside the builder container (privileged, for the overlay mounts and the chroot): the
# repository's infra/player-image at /pi and the throwaway trust files and the image check at /in,
# both read-only; /w is the container's own volume.
in_container() { # the prefixes of --only, or nothing
  local only=$1 recipe=/pi/recipe w=/w
  local caught=0 passed=0 bad=0 name snippet
  read_image() { # field or test: its tree into $w/<build>/{lower,lowerdata,appbase}
    local img=/pi/out/$1/tinnox-player-$1.img to=$w/$1
    start() {
      sfdisk --json "$img" | python3 -c 'import json, sys; print(json.load(sys.stdin)["partitiontable"]["partitions"][int(sys.argv[1])]["start"] * 512)' "$1"
    }
    echo "test-guards: reading the root and data partitions out of the $1 image"
    mkdir -p "$to/lower" "$to/lowerdata" "$to/mounted"
    # The root from a mount, not with debugfs's rdump, which sets a file's mode before its owner (the
    # kernel then takes setuid and setgid off again) and leaves capabilities out.
    { mount -o ro,loop,offset="$(start 1)" "$img" "$to/mounted" &&
      cp -a "$to/mounted/." "$to/lower/" && umount "$to/mounted"; } || {
      echo "test-guards: the $1 image's root partition could not be read"
      return 1
    }
    debugfs -R "rdump / $to/lowerdata" "$img?offset=$(start 2)" > /dev/null 2>&1
    mkdir -p "$to/lower/boot/firmware"
    mcopy -s -n -i "$img@@$(start 0)" '::*' "$to/lower/boot/firmware/"
    [[ -e $to/lower/etc/passwd && -d $to/lowerdata/player ]] || {
      echo "test-guards: the $1 image's partitions could not be read"
      return 1
    }
    # The app directory as build.sh hands it in, taken from the image itself, and the image check
    # built from this working tree.
    mkdir -p "$to/appbase/trust"
    cp -a "$to/lower/opt/tinnox/factory" "$to/appbase/factory"
    cp "$to/lower/opt/tinnox/launcher/launcher.mjs" "$to/appbase/"
    cp "$to/lower/opt/tinnox/fetcher/fetcher.mjs" "$to/appbase/"
    cp "$to/lower/opt/tinnox/trust/"* "$to/appbase/trust/"
    cp "$to/lower/opt/tinnox/image-features" "$to/appbase/"
    sed -n '/^image: /q;p' "$to/lower/opt/tinnox/BUILD-INFO" > "$to/appbase/factory.BUILD-INFO"
    cp /in/image-check.mjs "$to/appbase/"
  }
  read_image field || return 1
  read_image test || return 1
  # The build's own settings (rpi-image-gen's record of them), and its `igconf isy`.
  settings() { # field or test
    local pair
    while IFS= read -r pair; do
      export "${pair?}"
    done < <(sed -n 's/^  \(IGconf_[A-Za-z0-9_]*\): \(.*\)$/\1=\2/p' "/pi/out/$1/config.yaml")
  }
  igconf() {
    local v="IGconf_$2"
    [[ $1 == isy && ${!v:-n} == y ]]
  }
  export -f igconf

  # A guard that refuses while it runs the image's programs may leave one of them running (the smoke
  # run's supervisor, on its port), and the next fault would be refused for that alone. So what still
  # has the planted tree as its root is ended first, again until a look finds none.
  unmount() { # the overlay and what a guard mounted in it; lazily when something still holds it
    local at p left=yes
    while [[ $left == yes ]]; do
      left=no
      for p in /proc/[0-9]*; do
        [[ $(readlink "$p/root") == "$w/m" ]] || continue
        kill -KILL "${p#/proc/}" 2> /dev/null
        left=yes
      done
    done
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
  # For a fault: a text of the factory release's page changed, in the image
  # and the app directory, with the release's own records made to agree (the page's hash in the
  # manifest, the manifest's hash in BUILD-INFO), so that only the guard's own reading of the
  # page's policy can refuse it. The new text has the length of the old one, so no size changes.
  reframe_factory() { # the frame source in place of `https:`, six characters
    repage_factory 'frame-src https:' "frame-src $1"
  }
  repage_factory() { # the text, once in the page, and the one in its place
    python3 - "$fs" "$app" "$1" "$2" << 'EOF'
import hashlib, sys
fs, app = sys.argv[1:3]
old, new = (text.encode() for text in sys.argv[3:5])
assert len(old) == len(new), "the new text has another length"
page = open(fs + "/opt/tinnox/factory/bundle/index.html", "rb").read()
assert page.count(old) == 1, "the page does not hold the text once"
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
  # For a fault: a program of the image changed, and build.sh's copy of it and BUILD-INFO made to agree,
  # so that only a run of it can refuse it. Fails when the program is as it was.
  agree() { # launcher/launcher.mjs or fetcher/fetcher.mjs, under /opt/tinnox
    local sum
    ! cmp -s "$fs/opt/tinnox/$1" "$app/${1##*/}" && cp "$fs/opt/tinnox/$1" "$app/${1##*/}" &&
      sum=$(cd "$fs/opt/tinnox" && sha256sum "$1") && sed -i "s|^image: .*  $1\$|image: $sum|" "$fs/opt/tinnox/BUILD-INFO"
  }
  # For a fault: another /usr/bin/touch, the program the supervisor starts to call root's request service.
  plant_touch() { # its one line; $1 there is the trigger
    rm "$fs/usr/bin/touch" && printf '#!/bin/sh\n%s\n' "$1" > "$fs/usr/bin/touch" && chmod 755 "$fs/usr/bin/touch"
  }
  # For a fault: the image without the web window, by the commands of its EXPECT-PASS line.
  no_web() { eval "$(faults | sed -n 's/^EXPECT-PASS: no web window [^|]*|//p')"; }
  # For a fault: a package's entry in dpkg's record changed by a sed command (`d` takes it out), or one
  # more package there.
  dpkg_record() { # the package, the command
    python3 -I - "$fs/var/lib/dpkg/status" "$1" "$2" << 'EOF'
import subprocess, sys
path, package, command = sys.argv[1:4]
entries = open(path, encoding="utf-8").read().split("\n\n")
(at,) = [n for n, entry in enumerate(entries) if entry.startswith("Package: %s\n" % package)]
changed = subprocess.run(["sed", command], input=entries[at], stdout=subprocess.PIPE, encoding="utf-8", check=True).stdout
assert changed != entries[at], "the command changes nothing"
entries[at : at + 1] = [changed] if changed else []
open(path, "w", encoding="utf-8").write("\n\n".join(entries))
EOF
  }
  add_package() { # its name
    printf 'Package: %s\nStatus: install ok installed\nMaintainer: x\nArchitecture: arm64\nVersion: 1\nDescription: x\n\n' "$1" >> "$fs/var/lib/dpkg/status"
  }
  # For a fault: the record of the boot partition's two files made to agree with them, as the
  # layer's hook writes it, so that only a check of what is in them can refuse them.
  record_boot() {
    (cd "$fs/boot/firmware" && sha256sum kernel_2712.img initramfs_2712) > "$fs/usr/share/tinnox/image/boot.sha256"
  }
  change_byte() { # a file; one byte in it becomes another
    python3 -c 'import sys; f = open(sys.argv[1], "r+b"); f.seek(4096); b = f.read(1)[0]; f.seek(4096); f.write(bytes([b ^ 1]))' "$1"
  }
  # For a fault: the root's copy of the initramfs removed, and the removal recorded as a trim's hook does.
  drop_root_initramfs() {
    local copy
    for copy in "$fs"/boot/initrd.img-*; do
      remove_by_hook "${copy#"$fs"}" generated || return 1
    done
  }
  remove_by_hook() { # a path, its package or `generated`; for the trim `planted`, put in the image's list
    rm "$fs$1" && printf '%s\t%s\tplanted\n' "$1" "$2" >> "$fs/usr/share/tinnox/image/removed-paths" &&
      echo planted >> "$fs/usr/share/tinnox/image/trims"
  }
  # For a fault: path filters more, where a trim layer's are.
  dpkg_filter() { # the lines
    printf '%s\n' "$@" >> "$fs/etc/dpkg/dpkg.cfg.d/99mmdebstrap"
  }
  # For a fault: an initramfs without one of its files, as lsinitramfs lists it: the entry's last
  # letter is changed in the archive, which every reader of it then lacks. In the boot partition's
  # copy, the root's and the record, so that only a check of what is in it can refuse it. The
  # image's is two archives, one after the other: the modules, not compressed, then the rest with zstd.
  hide_in_initramfs() { # the end of the file's path
    python3 - "$fs" "$1" << 'EOF' && record_boot
import glob, re, subprocess, sys
fs, name = sys.argv[1], sys.argv[2].encode()
boot = fs + "/boot/firmware/initramfs_2712"
data = open(boot, "rb").read()
end = data.index(b"TRAILER!!!") + 10
rest = data[end:].lstrip(b"\0")
first = data[: len(data) - len(rest)]
zstd = lambda *how: subprocess.run(["chroot", fs, "/usr/bin/zstd", "-q", *how], input=rest, stdout=subprocess.PIPE, check=True).stdout
rest = zstd("-dc")
# A cpio header ends with eight zeros (no checksum), then the entry's path and a zero byte.
entry = re.compile(rb"(00000000(?:[^\0]*/)?" + re.escape(name[:-1]) + rb")" + re.escape(name[-1:]) + rb"\0")
first, in_first = entry.subn(rb"\1X\0", first)
rest, in_rest = entry.subn(rb"\1X\0", rest)
assert in_first + in_rest == 1, "the initramfs does not hold that file once"
data = first + zstd("-c")
for path in [boot, *glob.glob(fs + "/boot/initrd.img-*")]:
    open(path, "wb").write(data)
EOF
  }
  # For a fault: an initramfs with one file more, in an archive of its own before the image's two, in
  # both its places as above.
  add_to_initramfs() { # the file's path, its content
    python3 - "$fs" "$1" "$2" << 'EOF' && record_boot
import glob, sys
fs, path, text = sys.argv[1], sys.argv[2].encode(), sys.argv[3].encode() + b"\n"
pad = lambda part: part + b"\0" * (-len(part) % 4)
def entry(path, mode, text):
    # inode, mode, uid, gid, links, mtime, size, four device numbers, the path's length, no checksum
    fields = (0, mode, 0, 0, 1, 0, len(text), 0, 0, 0, 0, len(path) + 1, 0)
    return pad(b"070701" + b"".join(b"%08X" % f for f in fields) + path + b"\0") + pad(text)
archive = entry(path, 0o100644, text) + entry(b"TRAILER!!!", 0, b"")
for path in [fs + "/boot/firmware/initramfs_2712", *glob.glob(fs + "/boot/initrd.img-*")]:
    data = open(path, "rb").read()
    open(path, "wb").write(archive + data)
EOF
  }
  # The source tree hooks, in their directory, as rpi-image-gen runs them.
  opens() { # what Chromium opens by name, as the build records it and ci.sh judges it; field or test
    mkdir -p "$w/record" && bash ./preimage80-record-contents "$w/m" "$w/record" &&
      bash /pi/check-opens.sh "$1" "$w/record/chromium-opens.actual" 2>&1 | sed "s/^/tinnox: $1 build: /"
  }
  everything() { bash ./postbuild50-check-contents "$w/m" && bash ./postbuild60-check-pi5 "$w/m" && opens "$1"; }
  run_one() { # name, commands
    local name=$1 snippet=$2 out rc=0 fs=$w/m app=$w/app build=field want='' refusal section
    local contents=() # what runs of the source tree hooks, for the lines they run for
    # A fault named `test: ...` is planted in the test image, any other in the field image.
    if [[ $name == 'test: '* ]]; then build='test'; fi
    # `name => text`: the refusal must hold the text.
    if [[ $name == *' => '* ]]; then want=${name#* => }; fi
    name=${name%% => *}
    section=${name#test: }
    case $section in
      baseline | EXPECT-PASS*) contents=(everything "$build") ;;
      pkg:*) contents=(bash ./postbuild50-check-contents "$w/m" --only packages) ;;
      pi5:*) contents=(bash ./postbuild60-check-pi5 "$w/m") ;;
      'dangling: opens: '*) contents=(opens "$build") ;;
      priv:* | paths:* | content:* | units:* | dangling:*)
        section=${section#dangling: }
        contents=(bash ./postbuild50-check-contents "$w/m" --only "${section%%:*}")
        ;;
    esac
    unmount
    rm -rf $w/up $w/work $w/upd $w/workd $w/m $w/app $w/env $w/record
    mkdir -p $w/up $w/work $w/upd $w/workd $w/m
    mount -t overlay overlay -o lowerdir=$w/$build/lower,upperdir=$w/up,workdir=$w/work $w/m &&
      mount -t overlay overlay -o lowerdir=$w/$build/lowerdata,upperdir=$w/upd,workdir=$w/workd $w/m/data || {
      echo "NOT RUN (no overlay): $name"
      bad=$((bad + 1))
      return
    }
    cp -a $w/$build/appbase $w/app
    if ! (cd $w/m && eval "$snippet"); then
      echo "PLANT FAILED: $name"
      bad=$((bad + 1))
      unmount
      return
    fi
    out=$(
      settings $build
      export IGconf_tinnox_app_dir=$w/app
      # shellcheck disable=SC1091 # written by a fault that sets a build switch
      if [[ -f $w/env ]]; then source $w/env; fi
      LAYER_DOTD=$recipe/layer/tinnox-base.d bash $recipe/layer/tinnox-base.d/hooks/postbuild10-check-variant $w/m 2>&1 &&
        LAYER_DOTD=$recipe/layer/tinnox-supervisor.d bash $recipe/layer/tinnox-supervisor.d/hooks/postbuild20-check-supervisor $w/m 2>&1 &&
        LAYER_DOTD=$recipe/layer/tinnox-setup.d bash $recipe/layer/tinnox-setup.d/hooks/postbuild30-check-setup $w/m 2>&1 &&
        if ((${#contents[@]})); then (cd $recipe/hooks && "${contents[@]}" 2>&1); fi &&
        LAYER_DOTD=$recipe/layer/tinnox-base.d bash $recipe/layer/tinnox-base.d/hooks/late/preimage90-check-cmdline $w/m 2>&1 &&
        LAYER_DOTD=$recipe/layer/tinnox-base.d bash $recipe/layer/tinnox-base.d/hooks/late/preimage91-check-configtxt $w/m 2>&1
    ) || rc=$?
    unmount
    if [[ ${name#test: } == baseline || ${name#test: } == EXPECT-PASS* ]]; then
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
      # Any newer fault by the text it names.
      elif [[ -n $want && $refusal != *"$want"* ]]; then
        echo "REFUSED FOR ANOTHER REASON: $name (not \"$want\"): $(printf '%s' "$refusal" | cut -c1-220)"
        bad=$((bad + 1))
      else
        echo "caught: $name: $(printf '%s' "$refusal" | cut -c1-220)"
        caught=$((caught + 1))
      fi
    fi
  }

  while IFS='|' read -r name snippet; do
    [[ -z $name || $name == '#'* ]] && continue
    selected "$only" "$name" || continue
    run_one "$name" "$snippet"
    # A copy that fails without a fault would make every fault look caught. Both copies' lines come
    # first in the list.
    if [[ ${name#test: } == baseline ]] && ((bad > 0)); then
      echo "test-guards: the copy without a fault does not pass: no fault was planted"
      return 1
    fi
  done < <(faults)
  echo "test-guards: planted faults: $caught caught, $passed passed as they should, $bad wrong"
  ((bad == 0 && caught > 0 && passed > 0))
}

if [ "${1:-}" = --in-container ]; then
  in_container "$2"
  exit $?
fi
only=
[ $# -ne 2 ] || [ "$1" != --only ] || only=$2
[ $# -eq 0 ] || [ -n "$only" ] || {
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

fail() {
  echo "test-guards.sh: $*" >&2
  exit 1
}
for build in field test; do
  [ -f "$here/out/$build/tinnox-player-$build.img" ] && [ -f "$here/out/$build/config.yaml" ] ||
    fail "no $build image in $here/out/$build: run infra/player-image/ci.sh check first"
done
# A prefix no fault has would test nothing and pass.
list=$'\n'$(faults)
rest=$only,
while [ -n "$only" ] && [ -n "$rest" ]; do
  prefix=${rest%%,*}
  rest=${rest#*,}
  [[ -n $prefix && ($list == *$'\n'"$prefix: "* || $list == *$'\n'"test: $prefix: "*) ]] || fail "--only: no fault's name starts with '$prefix: '"
done
# A fault without a text counts as caught by any guard. The 516 that came before the form
# `name => text` have none; the number goes down with one that is removed or gets its text, never up.
# None of them is a `test: ` or `step4: ` one, so such a fault without a text is refused by its name.
# The number does not see an old one removed and one of another prefix without a text added together.
without_text() {
  faults | sed -e '/^$/d' -e '/^#/d' -e 's/|.*//' | grep -vE '^(test: )?(baseline$|EXPECT-PASS: )' | grep -vE ' => .'
}
bare=$(without_text | grep -E '^(test|step4): ')
[ -z "$bare" ] || fail "a fault that names no text of its refusal (its line starts \`name => text|\`): $bare"
bare=$(without_text | grep -c '')
[ "$bare" -eq 516 ] || fail "$bare faults name no text of their refusal, not 516: a new fault's line starts \`name => text|\`"
# What CI plants (ci.sh's one line with --only) is every prefix whose faults name a text.
# shellcheck disable=SC2016 # ci.sh's line, unexpanded
in_ci=$(sed -n 's/^ *"$here\/test-guards\.sh" --only \([a-z0-9,]*\)$/\1/p' "$here/ci.sh" | tr ',' '\n' | LC_ALL=C sort)
with_text=$(faults | sed -e '/^#/d' -e 's/|.*//' | grep -E ' => .' | sed -e 's/^test: //' -e 's/: .*//' | LC_ALL=C sort -u)
[ "$in_ci" = "$with_text" ] ||
  fail "ci.sh runs --only $(printf '%s' "$in_ci" | tr '\n' ','); the prefixes whose faults name a text are $(printf '%s' "$with_text" | tr '\n' ',')"
command -v docker > /dev/null || fail "needs docker"
repo=$(cd "$here/../.." && pwd)
api=$(sed -n 's/^  api_origin: *//p' "$here/recipe/config/tinnox-common.yaml")
commit=$(git -C "$here" describe --always --dirty --abbrev=12 2> /dev/null || echo unknown)
built=$(sed -n 's/^  IGconf_artefact_version: //p' "$here/out/field/config.yaml")
built_test=$(sed -n 's/^  IGconf_artefact_version: //p' "$here/out/test/config.yaml")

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

echo "test-guards.sh: commit $commit, against the field image built from $built and the test image built from $built_test"
[ "$commit" = "$built" ] && [ "$commit" = "$built_test" ] ||
  echo "test-guards.sh: an image was not built from this tree as it is now; build both again for a result that speaks for this commit"

# Throwaway trust files (their private keys are deleted): for the refusals of part 1 and the
# faults of part 2.
"$here/make-throwaway-trust.sh" "$inputs/trustdev" development "$api" > /dev/null
"$here/make-throwaway-trust.sh" "$inputs/trustother" root "$api" > /dev/null
"$here/make-throwaway-trust.sh" "$inputs/trustelsewhere" root https://app.other.tinnox-one.com.au > /dev/null

# Part 1. Each command must fail and say why, and must not reach docker (but those that say so):
# the first directory on its PATH holds a `docker` that only fails.
mkdir "$inputs/bin" "$inputs/empty"
printf '#!/bin/sh\necho "test-guards: docker was reached" >&2\nexit 97\n' > "$inputs/bin/docker"
chmod 755 "$inputs/bin/docker"
wrong=0
refuses() { # name, a text the output must hold, then the command with its environment
  local name=$1 want=$2 out rc=0
  [ -z "$only" ] || return 0
  shift 2
  out=$(env -u TINNOX_FILE_HOST -u TINNOX_FACTORY_SEQUENCE -u TINNOX_TRUST_DIR -u TINNOX_TRUST_DEVELOPMENT_ROOT \
    -u TINNOX_SSH_PUBKEY -u TINNOX_RELEASE_TAG -u TINNOX_RELEASE_PUBKEY -u TINNOX_HOSTNAME -u TINNOX_WIFI_SAE -u TINNOX_TOUCH -u TINNOX_PACKAGE_NAMES TINNOX_WIFI_FILE=none \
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
# The lock is taken in the build's containers, so this one reaches docker: the command of each
# `docker run` of build.sh (the build, then the wipe of its exit trap), as build.sh gives it, run
# beside a process that holds the lock, with no recipe, volume or privilege. The files of the build
# that holds it must still be there after each: a lock taken after the clean-up refuses with the same
# words, and build.sh drops the wipe's output and status, so the shim leaves the fact in a file.
# The command is what follows the builder's id (sha256:...), which build.sh runs in place of the
# builder's name; a `docker run` of an image by its name is not judged, and so not refused.
docker=$(command -v docker)
mkdir "$inputs/lockbin"
cat > "$inputs/lockbin/docker" << EOF
#!/bin/sh
[ "\$1" = run ] || exec "$docker" "\$@"
until [ \$# -eq 0 ] || [ "\${1#sha256:}" != "\$1" ]; do shift; done
if [ \$# -lt 2 ]; then
  echo "test-guards: a docker run of build.sh without an image's id (sha256:...) and a command after it: not judged" >> "$inputs/lockbin/removed"
  exit 97
fi
builder=\$1
shift
rc=0
"$docker" run --rm --network none --env VARIANT=field "\$builder" \\
  bash -c '
    mkdir -p /work/field/chroot-held /work/field/image-held /work/field/deploy-held || exit 97
    exec 8> /work/.lock-field && flock 8 || exit 97
    rc=0
    "\$@" || rc=\$?
    for kind in chroot image deploy; do
      [ -d "/work/field/\$kind-held" ] && continue
      echo "test-guards: the refused build removed \$kind-held, a file of the running build" >&2
      exit 97
    done
    exit "\$rc"' - "\$@" || rc=\$?
[ "\$rc" -ne 97 ] ||
  echo "test-guards: files of the running build did not outlive the refused build's container command: \$1" >> "$inputs/lockbin/removed"
exit "\$rc"
EOF
chmod 755 "$inputs/lockbin/docker"
# shellcheck disable=SC2016 # the inner sh expands them
refuses "build.sh: a second build of the variant" 'another build of field is running' \
  PATH="$inputs/lockbin:$PATH" TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$plain" \
  sh -c '"$1" field; rc=$?; ! cat "$2" 2> /dev/null || exit 97; exit "$rc"' - "$here/build.sh" "$inputs/lockbin/removed"
refuses "ci.sh release: no file host" 'TINNOX_FILE_HOST must name' "$here/ci.sh" release
refuses "ci.sh release: an http file host" 'must be an https address' TINNOX_FILE_HOST=http://files.example.com "$here/ci.sh" release
refuses "ci.sh release: the placeholder host" 'which is never resolved' TINNOX_FILE_HOST=https://player-releases.invalid "$here/ci.sh" release
refuses "ci.sh release: localhost" 'is the device itself' TINNOX_FILE_HOST=https://localhost/releases "$here/ci.sh" release
refuses "ci.sh release: 127.0.0.1" 'is the device itself' TINNOX_FILE_HOST=https://127.0.0.1:8443 "$here/ci.sh" release
refuses "ci.sh release: ::1" 'is the device itself' 'TINNOX_FILE_HOST=https://[::1]/releases' "$here/ci.sh" release
refuses "ci.sh release: a user in the file host" 'must not name a user' TINNOX_FILE_HOST=https://user@localhost/ "$here/ci.sh" release
refuses "ci.sh release: no factory sequence" 'TINNOX_FACTORY_SEQUENCE must be set' TINNOX_FILE_HOST=$host "$here/ci.sh" release
refuses "ci.sh release: no tag" 'TINNOX_RELEASE_TAG must be' TINNOX_FILE_HOST=$host TINNOX_FACTORY_SEQUENCE=2 "$here/ci.sh" release
refuses "ci.sh release: a difference in the package names let through" 'TINNOX_PACKAGE_NAMES is set' \
  TINNOX_PACKAGE_NAMES=notice TINNOX_FILE_HOST=$host TINNOX_FACTORY_SEQUENCE=2 "$here/ci.sh" release
refuses "ci.sh release: TINNOX_PACKAGE_NAMES set to nothing" 'TINNOX_PACKAGE_NAMES is set' \
  TINNOX_PACKAGE_NAMES='' TINNOX_FILE_HOST=$host TINNOX_FACTORY_SEQUENCE=2 "$here/ci.sh" release
refuses "ci.sh check: TINNOX_PACKAGE_NAMES not its one value" 'TINNOX_PACKAGE_NAMES must be notice or not set' \
  TINNOX_PACKAGE_NAMES=off "$here/ci.sh" check
# The size budget (check-size.sh), judged from a copy with a budget of its own to plant in. With
# --enforce, because ci.sh only reports it for now.
accepts() { # name, a text the output must hold, then the command
  local name=$1 want=$2 out rc=0
  [ -z "$only" ] || return 0
  shift 2
  out=$("$@" 2>&1) || rc=$?
  if [ "$rc" -eq 0 ] && printf '%s\n' "$out" | grep -qF -- "$want"; then
    echo "passed as it should: $name"
  else
    echo "WRONGLY REFUSED: $name (exit $rc, or not \"$want\"): $(printf '%s\n' "$out" | tail -n 2 | cut -c1-200)"
    wrong=$((wrong + 1))
  fi
}
size=$inputs/size
mkdir -p "$size/recipe/policy"
cp "$here/check-size.sh" "$size/"
cp "$here/recipe/policy/size.budget" "$size/recipe/policy/"
built_size=$here/out/field/inspection.txt
planted_size() { # a name, a sed program: the field image's inspection after it
  sed "$2" "$built_size" > "$size/$1.txt"
  echo "$size/$1.txt"
}
over=$(planted_size over 's/^\(root partition size: .*, files \)[0-9.]*/\199999.0/')
warned=$(awk '$1 == "field" && $2 == "root_content_mib_max" { print $3 + 1 }' "$here/recipe/policy/size.budget")
dd if=/dev/zero of="$size/big.img.gz" bs=1 count=1 seek=4294967295 2> /dev/null # 4 GiB, all but one byte a hole
accepts "check-size.sh: the field image as built" 'size budget: field: root content: ' "$size/check-size.sh" --enforce field "$built_size"
refuses "check-size.sh: more content than the limit" 'FAIL: root content: 99999.0 MiB, past the limit of ' \
  "$size/check-size.sh" --enforce field "$over"
refuses "check-size.sh: less free space than the limit" 'FAIL: root free space: 1.0 MiB, past the limit of ' \
  "$size/check-size.sh" --enforce field "$(planted_size full 's/^\(root partition size: .*, free \)[0-9.]*/\11.0/')"
refuses "check-size.sh: more on the boot partition than the limit" 'FAIL: boot content: 500.0 MiB, past the limit of ' \
  "$size/check-size.sh" --enforce field "$(planted_size boot 's/^\(boot partition size: .*, files \)[0-9.]*/\1500.0/')"
refuses "check-size.sh: a larger download than the limit" 'FAIL: download: 4096.0 MiB, past the limit of ' \
  "$size/check-size.sh" --enforce field "$built_size" "$size/big.img.gz"
refuses "check-size.sh: no size section in the inspection" 'FAIL: the inspection has no figure for the root content' \
  "$size/check-size.sh" --enforce field "$(planted_size without '/^== size$/,/^$/d')"
refuses "check-size.sh: a build the budget does not know" 'FAIL: unknown build' "$size/check-size.sh" --enforce factory "$built_size"
accepts "check-size.sh: content between the warning and the limit" "WARNING: root content: $warned MiB, past the warning at " \
  "$size/check-size.sh" --enforce field "$(planted_size warned "s/^\\(root partition size: .*, files \\)[0-9.]*/\\1$warned/")"
accepts "check-size.sh: a field root that is half empty" 'WARNING: the content shrank: shrink the partition' \
  "$size/check-size.sh" --enforce field "$(planted_size empty 's/^root partition size: [0-9.]* \(.*, free \)[0-9.]*/root partition size: 4000.0 \12000.0/')"
accepts "check-size.sh: more content than the limit, reported only" 'report only: nothing is refused' "$size/check-size.sh" field "$over"
sed -i.whole '/^field *boot_content_mib_max /d' "$size/recipe/policy/size.budget"
refuses "check-size.sh: a line the budget lacks" "has not one line 'field boot_content_mib_max " \
  "$size/check-size.sh" --enforce field "$built_size"
# The package names (check-names.sh), judged from the field image's own manifest and inspection with
# one thing changed.
names=$inputs/names
mkdir "$names"
built_names=$here/out/field/manifest
list=recipe/policy/packages-field.names
abi=$(sed -n 's/^kernel release: //p' "$built_size")
printf 'zz-planted\t1.0\n' | cat "$built_names" - > "$names/more"
sed "/^wget$(printf '\t')/d" "$built_names" > "$names/less"
sed "s/$abi/6.99.0+rpt-rpi-2712/" "$built_names" > "$names/newer"
accepts "check-names.sh: the field image as built" "package names: field: as $list" "$here/check-names.sh" field "$built_names" "$built_size"
refuses "check-names.sh: a package more" "on the image, not in $list: zz-planted; in $list, not on the image: none" \
  "$here/check-names.sh" field "$names/more" "$built_size"
refuses "check-names.sh: a package less" "on the image, not in $list: none; in $list, not on the image: wget" \
  "$here/check-names.sh" field "$names/less" "$built_size"
refuses "check-names.sh: the field image held to the test build's names" 'not on the image: avahi-daemon ' \
  "$here/check-names.sh" test "$built_names" "$built_size"
refuses "check-names.sh: an inspection without the kernel's release" 'does not name one kernel release' \
  "$here/check-names.sh" field "$built_names" "$(planted_size norelease '/^kernel release: /d')"
refuses "check-names.sh: a build recipe/policy has no names for" 'unknown build' "$here/check-names.sh" factory "$built_names" "$built_size"
accepts "check-names.sh: a newer kernel, in both its names" "package names: field: as $list" \
  "$here/check-names.sh" field "$names/newer" "$(planted_size newer "s/^kernel release: .*/kernel release: 6.99.0+rpt-rpi-2712/")"
accepts "check-names.sh: a package more, as a notice" "::warning title=Package names of the field image::on the image, not in $list: zz-planted; " \
  "$here/check-names.sh" --notice field "$names/more" "$built_size"
# What Chromium opens by name (check-opens.sh), judged from the field image's own record with one
# thing changed. The build refuses a library that is gone; this sees the names.
opens=$inputs/opens
mkdir "$opens"
built_opens=$here/out/field/chromium-opens.actual
needs=recipe/policy/runtime-needs.list
printf 'absent libplanted.so.7\n' | cat "$built_opens" - > "$opens/more"
sed '/ libsoda\.so$/d' "$built_opens" > "$opens/less"
sed 's/^absent libGL\.so\.1$/there libGL.so.1/' "$built_opens" > "$opens/turned"
accepts "check-opens.sh: the field image as built" "Chromium's libraries: field: as $needs" "$here/check-opens.sh" field "$built_opens"
refuses "check-opens.sh: a name nobody reviewed" "on the image, not in $needs: absent libplanted.so.7; in $needs, not so on the image: none" \
  "$here/check-opens.sh" field "$opens/more"
refuses "check-opens.sh: a reviewed name that is gone" "on the image, not in $needs: none; in $needs, not so on the image: absent libsoda.so" \
  "$here/check-opens.sh" field "$opens/less"
refuses "check-opens.sh: an absent library that turned up" "on the image, not in $needs: there libGL.so.1; in $needs, not so on the image: absent libGL.so.1" \
  "$here/check-opens.sh" field "$opens/turned"
refuses "check-opens.sh: an image without the record" 'no record of what Chromium opens' "$here/check-opens.sh" field "$opens/none"
refuses "check-opens.sh: a build recipe/policy is not for" 'unknown build' "$here/check-opens.sh" factory "$built_opens"
accepts "check-opens.sh: a name nobody reviewed, as a notice" "::warning title=Library names of Chromium in the field image::on the image, not in $needs: absent libplanted.so.7; " \
  "$here/check-opens.sh" --notice field "$opens/more"
# The dpkg filters an image must have (expected-filters.sh), from a planted trim layer.
filters=$inputs/filters
mkdir -p "$filters/out/planted" "$filters/out/lost" "$filters/recipe/layer"
cp "$here/expected-filters.sh" "$filters/"
printf '  IGconf_layer_base: tinnox-base\n  IGconf_layer_trim_planted: tinnox-trim-planted\n' > "$filters/out/planted/config.yaml"
printf '  IGconf_layer_trim_lost: tinnox-trim-lost\n' > "$filters/out/lost/config.yaml"
printf 'mmdebstrap:\n  dpkgopts:\n    # why\n    - path-exclude=/usr/share/man/*\n    - path-include=/usr/share/man/x*\n' \
  > "$filters/recipe/layer/tinnox-trim-planted.yaml"
# shellcheck disable=SC2016 # the inner sh expands it
accepts "expected-filters.sh: a trim layer's filters, in order" 'path-exclude=/usr/share/man/* path-include=/usr/share/man/x* .' \
  sh -c 'said=$("$1" planted) && printf "%s\n." "$said" | tr "\n" " "' - "$filters/expected-filters.sh"
refuses "expected-filters.sh: a trim layer with no file" 'was built with tinnox-trim-lost, which has no file' "$filters/expected-filters.sh" lost
refuses "expected-filters.sh: an image without its settings" 'expected-filters.sh: no ' "$filters/expected-filters.sh" nowhere
# What a pull request keeps (keep-metadata.sh): no image, whatever it is compressed with or called,
# and nothing of local/wifi.env, judged beside a planted one. After a refusal the folder is empty; a
# folder that is not one of ci.sh's keeps what it holds.
keep=$inputs/keep
mkdir -p "$keep/release" "$keep/local" "$keep/link" "$keep/player.img.work"
ln -s ../other "$keep/link/metadata"
ln -s ../release "$keep/player.img.work/release"
cp "$here/keep-metadata.sh" "$keep/"
for f in x.img x.img.gz x.img.xz x.img.zst x.img.zst.sha256 x.manifest.txt; do echo "$f" > "$keep/release/$f"; done
printf 'WIFI_SSID=Planted network\r\nWIFI_PASSWORD=planted.password\r\n' > "$keep/local/wifi.env"
cat > "$keep/run" << 'EOF_KEEP'
#!/bin/sh
# <a file of the metadata folder>, <what it holds>, and the two folders when they are others than
# release and metadata: keep-metadata.sh, then the names of what is kept
cd "$(dirname "$0")" && rm -rf metadata other && mkdir metadata other || exit 97
release=${3:-release} metadata=${4:-metadata}
case $2 in
  9M) dd if=/dev/zero of="$metadata/$1" bs=1048576 count=9 2> /dev/null ;;
  *) printf '%s\n' "$2" > "$metadata/$1" ;;
esac
rc=0
said=$(./keep-metadata.sh "$release" "$metadata" 2>&1) || rc=$?
echo "$said:" $(ls -A "$metadata/") . # in one line, for the text that must be in it
exit "$rc"
EOF_KEEP
chmod 755 "$keep/run"
accepts "keep-metadata.sh: an image, by any compression's name, is not copied" 'files, no image: notes.md x.img.zst.sha256 x.manifest.txt .' \
  "$keep/run" notes.md 'planted-password, and a Planted Network'
accepts "keep-metadata.sh: a release folder under a folder named like an image" 'files, no image: notes.md x.img.zst.sha256 x.manifest.txt .' \
  "$keep/run" notes.md none player.img.work/release
refuses "keep-metadata.sh: a folder of another name, with a file of 9 MiB" 'other is not a folder named metadata, or is a link; nothing is copied or deleted: x.bin .' \
  "$keep/run" x.bin 9M release other
refuses "keep-metadata.sh: a link named metadata, to a folder with a file of 9 MiB" 'link/metadata is not a folder named metadata, or is a link; nothing is copied or deleted: x.bin .' \
  "$keep/run" x.bin 9M release link/metadata
refuses "keep-metadata.sh: a file of 9 MiB" 'over 8388608 bytes, so it may be an image: metadata/x.bin; nothing is kept: .' "$keep/run" x.bin 9M
mkdir -p "$keep/nested/folder"
refuses "keep-metadata.sh: a file that cannot be copied" 'nested/folder could not be copied; nothing is kept: .' "$keep/run" notes.md none nested
refuses "keep-metadata.sh: the Wi-Fi network's name" "holds local/wifi.env's WIFI_SSID: metadata/notes.md; nothing is kept: ." "$keep/run" notes.md 'on Planted network, 5 GHz'
refuses "keep-metadata.sh: the Wi-Fi key" "holds local/wifi.env's WIFI_PASSWORD: metadata/notes.md; nothing is kept: ." "$keep/run" notes.md 'psk=planted.password'
# And all that a failed run uploads went through it: ci.sh's own run_test, around a test that leaves
# one verdict and fails; no line of ci.sh that writes into the metadata folder itself; and the boot
# test's own boot(), whose words for a guest that gave no report go into the verdicts, with a QEMU
# that only leaves a line in the guest's log.
cat > "$keep/test" << 'EOF_KEEP'
#!/bin/bash
# <ci.sh>, <the verdict>: what run_test says, then the names of what is kept
cd "$(dirname "$0")" && rm -rf metadata texts out && mkdir -p metadata texts out/tests/field || exit 97
rc=0
said=$(bash -euo pipefail -c '
  here=. label=x texts=texts metadata=metadata
  eval "$(sed -n "/^fail() {/,/^}/p; /^run_test() {/,/^}/p" "$1")"
  run_test field boot sh -c "echo \"\$1\" > out/tests/field/boot.tests.txt; exit 1" - "$2"' - "$1" "$2" 2>&1) || rc=$?
echo $said: $(ls -A metadata) . # in one line, for the text that must be in it
exit "$rc"
EOF_KEEP
cat > "$keep/boot" << 'EOF_KEEP'
#!/bin/bash
# <boot/in-container.sh>: what boot() says of a guest that ended without a report
cd "$(dirname "$0")" || exit 97
results=. prefix=boot limit=1 memory=1 cmdline='' why=''
timeout() { echo 'a line of the guest' > ./boot.serial.log; }
eval "$(sed -n '/^boot() {/,/^}/p' "$1")"
boot > boot.said && exit 97
echo "$why."
EOF_KEEP
chmod 755 "$keep/test" "$keep/boot"
refuses "ci.sh: a failed test, whose verdicts are kept" "the field image fails its test 'boot' (sh): tinnox-player-field-x.tests.txt ." \
  "$keep/test" "$here/ci.sh" 'FAIL  planted'
refuses "ci.sh: a failed test with the Wi-Fi key in a verdict" "holds local/wifi.env's WIFI_PASSWORD: metadata/tinnox-player-field-x.tests.txt; nothing is kept ci.sh: what the field image's test 'boot' left is not kept; the test ended with status 1: ." \
  "$keep/test" "$here/ci.sh" 'FAIL  psk=planted.password'
# shellcheck disable=SC2016 # ci.sh's own text, and the inner sh expands $1
accepts "ci.sh: only keep-metadata.sh writes into the metadata folder" 'no other line' \
  sh -c '! grep -nE "(>|(cp|mv|tee|ln|install) .*) *\"?\\\$\{?(ci/)?metadata" "$1" && echo no other line' - "$here/ci.sh"
accepts "test-boot.sh: a boot with no report, of which the verdicts say no line of the guest" 'the guest ended without a report.' \
  "$keep/boot" "$here/boot/in-container.sh"
# A hook that the runner of rpi-image-gen passes over is a refused build. The docker of these runs
# the build's command as build.sh gives it, on a copy of the recipe with one thing changed, with a
# stand-in for rpi-image-gen: the pinned commit's own runner, phase by phase, over the layers that the
# two configs name, with every hook's text taken out and its name, place and mode kept. So what is
# judged is what that runner does. The wipe of build.sh's exit trap has nothing to do here.
hooks=$inputs/hooks
mkdir "$hooks" "$hooks/bin"
cat > "$hooks/rpi-image-gen" << 'EOF'
#!/bin/bash
set -eu
[ "$1 $2 $4" = 'build -S -c' ] || exit 97
export SRCROOT=$3 IGTOP=/tmp/upstream IGconf_target_path=/tmp IGconf_target_dir=/tmp \
  IGconf_image_outputdir=/tmp IGconf_deploy_dir=/tmp
mkdir -p "$IGTOP/builtin" # without its hooks, but for what a fault puts in the recipe's upstream/
[ ! -d "$SRCROOT/upstream" ] || mv "$SRCROOT/upstream" "$IGTOP/builtin/hooks"
ln -s /opt/rpi-image-gen/lib "$IGTOP/lib"
find -L "$SRCROOT" -path '*/hooks/*' -type f | while IFS= read -r hook; do
  printf '#!/bin/true\n' > "$hook"
done
sed -n 's/^ *[a-z0-9_]*: \(tinnox-[a-z0-9-]*\)$/\1/p' "$SRCROOT/config/tinnox-common.yaml" "$SRCROOT/config/$5" |
  while IFS= read -r layer; do
    find "$SRCROOT/layer" "$SRCROOT/image" -name "$layer.yaml" -printf "$layer:1.0.0:%p:%p:none:/tmp\n"
  done > /tmp/layer.plan
for phase in prebuild setup extract essential customize cleanup postbuild sbom preimage postimage finalize deploy; do
  /opt/rpi-image-gen/bin/runner "$phase" /tmp/layer.plan
done
EOF
cat > "$hooks/bin/docker" << EOF
#!/bin/sh
[ "\$1" = run ] || exec "$docker" "\$@"
variant=
until [ \$# -eq 0 ] || [ "\${1#sha256:}" != "\$1" ]; do
  case \$1 in VARIANT=*) variant=\$1 ;; esac
  shift
done
[ \$# -ge 2 ] || exit 97
[ "\$2" != flock ] || exit 0
exec "$docker" run --rm --network none --tmpfs /work --tmpfs /out --env "\$variant" --env OVERRIDES= --env WIFI_SAE=off --env OWNER=0:0 \\
  --volume "$hooks/recipe:/opt/tinnox-recipe:ro" \\
  --volume "$hooks/rpi-image-gen:/opt/rpi-image-gen/rpi-image-gen:ro" "\$@"
EOF
# build.sh for a variant (the first argument) on the recipe after a command (the second) in it.
cat > "$hooks/run" << EOF
#!/bin/sh
rm -rf "$hooks/recipe" && cp -R "$here/recipe" "$hooks/recipe" && (cd "$hooks/recipe" && eval "\$2") || exit 97
unset TINNOX_HOSTNAME TINNOX_FACTORY_SEQUENCE TINNOX_WIFI_SAE TINNOX_TOUCH
export TINNOX_FILE_HOST=$host TINNOX_TRUST_DIR="$plain" TINNOX_SSH_PUBKEY="$hooks/key.pub" TINNOX_WIFI_FILE=none
PATH="$hooks/bin:\$PATH" exec "$here/build.sh" "\$1"
EOF
chmod 755 "$hooks/rpi-image-gen" "$hooks/bin/docker" "$hooks/run"
echo 'ssh-ed25519 planted' > "$hooks/key.pub"
# With every hook run the build goes on, to where the image would be: the stand-in makes none.
for variant in field test; do
  # shellcheck disable=SC2016 # the inner sh expands them
  accepts "build.sh: every hook of the $variant build run" "build.sh: every hook of the recipe for the $variant build was run (" \
    sh -c 'out=$("$1" "$2" true 2>&1); echo "$out"; echo "$out" | grep -q "build.sh: no image in "' - "$hooks/run" "$variant"
done
refuses "build.sh: a guard that is not executable" 'the hook hooks/postbuild50-check-contents was not run' \
  "$hooks/run" field 'chmod 644 hooks/postbuild50-check-contents'
refuses "build.sh: a guard with an underscore in its name" 'the hook hooks/postbuild60_check-pi5 was not run' \
  "$hooks/run" field 'mv hooks/postbuild60-check-pi5 hooks/postbuild60_check-pi5'
refuses "build.sh: a guard whose name has no phase" 'the hook layer/tinnox-setup.d/hooks/check-setup was not run' \
  "$hooks/run" field 'cd layer/tinnox-setup.d/hooks && mv postbuild30-check-setup check-setup'
refuses "build.sh: a guard that is a link to nothing" 'the hook layer/tinnox-supervisor.d/hooks/postbuild20-check-supervisor was not run' \
  "$hooks/run" field 'ln -sf absent layer/tinnox-supervisor.d/hooks/postbuild20-check-supervisor'
refuses "build.sh: a guard that is a link to a folder" 'the hook layer/tinnox-setup.d/hooks/postbuild30-check-setup was not run' \
  "$hooks/run" field 'cd layer/tinnox-setup.d && mkdir none && rm hooks/postbuild30-check-setup && ln -s ../none hooks/postbuild30-check-setup'
refuses "build.sh: a guard that is not executable, in a hooks folder that is a link" 'the hook layer/tinnox-setup.d/hooks/postbuild30-check-setup was not run' \
  "$hooks/run" field 'cd layer/tinnox-setup.d && mv hooks h2 && ln -s h2 hooks && chmod 644 h2/postbuild30-check-setup'
refuses "build.sh: a hook of rpi-image-gen itself that is not executable" 'the runner passed over a hook' \
  "$hooks/run" field 'mkdir upstream && touch upstream/customize60-initramfs-tools'
refuses "build.sh: a hook of rpi-image-gen itself with an underscore in its name" 'the runner passed over a hook' \
  "$hooks/run" field 'mkdir upstream && touch upstream/customize60_initramfs-tools && chmod 755 upstream/*'
refuses "build.sh: a guard in a folder the runner does not read" 'the hook hooks/late/postbuild50-check-contents was not run' \
  "$hooks/run" field 'mkdir hooks/late && mv hooks/postbuild50-check-contents hooks/late/'
refuses "build.sh: a guard whose layer no config names" 'the hook layer/tinnox-setup.d/hooks/postbuild30-check-setup was not run' \
  "$hooks/run" field "sed -i.old '/^  setup: tinnox-setup\$/d' config/tinnox-common.yaml"
refuses "build.sh: a guard that is not executable, its layer named by the test build's config too" 'the hook layer/tinnox-setup.d/hooks/postbuild30-check-setup was not run' \
  "$hooks/run" field 'chmod 644 layer/tinnox-setup.d/hooks/postbuild30-check-setup && echo "  setup: tinnox-setup" >> config/tinnox-test.yaml'
refuses "build.sh: a late guard that is not executable, on the test build" 'the hook layer/tinnox-base.d/hooks/late/preimage91-check-configtxt was not run' \
  "$hooks/run" test 'chmod 644 layer/tinnox-base.d/hooks/late/preimage91-check-configtxt'
refuses "build.sh: a hook of the test build alone that is not executable" 'the hook layer/tinnox-test-access.d/hooks/customize20-wifi was not run' \
  "$hooks/run" test 'chmod 644 layer/tinnox-test-access.d/hooks/customize20-wifi'
rm -rf "$inputs/bin" "$inputs/lockbin" "$inputs/empty" "$size" "$names" "$opens" "$filters" "$keep" "$hooks"
if [ -z "$only" ]; then
  echo "test-guards.sh: refusals before a build: $wrong wrong"
else
  echo "test-guards.sh: refusals before a build: not run (--only $only)"
fi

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
# The id that `docker build` prints is run, not the name, which another checkout can give to its
# own builder at any moment (build.sh says more).
builder=$(BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker build --quiet --tag tinnox-player-image-builder - < "$here/Dockerfile")
ran=yes
rc=0
docker run --rm --privileged --name "$container" --volume /w \
  --volume "$here:/pi:ro" --volume "$inputs:/in:ro" \
  "$builder" bash /pi/test-guards.sh --in-container "$only" &
wait $! || rc=$?
ran=no

echo
if [ "$rc" -eq 0 ] && [ "$wrong" -eq 0 ]; then
  echo "test-guards.sh: passed${only:+ --only $only, not the whole,} for commit $commit (the field image built from $built, the test image from $built_test)"
else
  echo "test-guards.sh: FAILED for commit $commit: see the lines NOT REFUSED, MISSED, WRONGLY REFUSED, REFUSED FOR ANOTHER REASON or PLANT FAILED above"
  exit 1
fi
