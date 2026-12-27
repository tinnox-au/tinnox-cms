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
# When it cannot work (no table, no answer), the sets keep what they had and the unit fails, so
# the journal says so. With an empty "provider" the data fetcher reaches nothing and its
# self-test says "provider".
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

readonly TABLE='inet tinnox_data_fetcher'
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

[ -n "$provider" ] || { echo "no IPv4 address for the weather provider's name" >&2; exit 1; }
