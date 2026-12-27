#!/usr/bin/env bash
# Puts the firewall around the data fetcher on a server, once, before weather is switched on
# there (docs/portal-v2/stage-c-outside-data-apps.md section 5.4, rule 11). A person runs it as
# root on the server, from the release directory of a release that carries this folder
# (/var/lib/tinnox/releases/<commit>/data-fetcher/install.sh), through Systems Manager. A
# release never runs it: infra/deploy/release.sh only checks that it was run and that the rules
# on the server are the ones of the release.
#
# It installs nftables if the server has none, checks that this server's nft takes the rules,
# copies the rules and the units, loads the rules and starts the timer. Only when the rules are
# loaded does it install the drop-in that makes Docker require the firewall, so a server that
# cannot load them is left as it was and still starts Docker at its next boot. It does not
# restart Docker: the drop-in counts from Docker's next start. Running it again replaces the
# files and reloads.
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

install -d -m 0755 /etc/tinnox/data-fetcher /etc/systemd/system/docker.service.d
install -m 0644 "$here/firewall.nft" /etc/tinnox/data-fetcher/firewall.nft
install -m 0755 "$here/addresses.sh" /etc/tinnox/data-fetcher/addresses.sh
install -m 0644 "$here/tinnox-data-fetcher-firewall.service" \
  "$here/tinnox-data-fetcher-addresses.service" "$here/tinnox-data-fetcher-addresses.timer" \
  /etc/systemd/system/

systemctl daemon-reload
# reload-or-restart: a second run loads the new rules; the first one starts the unit.
systemctl reload-or-restart tinnox-data-fetcher-firewall.service
nft list table inet tinnox_data_fetcher >/dev/null
systemctl enable tinnox-data-fetcher-firewall.service tinnox-data-fetcher-addresses.timer

# Last, and only now that the rules are loaded: Docker requires the unit from its next start.
install -m 0644 "$here/docker-dropin.conf" \
  /etc/systemd/system/docker.service.d/20-tinnox-data-fetcher.conf
systemctl daemon-reload

systemctl start tinnox-data-fetcher-addresses.timer
echo 'the firewall around the data fetcher is loaded, and Docker requires it from its next start'
if systemctl start tinnox-data-fetcher-addresses.service; then
  nft list table inet tinnox_data_fetcher
else
  echo 'WARNING: the two address sets could not be filled (see: journalctl -u tinnox-data-fetcher-addresses).' >&2
  echo 'Until they are, the data fetcher reaches nothing and its self-test fails. The timer tries again every two minutes.' >&2
  exit 1
fi
