#!/usr/bin/env bash
# Puts the firewall around the data fetcher on a server, once, before weather is switched on
# there (docs/portal-v2/stage-c-outside-data-apps.md section 5.4, rule 11). A person runs it as
# root on the server, from the release directory of a release that carries this folder
# (/var/lib/tinnox/releases/<commit>/data-fetcher/install.sh), through Systems Manager. A
# release never runs it: infra/deploy/release.sh only checks that it was run and that the rules
# on the server are the ones of the release.
#
# It installs nftables if the server has none, checks that this server's nft takes the rules and
# its kernel loads them, copies the rules, the scripts and the units, and starts the timer.
# Running it again replaces the files and loads the rules again; it must be run again from the
# release directory of every later release that changes one of the files it installs, because
# a release with weather on compares them (infra/aws/README.md, section 6). It never restarts
# Docker, and no unit of Docker's or of the CMS depends on anything here: only the data
# fetcher's own unit does, and a release enables that one, not this script. Its last step runs
# the two-minute job once, and that job starts a data fetcher whose unit a release has enabled
# and that is not running, also one a person stopped by hand without disabling it.
#
# To take the firewall away again (weather must be switched off first, by a release):
#   systemctl disable --now tinnox-data-fetcher.service tinnox-data-fetcher-addresses.timer
#   systemctl disable --now tinnox-data-fetcher-firewall.service
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

[ "$(id -u)" -eq 0 ] || { echo 'run as root' >&2; exit 1; }
command -v nft >/dev/null || dnf -y install nftables
# Before anything is installed: does this server's nft take the rules, and does its kernel
# load them? They are loaded from here first, so the files on the server never say more than
# the kernel holds.
nft -c -f "$here/firewall.nft"
nft -f "$here/firewall.nft"

install -d -m 0755 /etc/tinnox/data-fetcher
install -m 0644 "$here/firewall.nft" /etc/tinnox/data-fetcher/firewall.nft
install -m 0755 "$here/addresses.sh" "$here/loaded-rules.sh" /etc/tinnox/data-fetcher/
install -m 0644 "$here/tinnox-data-fetcher-firewall.service" \
  "$here/tinnox-data-fetcher-addresses.service" "$here/tinnox-data-fetcher-addresses.timer" \
  "$here/tinnox-data-fetcher.service" /etc/systemd/system/
# An earlier form of this script made Docker require the firewall unit. Nothing does any more.
rm -f /etc/systemd/system/docker.service.d/20-tinnox-data-fetcher.conf

systemctl daemon-reload
# reload-or-restart: a second run loads the new rules; the first one starts the unit.
systemctl reload-or-restart tinnox-data-fetcher-firewall.service
bash /etc/tinnox/data-fetcher/loaded-rules.sh /etc/tinnox/data-fetcher/firewall.nft
systemctl enable tinnox-data-fetcher-firewall.service tinnox-data-fetcher-addresses.timer
systemctl start tinnox-data-fetcher-addresses.timer
echo 'the firewall around the data fetcher is loaded'
if systemctl start tinnox-data-fetcher-addresses.service; then
  nft list table inet tinnox_data_fetcher
else
  echo 'WARNING: the two address sets could not be filled (see: journalctl -u tinnox-data-fetcher-addresses).' >&2
  echo 'Until they are, the data fetcher reaches nothing and its self-test fails. The timer tries again every two minutes.' >&2
  exit 1
fi
