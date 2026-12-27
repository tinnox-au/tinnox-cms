#!/usr/bin/env bash
# Says whether the firewall rules loaded in this server's kernel are those of a firewall.nft file.
#   loaded-rules.sh <firewall.nft>     exit 0 when they are; 1 when not, with one line of why
#
# A unit that is "active" and a file that is the right one do not prove what the kernel holds: a
# reload can fail, and root can change a table by hand. So the file is loaded once more under a
# scratch table name, both tables are listed by the same nft, and the two listings must be
# equal: the whole table without the elements of its sets (its flags, every chain with its
# hook, priority, policy and rules in order, every set's type and flags), and the elements of
# the set "inside". The scratch table's own sets are empty, so while it exists (a moment) it
# lets nothing through, and it can only drop more. It is deleted again when this script ends;
# one that a kill left behind is replaced by the next comparison. A listing that nft cannot
# give is a failure, never an empty text that equals another.
#
# Not compared: the elements of the sets "resolvers" and "provider", which follow the network
# (addresses.sh). A release empties "provider" and fills it anew (infra/deploy/release.sh).
# infra/deploy/release.sh runs this before anything stops; firewall-check.sh tries it.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

[ "$#" -eq 1 ] || {
  echo 'usage: loaded-rules.sh <firewall.nft>' >&2
  exit 2
}
readonly REAL=tinnox_data_fetcher
readonly SCRATCH=tinnox_data_fetcher_check

# The table without its sets' elements (-t), then the one set whose elements are rules.
listing() {
  nft -t list table inet "$1" || return 1
  nft list set inet "$1" inside || return 1
}

# One comparison at a time: the scratch table has one name. It waits half a minute for another
# one to end, no longer: a comparison that cannot be made is a failure. The lock file is root's
# alone: an account that could read it could hold the lock, and so keep every start of the
# data fetcher refused.
readonly LOCK=/run/tinnox-data-fetcher-rules.lock
umask 077
exec 8>"$LOCK"
chmod 600 "$LOCK"
flock -w 30 8 || {
  echo 'another comparison of the rules did not end in time'
  exit 1
}

have=$(listing "$REAL" 2>/dev/null) || {
  echo 'the table of the firewall around the data fetcher is not loaded'
  exit 1
}
trap 'nft delete table inet "$SCRATCH" 2>/dev/null || true' EXIT
sed "s/$REAL/$SCRATCH/g" "$1" | nft -f - || {
  echo 'the file could not be loaded for the comparison'
  exit 1
}
want=$(listing "$SCRATCH") || {
  echo 'the comparison could not list the rules of the file'
  exit 1
}
want=${want//$SCRATCH/$REAL}
[ -n "$have" ] && [ "$have" = "$want" ] || {
  echo 'the rules loaded on this server are not those of the file'
  exit 1
}
