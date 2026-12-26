#!/usr/bin/env bash
# For the bench test of a touch panel (step 4.5 of docs/wayfinding-plan.md, README.md section 21):
# looks a Chromium flag up in the image's own binary, starts the kiosk browser with flags to try,
# and prints what the panel says of itself. Against a Raspberry Pi running the TEST image, over SSH.
#
#   infra/player-image/pi-touch-bench.sh find <ssh destination> <flag or key>...
#   infra/player-image/pi-touch-bench.sh flags <ssh destination> [<flag>...]
#   infra/player-image/pi-touch-bench.sh open <ssh destination> <HTML file | http(s) address>
#   infra/player-image/pi-touch-bench.sh panel <ssh destination>
#   infra/player-image/pi-touch-bench.sh flags tinnox@tinnox-player.local --disable-pinch
#
# find   For each name (a flag with or without its -- and value, or a policy key): is it in the
#        Chromium binary as a whole word, and which names like it are. A flag the binary does not
#        have does nothing and says nothing. One it has may still do nothing: only the panel shows
#        that.
# flags  Restarts the browser with the image's own command line and these flags after it, and prints
#        the ones the running browser has. With no flag: the image's own command line again. Each
#        call starts from the image's own, so flags of an earlier call are gone.
# open   Opens a test page (one file of at most 64 KiB, which needs nothing else) or an address over
#        the player, in the browser that runs, as a mistake in the page could: the policy still
#        decides what loads. `flags` closes it again.
# panel  The size the panel reports to the compositor, and each input device with what the image
#        makes of it (a touch screen, a device with keys, shut off).
#
# What it changes: `flags` writes one file, /usr/libexec/tinnox/kiosk-browser, in the RAM layer
# over the read-only root, so a restart of the device brings the image's own back; and it restarts
# the browser, so a session on the screen ends. `open` covers the player. Nothing is written to the
# card. It is no part of any image: the field image has no SSH to run it over.
#
#   infra/player-image/pi-touch-bench.sh --print-remote    prints the part that runs on the device
#
# Runs on macOS's own bash 3.2; needs ssh. Never run on a device at a site.
set -euo pipefail

usage() {
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

# What runs on the device, as root, in one SSH session: the action, then its names, flags or page.
remote() {
  cat << 'REMOTE'
set -uo pipefail
export LC_ALL=C
action=$1
shift
browser=/usr/libexec/tinnox/kiosk-browser
own=/media/root-ro$browser
binary=/usr/lib/chromium/chromium
die() { echo "pi-touch-bench: $*" >&2; exit 1; }
[ -x /usr/sbin/sshd ] && [ -f "$browser" ] || die "this is not a TINNOX test image"
listed=$(tr '\n' ' ' < /opt/tinnox/image-features 2> /dev/null)
case " $listed" in
  *" touch-1 "*) ;;
  *) echo "pi-touch-bench: note: this image does not list touch-1 (it lists: ${listed:-nothing}), so the page takes no touch" ;;
esac

case $action in
  find)
    for given in "$@"; do
      name=${given#--}
      name=${name%%=*}
      if grep -qaP "(?<![\\x21-\\x7e])$name(?![\\x21-\\x7e])" "$binary"; then
        echo "in the binary      $name"
      else
        echo "NOT in the binary  $name"
      fi
      # Its longer relatives, without the word that switches it on or off.
      stem=$(printf '%s' "$name" | sed -E 's/^(enable|disable|no)-//')
      grep -aoP "(?<![A-Za-z0-9-])([a-z0-9]+-)*${stem}[A-Za-z0-9-]*" "$binary" | sort -u | grep -vxF -- "$name" | head -n 12 | sed 's/^/                     also: /'
    done
    exit 0
    ;;
  flags)
    [ -f "$own" ] || die "no $own: the root is not the image's read-only one, so there is nothing to go back to"
    marker='  --disable-backgrounding-occluded-windows \'
    [ "$(grep -cxF -- "$marker" "$own")" = 1 ] || die "the image's kiosk-browser has no single line to add flags after"
    new=$(mktemp "$browser.XXXXXX") || die "could not write beside $browser"
    while IFS= read -r line; do
      printf '%s\n' "$line"
      if [ "$line" = "$marker" ]; then
        for flag in "$@"; do printf '  %s \\\n' "$flag"; done
      fi
    done < "$own" > "$new"
    bash -n "$new" && chown 0:0 "$new" && chmod 0755 "$new" && mv -f "$new" "$browser" || { rm -f "$new"; die "could not write $browser"; }
    systemctl restart tinnox-browser.service || die "the browser's unit did not restart (journalctl -b -u tinnox-browser)"
    # kiosk-browser execs Chromium, so the unit's main process is it once the supervisor answered.
    running=''
    for _ in $(seq 90); do
      pid=$(systemctl show -p MainPID --value tinnox-browser.service)
      if [ "$(readlink "/proc/$pid/exe" 2> /dev/null)" = "$binary" ]; then
        running=$(tr '\0' '\n' < "/proc/$pid/cmdline")
        break
      fi
      sleep 1
    done
    [ -n "$running" ] || die "Chromium did not start within 90 s (journalctl -b -u tinnox-browser)"
    missing=0
    for flag in "$@"; do
      if printf '%s\n' "$running" | grep -qxF -- "$flag"; then
        echo "running with  $flag"
      else
        echo "NOT running with  $flag"
        missing=1
      fi
    done
    [ $# -gt 0 ] || echo "running with the image's own command line"
    echo "pi-touch-bench: until the next call of flags, or a restart of the device"
    [ "$missing" = 0 ]
    ;;
  open)
    kiosk=$(id -u kiosk) || die "no user kiosk"
    session=/run/user/$kiosk
    # The browser's own profile, so that the Chromium that runs opens it. With none running this
    # would start a second one outside its unit.
    [ "$(readlink "/proc/$(systemctl show -p MainPID --value tinnox-browser.service)/exe" 2> /dev/null)" = "$binary" ] &&
      [ -d "$session/chromium" ] || die "the kiosk browser is not running with its profile in $session"
    timeout 20 setpriv --reuid="$kiosk" --regid="$(id -g kiosk)" --clear-groups env -i HOME=/data/kiosk \
      XDG_RUNTIME_DIR="$session" WAYLAND_DISPLAY=wayland-0 XDG_CONFIG_HOME="$session/config" \
      "$binary" --ozone-platform=wayland --user-data-dir="$session/chromium" "$1" ||
      die "Chromium did not take the page"
    echo "handed to the browser; look at the screen"
    ;;
  panel)
    kiosk=$(id -u kiosk) || die "no user kiosk"
    echo "== what the display says of itself (compare the physical size with a tape measure)"
    setpriv --reuid="$kiosk" --regid="$(id -g kiosk)" --clear-groups env -i XDG_RUNTIME_DIR="/run/user/$kiosk" WAYLAND_DISPLAY=wayland-0 \
      /usr/bin/wlr-randr || echo "the compositor did not answer"
    echo "== input devices"
    for node in /dev/input/event*; do
      [ -e "$node" ] || continue
      properties=$(udevadm info --query=property --name="$node")
      echo "$node  $(cat "/sys/class/input/${node##*/}/device/name" 2> /dev/null)"
      printf '%s\n' "$properties" | grep -E '^(ID_INPUT_(TOUCHSCREEN|TOUCHPAD|MOUSE|TABLET|KEY|KEYBOARD)|ID_VENDOR_ID|ID_MODEL_ID|LIBINPUT_IGNORE_DEVICE)=' | sed 's/^/    /'
      [ "$(cat "/sys/class/input/${node##*/}/device/inhibited" 2> /dev/null)" != 1 ] || echo "    shut off in the kernel (inhibited)"
    done
    ;;
  *) die "unknown action" ;;
esac
REMOTE
}

action=${1:-}
if [ "$*" = --print-remote ]; then
  remote
  exit 0
fi
[ $# -ge 2 ] || usage
destination=$2
shift 2
case $destination in -* | '') usage ;; esac
# What each action takes: plain words of letters, digits and a few signs.
case $action in
  find) form='^(--)?[A-Za-z][A-Za-z0-9-]*(=[A-Za-z0-9,._-]*)?$' ;;
  flags) form='^--[a-z][a-z0-9-]*(=[A-Za-z0-9,._-]+)?$' ;;
  open)
    [ $# -eq 1 ] || usage
    if [ -f "$1" ]; then
      [ "$(wc -c < "$1")" -le 65536 ] || { echo "pi-touch-bench.sh: $1 is over 64 KiB" >&2; exit 64; }
      set -- "data:text/html;charset=utf-8;base64,$(base64 < "$1" | tr -d '\n')"
      form='^data:text/html;charset=utf-8;base64,[A-Za-z0-9+/=]+$'
    else
      form='^https?://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~%/-]*)?$'
    fi
    ;;
  panel) form='' ;;
  *) usage ;;
esac
[ "$action" != find ] || [ $# -gt 0 ] || usage
[ "$action" != panel ] || [ $# -eq 0 ] || usage
for word in "$@"; do
  if ! [[ $word =~ $form ]]; then
    echo "pi-touch-bench.sh: '$word' is not a flag or a name this takes" >&2
    exit 64
  fi
  case $action:$word in
    flags:--remote-* | flags:--no-sandbox* | flags:--disable-setuid-sandbox* | flags:--load-extension*)
      echo "pi-touch-bench.sh: no build of the image has $word, the bench's neither (README.md section 14.6)" >&2
      exit 64
      ;;
  esac
done
# None of the forms allows a single quote, so each word goes to the device's shell inside a pair.
words=''
for word in "$@"; do words="$words '$word'"; done
# shellcheck disable=SC2029 # the words were checked above; they are meant to expand here
remote | ssh -o BatchMode=yes -o ConnectTimeout=15 "$destination" "sudo -n bash -s -- $action$words"
