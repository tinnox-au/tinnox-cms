#!/bin/sh
# The inside of firewall-check.sh: run as root in a throwaway container that has no network of
# its own. See that file for what is built and checked.
set -eu
UNIT=/unit
TRY="$UNIT/check/try.mjs"
LISTEN="$UNIT/check/listen.mjs"
MAIN=/app/apps/data-fetcher/src/main.ts
failures=0

# --- the sandbox -------------------------------------------------------------------------------
# "Here" plays the server. F is the data fetcher's container on its bridge, A the API's container
# on the edge bridge, W the world beyond the server's own interface.
ip link add br-tnx-fetch type bridge
ip addr add 172.30.8.1/29 dev br-tnx-fetch
ip -6 addr add fd00:8::1/64 dev br-tnx-fetch nodad
ip link set br-tnx-fetch up
ip netns add F
ip link add fetch0 type veth peer name eth0 netns F
ip link set fetch0 master br-tnx-fetch
ip link set fetch0 up
ip -n F link set lo up
ip -n F addr add 172.30.8.2/29 dev eth0
ip -n F -6 addr add fd00:8::2/64 dev eth0 nodad
ip -n F link set eth0 up
ip -n F route add default via 172.30.8.1
ip -n F -6 route add default via fd00:8::1

ip link add br-edge type bridge
ip addr add 172.30.0.1/29 dev br-edge
ip link set br-edge up
ip netns add A
ip link add edge0 type veth peer name eth0 netns A
ip link set edge0 master br-edge
ip link set edge0 up
ip -n A link set lo up
ip -n A addr add 172.30.0.3/29 dev eth0
ip -n A link set eth0 up
ip -n A route add default via 172.30.0.1

ip netns add W
ip link add up0 type veth peer name w0 netns W
ip addr add 10.20.1.7/24 dev up0
ip -6 addr add fd00:1::7/64 dev up0 nodad
ip link set up0 up
ip -n W link set lo up
ip -n W link set w0 up
# The router, the database, the resolver and one more inside host.
for address in 10.20.1.254 10.20.1.9 10.20.1.2 10.20.1.3; do ip -n W addr add "$address/24" dev w0; done
ip -n W -6 addr add fd00:1::254/64 dev w0 nodad
# The metadata service, the weather provider, another public host, a public IPv6 host.
for address in 169.254.169.254 93.184.216.34 8.8.4.4; do ip -n W addr add "$address/32" dev lo; done
ip -n W -6 addr add 2001:db8:99::1/128 dev lo nodad
ip -n W route add 172.30.0.0/16 via 10.20.1.7
ip -n W -6 route add fd00:8::/64 via fd00:1::7
ip route add default via 10.20.1.254
ip -6 route add default via fd00:1::254

# The edge's published port on every address of the server, and its SSH port.
node "$LISTEN" tcp:443 tcp6:443 tcp:22 &
ip netns exec A node "$LISTEN" tcp:4000 &
ip netns exec W node "$LISTEN" tcp:443 tcp6:443 tcp:80 tcp:5432 tcp:53 udp:53 &
sleep 1

# --- helpers -----------------------------------------------------------------------------------
check() { # what, wanted, kind, host, port
  got=$(ip netns exec F node "$TRY" "$3" "$4" "$5")
  if [ "$got" = "$2" ]; then
    printf '   ok    %-46s %s\n' "$1" "$got"
  else
    printf '   WRONG %-46s %s, wanted %s\n' "$1" "$got" "$2"
    failures=$((failures + 1))
  fi
}
self_test() { # prints the data fetcher's own self-test line, run in F as a deployment runs it
  ip netns exec F env NODE_ENV=production WEATHER_API_KEY=SANDBOXkey0123456789 \
    DATA_FETCHER_MUST_NOT_REACH=10.20.1.7:443,10.20.1.9:5432 \
    node --disable-warning=ExperimentalWarning "$MAIN" --self-test || true
}
wanted() { # what, text, pattern that must match
  if printf '%s' "$2" | grep -Eq "$3"; then
    printf '   ok    %s\n' "$1"
  else
    printf '   WRONG %s: %s\n' "$1" "$2"
    failures=$((failures + 1))
  fi
}

echo '1. no firewall: everything the data fetcher must not reach, it reaches'
check 'its gateway (the edge port)' connected tcp 172.30.8.1 443
check 'the server'"'"'s own address' connected tcp 10.20.1.7 443
check 'the server'"'"'s SSH port' connected tcp 10.20.1.7 22
check 'the database' connected tcp 10.20.1.9 5432
check 'the metadata service' connected tcp 169.254.169.254 80
check 'the API on the edge network' connected tcp 172.30.0.3 4000
check 'another public host' connected tcp 8.8.4.4 443
check 'the weather provider' connected tcp 93.184.216.34 443
check 'the resolver, UDP' answered udp 10.20.1.2 53
check 'the gateway over IPv6' connected tcp fd00:8::1 443
check 'a public host over IPv6' connected tcp 2001:db8:99::1 443
line=$(self_test)
wanted 'the self-test fails and names gateway, metadata and both named places' "$line" \
  '"failed":\[.*"gateway".*"metadata".*"named_0".*"named_1"'

echo '2. the firewall loaded, its sets still empty: nothing is reached'
nft -f "$UNIT/firewall.nft"
check 'the weather provider' silent tcp 93.184.216.34 443
check 'the resolver, UDP' silent udp 10.20.1.2 53
check 'the database' silent tcp 10.20.1.9 5432
check 'its gateway' silent tcp 172.30.8.1 443

echo '3. the sets filled by addresses.sh: the provider and the resolver, and nothing else'
"$UNIT/addresses.sh"
check 'the weather provider, port 443' connected tcp 93.184.216.34 443
check 'the resolver, UDP 53' answered udp 10.20.1.2 53
check 'the resolver, TCP 53' connected tcp 10.20.1.2 53
check 'the weather provider, port 80' silent tcp 93.184.216.34 80
check 'the resolver, port 443' silent tcp 10.20.1.2 443
check 'another inside host, UDP 53' silent udp 10.20.1.3 53
check 'its gateway (the edge port)' silent tcp 172.30.8.1 443
check 'the server'"'"'s own address' silent tcp 10.20.1.7 443
check 'the server'"'"'s SSH port' silent tcp 10.20.1.7 22
check 'the database' silent tcp 10.20.1.9 5432
check 'the metadata service' silent tcp 169.254.169.254 80
check 'the API on the edge network' silent tcp 172.30.0.3 4000
check 'another public host' silent tcp 8.8.4.4 443
check 'the gateway over IPv6' silent tcp fd00:8::1 443
check 'a public host over IPv6' silent tcp 2001:db8:99::1 443
line=$(self_test)
# The provider cannot be proved here: the sandbox has no real resolver or certificate.
wanted 'the self-test finds every place silent (only "provider" is left)' "$line" '"failed":\["provider"\]'
# The rest of the server is untouched: the API's container still reaches out.
got=$(ip netns exec A node "$TRY" tcp 8.8.4.4 443)
wanted 'another container is not judged by these rules' "$got" '^connected$'

echo '4. a false DNS answer puts inside addresses into the provider set: still nothing inside'
nft add element inet tinnox_data_fetcher provider '{ 10.20.1.9 timeout 1d, 169.254.169.254 timeout 1d, 172.30.0.3 timeout 1d }'
check 'the database, port 443' silent tcp 10.20.1.9 443
check 'the database, port 5432' silent tcp 10.20.1.9 5432
check 'the metadata service, port 443' silent tcp 169.254.169.254 443
check 'the API on the edge network' silent tcp 172.30.0.3 4000

echo '5. loaded again (a restart): the sets are empty until addresses.sh has run, twice over'
nft -f "$UNIT/firewall.nft"
check 'the weather provider' silent tcp 93.184.216.34 443
"$UNIT/addresses.sh"
"$UNIT/addresses.sh"
check 'the weather provider' connected tcp 93.184.216.34 443
check 'the database' silent tcp 10.20.1.9 5432
wanted 'the provider set holds the one address, with a time limit' \
  "$(nft list set inet tinnox_data_fetcher provider)" '93\.184\.216\.34 timeout 1d'

echo '6. loaded-rules.sh: are the rules in the kernel those of the file?'
loaded() { # what, wanted exit status
  status=0
  "$UNIT/loaded-rules.sh" "$UNIT/firewall.nft" >/dev/null 2>&1 || status=$?
  wanted "$1" "$status" "^$2\$"
}
loaded 'yes, as loaded from the file' 0
nft add rule inet tinnox_data_fetcher from_fetcher tcp dport 443 accept
loaded 'no: a rule was added by hand after the final drop' 1
nft -f "$UNIT/firewall.nft"
nft insert rule inet tinnox_data_fetcher from_fetcher tcp dport 443 accept
loaded 'no: a rule was put in front' 1
nft -f "$UNIT/firewall.nft"
nft flush chain inet tinnox_data_fetcher input
loaded 'no: the path to the server itself was emptied' 1
nft -f "$UNIT/firewall.nft"
nft add element inet tinnox_data_fetcher inside '{ 8.8.4.4 }' 2>/dev/null || true
nft delete element inet tinnox_data_fetcher inside '{ 10.0.0.0/8 }'
loaded 'no: an inside range was taken out' 1
nft -f "$UNIT/firewall.nft"
nft add table inet tinnox_data_fetcher '{ flags dormant; }'
loaded 'no: the table was put to sleep (no rule of it is in force)' 1
nft -f "$UNIT/firewall.nft"
nft add chain inet tinnox_data_fetcher extra
loaded 'no: a chain was added' 1
nft -f "$UNIT/firewall.nft"
nft delete rule inet tinnox_data_fetcher from_fetcher handle "$(nft -a list chain inet tinnox_data_fetcher from_fetcher | sed -n 's/.*@provider tcp dport 443 accept # handle \([0-9]*\)/\1/p')"
nft delete set inet tinnox_data_fetcher provider
nft add set inet tinnox_data_fetcher provider '{ type ipv4_addr; flags interval, timeout; }'
nft add rule inet tinnox_data_fetcher from_fetcher ip daddr @provider tcp dport 443 accept
loaded 'no: the provider set was remade to take whole ranges' 1
nft delete table inet tinnox_data_fetcher
loaded 'no: the table is gone' 1
nft -f "$UNIT/firewall.nft"
"$UNIT/addresses.sh"
loaded 'yes again after a reload, whatever the address sets hold' 0
wanted 'the scratch table is gone afterwards' "$(nft list tables)" '^table inet tinnox_data_fetcher$'
check 'the weather provider, still' connected tcp 93.184.216.34 443
check 'the database, still' silent tcp 10.20.1.9 5432

echo '7. the two-minute job: rules that are gone or changed are loaded again; if they cannot be, the data fetcher is stopped'
# Stand-ins for the two commands the job uses: they only write down what they were asked to do.
# Asked how a unit is, systemctl answers from three files: is the data fetcher's unit running,
# is it enabled (a second answer, if given, for the second time it is asked), is Docker running.
cat > /usr/bin/systemctl <<'STUB'
#!/bin/sh
case "$1" in
  is-active)
    case "$3" in docker.service) exit "$(cat /tmp/docker-active)" ;; *) exit "$(cat /tmp/unit-active)" ;; esac ;;
  is-enabled)
    answer=$(sed -n 1p /tmp/unit-enabled)
    [ "$(wc -l < /tmp/unit-enabled)" -lt 2 ] || sed -i 1d /tmp/unit-enabled
    exit "$answer" ;;
esac
echo "systemctl $*" >> /tmp/asked
STUB
printf '#!/bin/sh\necho "docker $*" >> /tmp/asked\n' > /usr/bin/docker
chmod +x /usr/bin/systemctl /usr/bin/docker
state() { # unit running (0 yes), unit enabled (0 yes; "0 1": yes, then no), Docker running (0 yes)
  echo "$1" > /tmp/unit-active
  printf '%s\n' "$2" | tr ' ' '\n' > /tmp/unit-enabled
  echo "$3" > /tmp/docker-active
  : > /tmp/asked
}
asked() { tr '\n' ';' < /tmp/asked; }
state 0 0 0
nft delete table inet tinnox_data_fetcher
check 'the database, with the table gone' connected tcp 10.20.1.9 5432
"$UNIT/addresses.sh"
loaded 'the job loaded the rules again' 0
check 'the database, after the job' silent tcp 10.20.1.9 5432
check 'the weather provider, after the job' connected tcp 93.184.216.34 443
nft insert rule inet tinnox_data_fetcher from_fetcher tcp dport 5432 accept
check 'the database, with a rule put in front by hand' connected tcp 10.20.1.9 5432
"$UNIT/addresses.sh"
check 'the database, after the job' silent tcp 10.20.1.9 5432
wanted 'nothing was stopped while the rules could be loaded' "asked:$(asked)" '^asked:$'
wanted 'the lock of the comparison is root'"'"'s alone' "$(stat -c %a /run/tinnox-data-fetcher-rules.lock)" '^600$'
# A folder whose rules cannot be loaded: the job must stop the data fetcher and fail.
mkdir /tmp/broken && cp "$UNIT/addresses.sh" "$UNIT/loaded-rules.sh" /tmp/broken/
printf 'table inet tinnox_data_fetcher {\n  chain broken {\n    this is no rule\n  }\n}\n' > /tmp/broken/firewall.nft
status=0
/tmp/broken/addresses.sh >/dev/null 2>&1 || status=$?
wanted 'with rules that cannot be loaded the job fails' "$status" '^1$'
wanted 'and stops the unit and the container by name' "$(asked)" \
  '^systemctl stop tinnox-data-fetcher.service;docker stop --time 5 tinnox-cms-data-fetcher;$'
state 0 0 3
/tmp/broken/addresses.sh >/dev/null 2>&1 || true
wanted 'with Docker stopped by a person it stops the unit and does not talk to Docker' "$(asked)" \
  '^systemctl stop tinnox-data-fetcher.service;$'
# The unit enabled and not running, with rules that hold: the job starts it. Not enabled and
# not running: the job stops the unit and the container by name, whoever started it.
nft -f "$UNIT/firewall.nft"
state 3 0 0
"$UNIT/addresses.sh" 2>/dev/null
wanted 'an enabled unit that is not running is started' "$(asked)" \
  '^systemctl start tinnox-data-fetcher.service;$'
state 3 '0 1' 0
"$UNIT/addresses.sh" 2>/dev/null
wanted 'a unit that was disabled while the job started it is stopped again' "$(asked)" \
  '^systemctl start tinnox-data-fetcher.service;systemctl stop tinnox-data-fetcher.service;$'
state 3 1 0
"$UNIT/addresses.sh"
wanted 'a unit that is not meant to run is stopped, and the container by name' "$(asked)" \
  '^systemctl stop tinnox-data-fetcher.service;docker stop --time 5 tinnox-cms-data-fetcher;$'
# A person has stopped Docker: the job starts and stops nothing, so Docker stays down.
state 3 0 3
"$UNIT/addresses.sh"
wanted 'with Docker stopped, an enabled unit is not started' "asked:$(asked)" '^asked:$'
state 3 1 3
"$UNIT/addresses.sh"
wanted 'with Docker stopped, nothing is asked of Docker' "asked:$(asked)" '^asked:$'
# The sets cannot be filled (no name server): the job fails, and still keeps the unit in step.
state 3 0 0
cp /etc/resolv.conf /tmp/resolv.conf
: > /etc/resolv.conf
status=0
"$UNIT/addresses.sh" 2>/dev/null || status=$?
wanted 'with no name server the job fails' "$status" '^1$'
wanted 'and has still started the enabled unit' "$(asked)" '^systemctl start tinnox-data-fetcher.service;$'
cat /tmp/resolv.conf > /etc/resolv.conf
rm -f /usr/bin/systemctl /usr/bin/docker
nft -f "$UNIT/firewall.nft"
"$UNIT/addresses.sh"

echo '8. a published port rewritten to another container, as Docker may carry it: the path to the server itself is still tried'
# Port 443 of the gateway now goes to the API's container (forwarded), port 1 to the server.
nft add table ip sandbox_nat
nft add chain ip sandbox_nat prerouting '{ type nat hook prerouting priority -100; }'
nft add rule ip sandbox_nat prerouting ip daddr 172.30.8.1 tcp dport 443 dnat to 172.30.0.3:4000
check 'the gateway, published port (forwarded, dropped)' silent tcp 172.30.8.1 443
check 'the gateway, a port published for nobody' silent tcp 172.30.8.1 1
nft flush chain inet tinnox_data_fetcher input
check 'the published port, with the path to the server emptied' silent tcp 172.30.8.1 443
check 'the unpublished port, with the path to the server emptied' refused tcp 172.30.8.1 1
line=$(self_test)
# The gateway's published port stays silent (it is forwarded, and that path still holds); the
# unpublished port and the server's own address answer, and so the open path is found.
wanted 'the self-test finds the open path by the unpublished port, not by the published one' "$line" \
  '"failed":\["provider","gateway_unpublished","named_0"\],"answered":\["gateway_unpublished","named_0"\]'
nft delete table ip sandbox_nat
nft -f "$UNIT/firewall.nft"
"$UNIT/addresses.sh"

if [ "$failures" -eq 0 ]; then
  echo 'firewall check passed'
else
  echo "firewall check FAILED: $failures wrong"
  exit 1
fi
