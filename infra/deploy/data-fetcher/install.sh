#!/usr/bin/env bash
# Puts the firewall around the data fetcher on a server, once, before weather is switched on
# there (docs/portal-v2/stage-c-outside-data-apps.md section 5.4, rule 11). A person runs it as
# root on the server, from the release directory of a release that carries this folder
# (/var/lib/tinnox/releases/<commit>/data-fetcher/install.sh), through Systems Manager. A
# release never runs it: infra/deploy/release.sh only checks that it was run and that the rules
# on the server are the ones of the release.
#
# It installs nftables if the server has none, copies the rules and the units, loads the rules
# and starts the timer. It does not restart Docker: the drop-in that makes Docker require the
# firewall counts from Docker's next start. Running it again replaces the files and reloads.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

[ "$(id -u)" -eq 0 ] || { echo 'run as root' >&2; exit 1; }
command -v nft >/dev/null || dnf -y install nftables

install -d -m 0755 /etc/tinnox/data-fetcher /etc/systemd/system/docker.service.d
install -m 0644 "$here/firewall.nft" /etc/tinnox/data-fetcher/firewall.nft
install -m 0755 "$here/addresses.sh" /etc/tinnox/data-fetcher/addresses.sh
install -m 0644 "$here/tinnox-data-fetcher-firewall.service" \
  "$here/tinnox-data-fetcher-addresses.service" "$here/tinnox-data-fetcher-addresses.timer" \
  /etc/systemd/system/
install -m 0644 "$here/docker-dropin.conf" \
  /etc/systemd/system/docker.service.d/20-tinnox-data-fetcher.conf

systemctl daemon-reload
systemctl enable tinnox-data-fetcher-firewall.service tinnox-data-fetcher-addresses.timer
# reload-or-restart: a second run loads the new rules; the first one starts the unit.
systemctl reload-or-restart tinnox-data-fetcher-firewall.service
systemctl start tinnox-data-fetcher-addresses.timer
systemctl start tinnox-data-fetcher-addresses.service || true
nft list table inet tinnox_data_fetcher
echo 'the firewall around the data fetcher is loaded'
