#!/usr/bin/env bash
# Keeps two sets of the data fetcher's firewall (firewall.nft) in step with the network. Run as
# root by tinnox-data-fetcher-addresses.timer, and once after the firewall is loaded.
#
#   resolvers  the name servers of the server: the nameserver lines of its resolver file.
#   provider   the addresses the weather provider's one fixed name answers with now. Each stays
#              for a day after it was last seen, so an address the provider rotates away from
#              and back to is still there, and one it has left for good goes.
#
# A firewall cannot match a host name, so this is how "the weather provider only" is kept. What
# it reads is the server's own resolver's answer. An address is checked to be a plain IPv4
# address before it reaches nft; whether it is public is not checked here, because the firewall
# drops every inside address before it consults the set.
#
# It first looks at the rules themselves (loaded-rules.sh). If the kernel does not hold the rules
# of the file beside this script, because somebody flushed the ruleset, changed the table by
# hand or restarted another firewall unit, it loads the file again. If that does not work, it
# stops the data fetcher: its unit, and the container by name. So no data fetcher runs for more
# than about two minutes behind rules that are not the file's (its service ends a run that
# hangs after a minute and a half, and the comparison waits half a minute for another one).
#
# It also keeps the data fetcher and its unit in step. If the unit is enabled and not running
# (the firewall unit was stopped and came back, or failed at a boot and was repaired), it
# starts it, once the rules hold. If the unit is not running and is not meant to, it stops the
# container by name, in case anything else started it.
#
# When it cannot fill the sets (no answer), they keep what they had and the unit fails, so the
# journal says so. With an empty "provider" the data fetcher reaches nothing and its self-test
# says "provider".
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
readonly here
readonly TABLE='inet tinnox_data_fetcher'
# The same names as in tinnox-data-fetcher.service and infra/deploy/compose.data-fetcher.yml.
readonly UNIT=tinnox-data-fetcher.service
readonly CONTAINER=tinnox-cms-data-fetcher

rules_hold() { bash "$here/loaded-rules.sh" "$here/firewall.nft" >/dev/null 2>&1; }
if ! rules_hold; then
  echo 'the firewall rules in the kernel are not those of the file: loading the file again' >&2
  if ! nft -f "$here/firewall.nft" || ! rules_hold; then
    echo 'the rules could not be loaded: stopping the data fetcher' >&2
    systemctl stop "$UNIT" || true
    docker stop --time 5 "$CONTAINER" >/dev/null 2>&1 || true
    exit 1
  fi
fi

# The same name as WEATHER_HOST in apps/data-fetcher/src/weather-api.ts.
readonly PROVIDER=api.weatherapi.com
readonly KEEP=1d
readonly IPV4='^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])$'

# systemd-resolved's stub listens on loopback, which a container cannot use: Docker then takes
# the real servers from this file, and so does this script.
resolver_file=/etc/resolv.conf
if grep -Eq '^nameserver[[:space:]]+127\.' "$resolver_file" && [ -r /run/systemd/resolve/resolv.conf ]; then
  resolver_file=/run/systemd/resolve/resolv.conf
fi

only_ipv4() { grep -E "$IPV4" | sort -u; }
resolvers=$(awk '$1 == "nameserver" { print $2 }' "$resolver_file" | only_ipv4 | grep -Ev '^127\.' || true)
provider=$(getent ahostsv4 "$PROVIDER" | awk '{ print $1 }' | only_ipv4 || true)
have=$(nft list set $TABLE provider | grep -Eo '([0-9]+\.){3}[0-9]+' | sort -u || true)

[ -n "$resolvers" ] || { echo "no IPv4 name server in $resolver_file" >&2; exit 1; }

# One transaction: a packet never meets a half-written set. An address that is already in
# "provider" is taken out and put back, which is how its day starts again.
{
  echo "flush set $TABLE resolvers"
  echo "add element $TABLE resolvers { $(echo "$resolvers" | paste -sd, -) }"
  for address in $provider; do
    if echo "$have" | grep -qxF "$address"; then
      echo "delete element $TABLE provider { $address }"
    fi
    echo "add element $TABLE provider { $address timeout $KEEP }"
  done
} | nft -f -

# The data fetcher runs under its unit or not at all.
if ! command -v systemctl >/dev/null 2>&1; then
  : # the sandbox of firewall-check.sh has no systemd; a server always has
elif ! systemctl is-active --quiet "$UNIT"; then
  if systemctl is-enabled --quiet "$UNIT" 2>/dev/null; then
    echo 'the data fetcher is enabled and not running: starting it' >&2
    systemctl start "$UNIT" || true
  else
    docker stop --time 5 "$CONTAINER" >/dev/null 2>&1 || true
  fi
fi

[ -n "$provider" ] || { echo "no IPv4 address for the weather provider's name" >&2; exit 1; }
