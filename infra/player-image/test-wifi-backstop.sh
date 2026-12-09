#!/usr/bin/env bash
# Tests the Wi-Fi backstop's decisions (README.md sections 15.1 and 15.3), without a device:
# recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/wifi-backstop runs under dash,
# as on the device, in a debian:trixie container, with nmcli, journalctl, systemctl, sleep and
# date replaced by stubs that play a scenario one 30 s check (a tick) at a time: wlan0's state, the
# kernel's lines of the chip's fault per tick (WPA3's, a scan's, now and then, or none), and which
# action, if any, connects it (or leaves no wlan0). Each scenario must run to its last tick and lead
# to exactly the actions it lists, at the ticks it lists (up = a profile brought up, reload and
# wpa2 = the driver reloaded through tinnox-wifi-driver@reload or @wpa2).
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
# The kernel's lines of this tick, as the device logs them; only when asked as the backstop asks.
cat > /stubs/journalctl << 'EOF'
#!/bin/sh
case "$*" in "-k -q -o cat --no-pager --since @"[0-9]*) ;; *) echo "journalctl stub: unexpected arguments: $*" >&2; exit 3 ;; esac
[ -e /s/gone ] && exit 0
t=$(cat /s/tick)
case $(cat /s/fault) in
   sae) echo 'ieee80211 phy0: brcmf_cyw_mgmt_tx: TX Auth frame operation is failed: status=10)'
        echo 'ieee80211 phy0: brcmf_cyw_notify_ext_auth_req: Ext Auth request to supplicant failed (-22)'
        echo 'ieee80211 phy0: brcmf_cyw_mgmt_tx: TX Auth frame operation is failed: status=10)' ;;
   scan) echo 'ieee80211 phy0: brcmf_run_escan: error (-52)'; echo 'ieee80211 phy0: brcmf_cfg80211_scan: scan error (-52)' ;;
   sporadic) [ $((t % 8)) -eq 0 ] && echo 'ieee80211 phy0: brcmf_run_escan: error (-52)' ;;
   stops) [ "$t" -le 8 ] && echo 'ieee80211 phy0: brcmf_cyw_mgmt_tx: TX Auth frame operation is failed: status=10)' &&
      echo 'ieee80211 phy0: brcmf_cyw_mgmt_tx: TX Auth frame operation is failed: status=10)' ;;
esac
echo 'kernel: another line'
exit 0
EOF
cat > /stubs/nmcli << 'EOF'
#!/bin/sh
case "$*" in
   *"connection show"*) [ -e /s/no-profile ] || echo '11111111-2222-3333-4444-555555555555:802-11-wireless:yes:0' ;;
   *"device show wlan0"*)
      if [ -e /s/fixed ]; then echo '100 (connected)'; elif [ -e /s/gone ]; then exit 10; else echo "$(cat /s/state) (state)"; fi ;;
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
[ "$(cat /s/fix)" = gone ] && touch /s/gone
exit 0
EOF
chmod +x /stubs/*

failed=0
# scenario <name> <ticks> <wlan0 state> <fault: none, sae, scan, sporadic, or stops (sae up to tick
# 8)> <fix: none, up, reload,
# wpa2, or gone (no wlan0 after the first reload)> <expected log>
scenario() {
   local name=$1 max=$2 got
   rm -rf /s/* /run/tinnox /run/tinnox-wifi-backstop
   mkdir -p /run/tinnox-wifi-backstop
   echo 0 > /s/tick; echo "$max" > /s/max; echo "$3" > /s/state; echo "$4" > /s/fault; echo "$5" > /s/fix
   : > /s/log
   [ -n "${NO_PROFILE:-}" ] && touch /s/no-profile
   if [ -n "${NO_WPA3:-}" ]; then mkdir -p /run/tinnox; echo x > /run/tinnox/wifi-no-wpa3; fi
   [ -n "${MODE:-}" ] && echo "$MODE" > /run/tinnox-wifi-backstop/mode
   # In the background, so that bash does not report the kill that ends the run.
   PATH=/stubs:$PATH dash /backstop > /s/out 2>&1 &
   wait $! || true
   got=$(tr '\n' ' ' < /s/log | sed 's/ $//')
   if [ "$(cat /s/tick)" -le "$max" ]; then
      echo "FAIL: $name: the backstop stopped at tick $(cat /s/tick), before the last"; sed 's/^/  | /' /s/out; failed=1
   elif [ "$got" = "$6" ]; then
      echo "pass: $name: ${6:-(nothing)}"
   else
      echo "FAIL: $name: wanted '$6', got '$got'"; sed 's/^/  | /' /s/out; failed=1
   fi
}

scenario 'connected: nothing' 20 100 none none ''
scenario 'still trying, no fault: nothing (NetworkManager is at it)' 20 50 none none ''
scenario 'blocked profile (15.1): rounds after 2, 4 and 8 more minutes' 40 30 none none 'up@4 up@12 up@28'
scenario 'blocked profile, brought up' 20 30 none up 'up@4'
scenario 'a scan error now and then, network away: only the rounds of 15.1' 40 30 sporadic none 'up@4 up@12 up@28'
scenario 'a scan error now and then, still trying: nothing' 40 50 sporadic none ''
scenario 'WPA3 stuck: up, reload twice, WPA2, then reloads at doubling waits' 50 50 sae none \
   'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 wpa2@20 up@20 wpa2@28 up@28 wpa2@44 up@44'
scenario 'WPA3 stuck while disconnected: the same steps' 20 30 sae none 'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 wpa2@20 up@20'
scenario 'WPA3 stuck, cleared by the first reload' 30 50 sae reload 'up@4 reload@8 up@8'
scenario 'WPA3 stuck, cleared only without WPA3' 30 50 sae wpa2 'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16'
scenario 'scans failing (a warm reboot): reloads, never WPA2' 30 30 scan none 'up@4 reload@8 up@8 reload@12 up@12 reload@16 up@16 reload@24 up@24'
scenario 'no wlan0 after a reload, no more lines: the reloads go on' 30 50 sae gone 'up@4 reload@8 up@8 reload@12 up@12 reload@16 up@16 reload@24 up@24'
scenario 'the chip goes quiet, the profile stays blocked: the rounds of 15.1 take over' 30 30 stops none 'up@4 reload@8 up@8 up@15 up@23'
NO_PROFILE=1 scenario 'no Wi-Fi profile: nothing, faults or not' 20 30 sae none ''
NO_WPA3=1 scenario 'a 64-digit key: WPA2 at once, then nothing while connected' 10 100 none none 'wpa2@0'
NO_WPA3=1 scenario 'a 64-digit key, stuck: the reloads keep WPA3 off' 30 50 sae none 'wpa2@0 up@4 wpa2@8 up@8 wpa2@12 up@12 wpa2@16 up@16 wpa2@24 up@24'
NO_WPA3=1 NO_PROFILE=1 scenario 'a 64-digit key and no profile: nothing' 10 30 none none ''
MODE=wpa2 scenario 'restarted after WPA2: no reload at start, the reloads keep WPA3 off' 14 50 sae none 'up@4 wpa2@8 up@8 wpa2@12 up@12'
exit "$failed"
INNER
echo "test-wifi-backstop.sh: passed"
