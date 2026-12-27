#!/usr/bin/env bash
# Says whether the firewall rules loaded in this server's kernel are those of a firewall.nft file.
#   loaded-rules.sh <firewall.nft>     exit 0 when they are; 1 when not, with one line of why
#
# A unit that is "active" and a file that is the right one do not prove what the kernel holds: a
# reload can fail, and root can change a table by hand. So the file is loaded once more under a
# scratch table name, both tables are listed chain by chain by the same nft, and the two listings
# must be equal. The scratch table holds the same rules, so while it exists (a moment) nothing
# more is let through; it is deleted again whatever happens.
#
# Not compared: the sets "resolvers" and "provider", which follow the network (addresses.sh).
# infra/deploy/release.sh runs this before anything stops; firewall-check.sh tries it.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

[ "$#" -eq 1 ] || {
  echo 'usage: loaded-rules.sh <firewall.nft>' >&2
  exit 2
}
readonly REAL=tinnox_data_fetcher
readonly SCRATCH=tinnox_data_fetcher_check

listing() {
  local chain
  for chain in from_fetcher forward input; do
    nft list chain inet "$1" "$chain"
  done
  nft list set inet "$1" inside
}

have=$(listing "$REAL" 2>/dev/null) || {
  echo 'the table of the firewall around the data fetcher is not loaded, or lacks a chain'
  exit 1
}
trap 'nft delete table inet "$SCRATCH" 2>/dev/null || true' EXIT
sed "s/$REAL/$SCRATCH/g" "$1" | nft -f -
want=$(listing "$SCRATCH" | sed "s/$SCRATCH/$REAL/g")
[ "$have" = "$want" ] || {
  echo 'the rules loaded on this server are not those of the file'
  exit 1
}
