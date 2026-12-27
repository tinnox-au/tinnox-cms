#!/usr/bin/env bash
# Tries the firewall around the data fetcher (firewall.nft, addresses.sh) on a real Linux kernel,
# without a server (docs/portal-v2/stage-c-outside-data-apps.md section 5.4, rule 11; threats O6
# and O25).
#   infra/deploy/data-fetcher/firewall-check.sh <data fetcher image>
#
# One throwaway container with no network of its own (--network none) becomes a sandbox of
# network namespaces: the "server" with the data fetcher's bridge, the data fetcher's container,
# the API's container on the edge bridge, and a world beyond with a database, a resolver, the
# metadata address, the weather provider and other hosts, inside and public, IPv4 and IPv6.
# Nothing leaves the sandbox; the addresses in it are stand-ins.
#
# check/inside.sh then tries every path from the data fetcher's namespace in eight parts: with
# no firewall (everything is reached, so a later silence means something), with the rules and
# empty sets, with the sets filled, with inside addresses forced into the provider's set, after
# a reload, the comparison of the loaded rules with their file, the two-minute job that loads
# them again or stops the data fetcher, and a published port rewritten to another container.
# It also runs the data fetcher's own self-test, as a deployment runs it, with and without the
# firewall.
#
# What it does not prove: Docker's own rules beside these, Amazon Linux's nft and kernel, the
# order of the units at a boot, and how Docker's resolver sends a container's questions on.
# Those are for the test server (section 5.8).
set -euo pipefail
[ "$#" -eq 1 ] || {
  echo 'usage: infra/deploy/data-fetcher/firewall-check.sh <data fetcher image>' >&2
  exit 2
}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The data fetcher's image with the tools of the sandbox added, as root.
sandbox="tinnox-data-fetcher-firewall-check:$$"
docker build --quiet --tag "$sandbox" - >/dev/null <<DOCKERFILE
FROM $1
USER 0:0
# util-linux for the flock a server has (the image's own takes no time limit).
RUN apk add --no-cache nftables iproute2 bash util-linux
DOCKERFILE
trap 'rm -rf "$work"; docker image rm -f "$sandbox" >/dev/null 2>&1 || true' EXIT

# What addresses.sh reads on a server: the resolver file, and the provider's name. The file is
# writable inside: part 7 empties it once, to try the job with no name server.
printf 'nameserver 10.20.1.2\n' >"$work/resolv.conf"

docker run --rm --network none \
  --cap-add NET_ADMIN --cap-add SYS_ADMIN --security-opt apparmor=unconfined \
  --sysctl net.ipv4.ip_forward=1 --sysctl net.ipv6.conf.all.forwarding=1 \
  --sysctl net.ipv6.conf.all.disable_ipv6=0 --sysctl net.ipv6.conf.default.disable_ipv6=0 \
  --add-host api.weatherapi.com:93.184.216.34 \
  --volume "$work/resolv.conf:/etc/resolv.conf" --volume "$here:/unit:ro" \
  --entrypoint /unit/check/inside.sh "$sandbox"
