#!/usr/bin/env bash
# Tests the Wi-Fi backstop's decisions (README.md sections 15.1 and 15.3), without a device:
# recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/wifi-backstop runs under dash,
# as on the device, in a debian:trixie container, with nmcli, journalctl, systemctl, sleep and
# date replaced by stubs that play a scenario one 30 s check (a tick) at a time: wlan0's state, the
# kernel's lines of the chip's fault per tick (WPA3's whatever the driver, WPA3's only while the
# driver has WPA3, a scan's, now and then, or none), and which action, if any, connects it (or
# leaves no wlan0). Each scenario must run to its last tick and lead to exactly the actions it
# lists, at the ticks it lists (up = a profile brought up, reload and wpa2 = the driver reloaded
# through tinnox-wifi-driver@reload or @wpa2), and, where it names one, leave that mode in the
# backstop's mode file. A network that offers only WPA3 is played by the fault wpa3 with a fix that
# only a reload with WPA3 brings.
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
case " $(cat /s/drop) " in *" $t "*) rm -f /s/fixed; [ -e /s/after ] && cp /s/after /s/fix ;; esac
[ "$t" -lt "$(cat /s/profile-at)" ] || rm -f /s/no-profile
if [ "$t" -gt "$(cat /s/max)" ]; then kill -TERM "$PPID"; fi
exit 0
EOF
cat > /stubs/date << 'EOF'
#!/bin/sh
echo $((1000000 + $(cat /s/tick) * 30))
EOF
# The kernel's lines of this tick, as the device logs them; only when asked as the backstop asks,
# and since the tick before: an older line (from while wlan0 was connected) is none of this check's.
cat > /stubs/journalctl << 'EOF'
#!/bin/sh
case "$*" in "-k -q -o cat --no-pager --since @"[0-9]*) ;; *) echo "journalctl stub: unexpected arguments: $*" >&2; exit 3 ;; esac
echo asked >> /s/asked
t=$(cat /s/tick)
[ "${*##*@}" = $((1000000 + (t - 1) * 30)) ] || echo "since-${*##*@}@$t" >> /s/log
[ -e /s/gone ] && exit 0
case $(cat /s/fault) in
   wpa3) [ "$(cat /s/driver)" = reload ] || { echo 'kernel: another line'; exit 0; } ;;
esac
case $(cat /s/fault) in
   sae | wpa3) echo 'ieee80211 phy0: brcmf_cyw_mgmt_tx: TX Auth frame operation is failed: status=10)'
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
fix=$(cat /s/fix)
[ "$fix" = "no-$mode" ] && exit 1
echo "$mode" > /s/driver
[ "$fix" = "$mode" ] && touch /s/fixed
case $fix in reload@*) [ "$mode" = reload ] && [ "$(cat /s/tick)" -ge "${fix#reload@}" ] && touch /s/fixed ;; esac
[ "$fix" = gone ] && touch /s/gone
case $fix in gone@*) [ "$(cat /s/tick)" -ge "${fix#gone@}" ] && touch /s/gone ;; esac
exit 0
EOF
chmod +x /stubs/*

failed=0
# scenario <name> <ticks> <wlan0 state> <fault: none, sae (whatever the driver), wpa3 (sae's lines
# only while the driver has WPA3), scan, sporadic, or stops (sae up to tick 8)> <fix: none, up,
# reload, wpa2, reload@N (a reload with WPA3 at tick N or later), no-reload (every reload with WPA3
# fails, the driver stays as it was), gone (no wlan0 after the first reload), or gone@N (no wlan0
# after the first reload at tick N or later)> <expected log>
# Set before it: MODE (the mode file at start, and the driver's), NO_WPA3 (a 64-digit key),
# NO_PROFILE, PROFILE_AT (the tick from which NetworkManager has the profile after all), DROP (ticks
# at which a connection is lost), AFTER (the fix from the first drop on), WANT_MODE (the mode file
# required at the end), QUIET (the journal may not be asked at all).
scenario() {
   local name=$1 max=$2 got
   rm -rf /s/* /run/tinnox /run/tinnox-wifi-backstop
   mkdir -p /run/tinnox-wifi-backstop
   echo 0 > /s/tick; echo "$max" > /s/max; echo "$3" > /s/state; echo "$4" > /s/fault; echo "$5" > /s/fix
   : > /s/log
   echo "${MODE:-reload}" > /s/driver; echo "${DROP:-}" > /s/drop
   [ -n "${AFTER:-}" ] && echo "$AFTER" > /s/after
   [ -n "${NO_PROFILE:-}" ] && touch /s/no-profile
   echo "${PROFILE_AT:-9999}" > /s/profile-at
   if [ -n "${NO_WPA3:-}" ]; then mkdir -p /run/tinnox; echo x > /run/tinnox/wifi-no-wpa3; fi
   [ -n "${MODE:-}" ] && echo "$MODE" > /run/tinnox-wifi-backstop/mode
   # In the background, so that bash does not report the kill that ends the run.
   PATH=/stubs:$PATH dash /backstop > /s/out 2>&1 &
   wait $! || true
   got=$(tr '\n' ' ' < /s/log | sed 's/ $//')
   if [ "$(cat /s/tick)" -le "$max" ]; then
      echo "FAIL: $name: the backstop stopped at tick $(cat /s/tick), before the last"; sed 's/^/  | /' /s/out; failed=1
   elif [ -n "${WANT_MODE:-}" ] && [ "$(cat /run/tinnox-wifi-backstop/mode 2> /dev/null)" != "$WANT_MODE" ]; then
      echo "FAIL: $name: the mode file holds '$(cat /run/tinnox-wifi-backstop/mode 2> /dev/null)', not '$WANT_MODE'"; failed=1
   elif [ -n "${QUIET:-}" ] && [ -e /s/asked ]; then
      echo "FAIL: $name: the journal was asked $(wc -l < /s/asked) times"; failed=1
   elif [ "$got" = "$6" ]; then
      echo "pass: $name: ${6:-(nothing)}"
   else
      echo "FAIL: $name: wanted '$6', got '$got'"; sed 's/^/  | /' /s/out; failed=1
   fi
}

QUIET=1 scenario 'connected: nothing' 20 100 none none ''
scenario 'still trying, no fault: nothing (NetworkManager is at it)' 20 50 none none ''
scenario 'blocked profile (15.1): rounds after 2, 4 and 8 more minutes' 40 30 none none 'up@4 up@12 up@28'
scenario 'blocked profile, brought up' 20 30 none up 'up@4'
scenario 'a scan error now and then, network away: only the rounds of 15.1' 40 30 sporadic none 'up@4 up@12 up@28'
scenario 'a scan error now and then, still trying: nothing' 40 50 sporadic none ''
scenario 'fault lines whatever the driver: WPA2 at 16, reloaded at 20, WPA3 again at 24, the steps from the first' 50 50 sae none \
   'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 wpa2@20 up@20 reload@24 up@24 up@28 reload@32 up@32 reload@36 up@36 wpa2@40 up@40 wpa2@44 up@44'
scenario 'WPA3 stuck while disconnected: the same steps' 20 30 sae none 'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 wpa2@20 up@20'
scenario 'WPA3 stuck, cleared by the first reload' 30 50 sae reload 'up@4 reload@8 up@8'
WANT_MODE=wpa2 scenario 'WPA3 stuck, cleared only without WPA3 (a network with both): WPA2 stays while connected' 150 50 wpa3 wpa2 'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16'
scenario 'scans failing (a warm reboot): reloads, never WPA2' 30 30 scan none 'up@4 reload@8 up@8 reload@12 up@12 reload@16 up@16 reload@24 up@24'
scenario 'no wlan0 after a reload, no more lines: the reloads go on' 30 50 sae gone 'up@4 reload@8 up@8 reload@12 up@12 reload@16 up@16 reload@24 up@24'
scenario 'the chip goes quiet, the profile stays blocked: the rounds of 15.1 take over' 30 30 stops none 'up@4 reload@8 up@8 up@15 up@23'
QUIET=1 NO_PROFILE=1 scenario 'no Wi-Fi profile: nothing, faults or not' 20 30 sae none ''
NO_WPA3=1 scenario 'a 64-digit key: WPA2 at once, then nothing while connected' 10 100 none none 'wpa2@0'
NO_WPA3=1 scenario 'a 64-digit key, stuck: the reloads keep WPA3 off' 30 50 sae none 'wpa2@0 up@4 wpa2@8 up@8 wpa2@12 up@12 wpa2@16 up@16 wpa2@24 up@24'
NO_WPA3=1 NO_PROFILE=1 PROFILE_AT=3 DROP=4 WANT_MODE=wpa2 scenario 'a 64-digit key, no profile seen until check 3: WPA2 then, once' 30 50 none wpa2 'wpa2@3'
NO_WPA3=1 NO_PROFILE=1 PROFILE_AT=3 scenario 'a 64-digit key, no profile seen until check 3, when wlan0 is connected: nothing' 10 100 none none ''
NO_WPA3=1 NO_PROFILE=1 scenario 'a 64-digit key and no profile: nothing' 10 30 none none ''
WANT_MODE=reload scenario 'a network with WPA3 only, WPA3 stuck: WPA3 again after 4, 8, 16, 32 and 32 minutes without it' 266 50 wpa3 none \
   'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 reload@24 up@24 up@28 reload@32 up@32 reload@36 up@36 wpa2@40 up@40 reload@56 up@56 up@60 reload@64 up@64 reload@68 up@68 wpa2@72 up@72 reload@104 up@104 up@108 reload@112 up@112 reload@116 up@116 wpa2@120 up@120 reload@184 up@184 up@188 reload@192 up@192 reload@196 up@196 wpa2@200 up@200 reload@264 up@264'
scenario 'the same while disconnected: the rounds of 15.1 go on beside it' 60 30 wpa3 none \
   'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 up@23 reload@24 up@24 up@28 reload@32 up@32 reload@36 up@36 wpa2@40 up@40 up@51 reload@56 up@56 up@60'
DROP=70 AFTER=none scenario 'a network with WPA3 only, joined at the return of tick 56, stuck again from 70: 4 minutes without WPA3 again, then 8' 126 50 wpa3 reload@50 \
   'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 reload@24 up@24 up@28 reload@32 up@32 reload@36 up@36 wpa2@40 up@40 reload@56 up@56 up@73 reload@77 up@77 reload@81 up@81 wpa2@85 up@85 reload@93 up@93 up@97 reload@101 up@101 reload@105 up@105 wpa2@109 up@109 reload@125 up@125'
DROP='40 100' scenario 'joined with WPA2, the network away from 40 and from 100: WPA3 again after 4 minutes not connected, then after 8' 140 50 wpa3 wpa2 \
   'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 reload@47 up@47 up@51 reload@55 up@55 reload@59 up@59 wpa2@63 up@63 reload@115 up@115 up@119 reload@123 up@123 reload@127 up@127 wpa2@131 up@131'
DROP='40 60' AFTER=up WANT_MODE=wpa2 scenario 'joined with WPA2, two gaps of 2 minutes: WPA2 stays' 80 30 wpa3 wpa2 'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 up@43 up@63'
WANT_MODE=wpa2 scenario 'the reload back to WPA3 fails: tried again after 4, 8 and 16 minutes' 75 50 wpa3 no-reload \
   'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 reload@24 up@24 reload@40 up@40 reload@72 up@72'
NO_WPA3=1 MODE=wpa2 WANT_MODE=wpa2 scenario 'a 64-digit key, restarted, not connected: no reload at start, never WPA3' 80 50 none none ''
MODE=wpa2 WANT_MODE=wpa2 scenario 'restarted without WPA3, connected: nothing' 40 100 none none ''
MODE=wpa2 scenario 'restarted without WPA3, not connected: WPA3 again after 4 minutes, then the steps' 30 50 wpa3 none 'reload@8 up@8 up@12 reload@16 up@16 reload@20 up@20 wpa2@24 up@24'
MODE=wpa2 scenario 'restarted without WPA3, the return to WPA3 leaves no wlan0: the reloads go on' 50 50 wpa3 gone \
   'reload@8 up@8 up@12 reload@16 up@16 reload@20 up@20 reload@24 up@24 reload@32 up@32 reload@48 up@48'
NO_WPA3=1 scenario 'a 64-digit key, no wlan0 after the reload at start: the reloads go on, without WPA3' 40 50 none gone \
   'wpa2@0 up@4 wpa2@8 up@8 wpa2@12 up@12 wpa2@16 up@16 wpa2@24 up@24 wpa2@40 up@40'
scenario 'the return to WPA3 at 24 leaves no wlan0: the reloads go on, never WPA2 without its lines' 60 50 wpa3 gone@24 \
   'up@4 reload@8 up@8 reload@12 up@12 wpa2@16 up@16 reload@24 up@24 up@28 reload@32 up@32 reload@36 up@36 reload@40 up@40 reload@48 up@48'
exit "$failed"
INNER
echo "test-wifi-backstop.sh: passed"
