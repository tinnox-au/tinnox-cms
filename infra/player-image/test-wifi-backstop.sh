#!/usr/bin/env bash
# Tests the Wi-Fi backstop's decisions (README.md sections 15.1 and 15.3), without a device:
# recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/wifi-backstop runs under dash,
# as on the device, in a debian:trixie container, with nmcli, journalctl, systemctl, sleep and
# date replaced by stubs that play a scenario one 30 s check (a tick) at a time: wlan0's state and
# whether the kernel logged the chip's fault, per tick, and which action, if any, connects it. Each
# scenario must lead to exactly the actions it lists, at the ticks it lists (up = a profile brought
# up, reload and wpa2 = the driver reloaded through tinnox-wifi-driver@reload or @wpa2).
#
#   infra/player-image/test-wifi-backstop.sh
#
# Not covered: the path where the kernel command line sets the driver's features (the test build),
# since the container's /proc/cmdline is the Docker host's; NetworkManager, the kernel and the
# driver themselves (the bench run of README.md 15.3). ci.sh check runs it. Needs Docker.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
backstop=$here/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/wifi-backstop
# debian:trixie, as the Dockerfile pins it.
image=debian:trixie@sha256:3cda3ca472ce45507a5109c6a3907093e24d9ae67d55954c9a07a45665dafba2

docker run --rm -i --network none -v "$backstop:/backstop:ro" "$image" bash -s << 'INNER'
set -euo pipefail
mkdir -p /stubs /s
# A tick is one 30 s check; sleep ends the run after the scenario's last tick.
cat > /stubs/sleep << 'EOF'
#!/bin/sh
t=$(($(cat /s/tick) + 1)); echo "$t" > /s/tick
if [ "$t" -gt "$(cat /s/max)" ]; then kill -TERM "$PPID"; fi
exit 0
EOF
cat > /stubs/date << 'EOF'
#!/bin/sh
echo $((1000000 + $(cat /s/tick) * 30))
EOF
# The tick's line of /s/states: "<wlan0 state> <fault: yes or no>".
cat > /stubs/journalctl << 'EOF'
#!/bin/sh
line=$(sed -n "$(cat /s/tick)p" /s/states)
case $line in *yes) echo 'ieee80211 phy0: brcmf_cyw_mgmt_tx: TX Auth frame operation is failed: status=10)' ;; esac
exit 0
EOF
cat > /stubs/nmcli << 'EOF'
#!/bin/sh
case "$*" in
   *"connection show"*) [ -e /s/no-profile ] || echo '11111111-2222-3333-4444-555555555555:802-11-wireless:yes:0' ;;
   *"device show wlan0"*)
      if [ -e /s/fixed ]; then echo '100 (connected)'; else echo "$(sed -n "$(cat /s/tick)p" /s/states | cut -d' ' -f1) (state)"; fi ;;
   *"connection up"*)
      echo "up@$(cat /s/tick)" >> /s/log
      if [ "$(cat /s/fix)" = up ]; then touch /s/fixed; exit 0; fi
      exit 1 ;;
esac
EOF
cat > /stubs/systemctl << 'EOF'
#!/bin/sh
mode=${2#tinnox-wifi-driver@}; mode=${mode%.service}
echo "$mode@$(cat /s/tick)" >> /s/log
[ "$(cat /s/fix)" = "$mode" ] && touch /s/fixed
exit 0
EOF
chmod +x /stubs/*

failed=0
# scenario <name> <ticks> <state of every tick> <fault from tick: yes or no> <fix> <expected log>
scenario() {
   local name=$1 max=$2 state=$3 fault=$4 fix=$5 want=$6 got
   rm -rf /s/* /run/tinnox
   echo 0 > /s/tick; echo "$max" > /s/max; echo "$fix" > /s/fix; : > /s/log
   for _ in $(seq "$max"); do echo "$state $fault"; done > /s/states
   [ -n "${NO_PROFILE:-}" ] && touch /s/no-profile
   if [ -n "${NO_WPA3:-}" ]; then mkdir -p /run/tinnox; echo x > /run/tinnox/wifi-no-wpa3; fi
   # In the background, so that bash does not report the kill that ends the run.
   PATH=/stubs:$PATH dash /backstop > /s/out 2>&1 &
   wait $! || true
   got=$(tr '\n' ' ' < /s/log | sed 's/ $//')
   if [ "$got" = "$want" ]; then
      echo "pass: $name: ${want:-(nothing)}"
   else
      echo "FAIL: $name: wanted '${want}', got '${got}'"; sed 's/^/  | /' /s/out; failed=1
   fi
}

scenario 'connected: nothing' 20 100 no none ''
scenario 'connecting, no fault: NetworkManager is still trying, nothing' 20 50 no none ''
scenario 'disconnected (blocked), no fault: bring up, then waits of 4, 8, 16 minutes' 40 30 no none 'up@4 up@12 up@28'
scenario 'disconnected, brought up: connected' 20 30 no up 'up@4'
scenario 'stuck chip: up, reload, reload, WPA2, then WPA2 reloads at doubling waits' 50 50 yes none 'up@4 reload@8 reload@12 wpa2@16 wpa2@20 wpa2@28 wpa2@44'
scenario 'stuck chip, disconnected: the same steps' 20 30 yes none 'up@4 reload@8 reload@12 wpa2@16 wpa2@20'
scenario 'stuck chip, cleared by the first reload' 30 50 yes reload 'up@4 reload@8'
scenario 'stuck chip, cleared only without WPA3' 30 50 yes wpa2 'up@4 reload@8 reload@12 wpa2@16'
scenario 'no wlan0 after a reload, faults go on: the steps go on' 20 '' yes none 'up@4 reload@8 reload@12 wpa2@16 wpa2@20'
NO_PROFILE=1 scenario 'no Wi-Fi profile: nothing, faults or not' 20 30 yes none ''
NO_WPA3=1 scenario 'a 64-digit key: WPA2 at once, then nothing while connected' 10 100 no none 'wpa2@0'
NO_WPA3=1 scenario 'a 64-digit key, stuck: the reloads keep WPA3 off, then doubling waits' 30 50 yes none 'wpa2@0 up@4 wpa2@8 wpa2@12 wpa2@16 wpa2@24'
NO_WPA3=1 NO_PROFILE=1 scenario 'a 64-digit key and no profile: nothing' 10 30 no none ''
exit "$failed"
INNER
echo "test-wifi-backstop.sh: passed"
