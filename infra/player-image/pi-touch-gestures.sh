#!/usr/bin/env bash
# Plays the gestures of the touch kiosk's escape list with a made touch panel (check G5 of
# docs/wayfinding-kiosk-design.md, 13.4; its section 9.2, lines 1 to 15), on a bench Raspberry Pi
# running the touch TEST image, over SSH. You watch the screen and answer after each line.
#
#   infra/player-image/pi-touch-gestures.sh <ssh destination> --map X,Y --row X,Y --key X,Y --code X,Y --done X,Y [<line>...]
#   infra/player-image/pi-touch-gestures.sh tinnox@tinnox-player.local --map 50,20 --row 30,62 --key 40,85 --code 85,35 --done 85,53
#
# Where to touch, each in per cent of the picture from its left and its top. Read them from
# screenshots taken over SSH (docs/wayfinding-step-4-5-run-sheet.md, 2.4), not from the glass: on an
# upright panel the picture the device draws is still on its side, and so are these numbers.
#   --map   an empty part of the map, inside it at rest and on every screen
#   --row   the first row of the list on Find: a group that holds a place, and once it is open its
#           first place
#   --key   a letter key on Find; the same place on Route should be a step's text
#   --code  the code on Route
#   --done  "Done"
#
# First it plays plain taps that must work (line 0), and stops if they do not: a panel the image does
# not hear, or a wrong place, would make every line look safe. Then the lines you name, or all
# fifteen, in about ten minutes and your answers. The kiosk must be at rest before each line; the
# script waits for you. It ends with a table, and with 1 if any line was not
# as it should be.
#
# NOT YET TRIED: nobody has run it over SSH or on a Raspberry Pi. Its touch panel was tried in a
# container (infra/player-image/README.md, 21.6).
#
# What it shows: that a gesture known to be closed is still closed, after a change of the image or
# of Chromium. It finds no new one, and a made panel is not a real one: no palm, no wet glass, no
# edge of a frame. The list by hand on a real panel (G6) is still needed.
#
# What it changes: nothing that stays. The made panel is there while a line plays and gone with it.
# It needs only what the test image has: Python, the kernel's uinput, and the test user's sudo. It
# is no part of any image, and the field image has no SSH to run it over.
#
#   infra/player-image/pi-touch-gestures.sh --check    plays every line against nothing, at once
#
# Runs on macOS's own bash 3.2; needs ssh (--check needs python3). Never run on a device at a site.
set -euo pipefail

usage() {
  awk 'NR > 1 { if ($0 !~ /^#/) exit; sub(/^# ?/, ""); print }' "$0" >&2
  exit 64
}

# What runs on the device, as root: one line of the list, then the five places.
remote() {
  cat << 'REMOTE'
import fcntl, math, os, struct, subprocess, sys, time

MAX, SLOTS, STEP = 32767, 10, 0.01
EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
BTN_TOUCH, ABS_X, ABS_Y = 0x14A, 0, 1
MT_SLOT, MT_X, MT_Y, MT_ID = 0x2F, 0x35, 0x36, 0x39
NAME = b"TINNOX made touch panel"


class Panel:
    """A touch panel of ten fingers, made through /dev/uinput; places are per cent of the picture."""

    def __init__(self):
        self.fingers, self.ids = {}, 0
        self.fd = os.open("/dev/uinput", os.O_WRONLY)
        for request, value in (
            (0x40045564, EV_KEY), (0x40045564, EV_ABS),  # UI_SET_EVBIT
            (0x40045565, BTN_TOUCH),  # UI_SET_KEYBIT: no key a keyboard has, so the key rule lets it be
            (0x4004556E, 1),  # UI_SET_PROPBIT, INPUT_PROP_DIRECT: a screen, not a touchpad
        ):
            fcntl.ioctl(self.fd, request, value)
        for axis, top in ((ABS_X, MAX), (ABS_Y, MAX), (MT_SLOT, SLOTS - 1), (MT_X, MAX), (MT_Y, MAX), (MT_ID, 65535)):
            fcntl.ioctl(self.fd, 0x401C5504, struct.pack("<H2x6i", axis, 0, 0, top, 0, 0, 0))  # UI_ABS_SETUP
        fcntl.ioctl(self.fd, 0x405C5503, struct.pack("<4H80sI", 0x06, 0, 0, 1, NAME, 0))  # UI_DEV_SETUP, BUS_VIRTUAL
        fcntl.ioctl(self.fd, 0x5501)  # UI_DEV_CREATE
        self.wait(2)  # udev and the compositor take it in

    def close(self):
        self.lift(*self.fingers)
        self.wait(0.2)
        os.close(self.fd)  # the kernel takes the panel away with it

    def write(self, events):
        now = time.time()
        os.write(self.fd, b"".join(
            struct.pack("<qqHHi", int(now), int(now % 1 * 1e6), *event) for event in (*events, (EV_SYN, 0, 0))))

    def wait(self, seconds):
        time.sleep(seconds)

    def put(self, places):
        """Fingers go down or move: {finger: (x, y)}."""
        events, had = [], bool(self.fingers)
        for finger, place in places.items():
            x, y = (min(MAX, max(0, round(MAX * part / 100))) for part in place)
            events.append((EV_ABS, MT_SLOT, finger))
            if finger not in self.fingers:
                self.ids += 1
                events.append((EV_ABS, MT_ID, self.ids))
            events += [(EV_ABS, MT_X, x), (EV_ABS, MT_Y, y)]
            if finger == 0:
                events += [(EV_ABS, ABS_X, x), (EV_ABS, ABS_Y, y)]
            self.fingers[finger] = place
        if not had:
            events.append((EV_KEY, BTN_TOUCH, 1))
        self.write(events)

    def lift(self, *fingers):
        events = []
        for finger in list(fingers):
            if self.fingers.pop(finger, None) is not None:
                events += [(EV_ABS, MT_SLOT, finger), (EV_ABS, MT_ID, -1)]
        if events:
            self.write(events if self.fingers else [*events, (EV_KEY, BTN_TOUCH, 0)])

    # From here down only put, lift and wait.
    def move(self, paths, seconds):
        """Each finger goes from where it is along its path, a function of 0..1, in that time."""
        steps = max(2, round(seconds / STEP))
        for n in range(steps + 1):
            self.put({finger: path(n / steps) for finger, path in paths.items()})
            self.wait(STEP)

    def tap(self, *places, hold=0.05):
        self.put(dict(enumerate(places)))
        self.wait(hold)
        self.lift(*range(len(places)))
        self.wait(0.05)

    def swipe(self, starts, by, seconds, hold=0.0):
        """Fingers go down at `starts`, stay for `hold`, and move together by (x, y)."""
        self.put(dict(enumerate(starts)))
        self.wait(hold)
        self.move({
            finger: lambda t, start=start: (start[0] + by[0] * t, start[1] + by[1] * t)
            for finger, start in enumerate(starts)
        }, seconds)
        self.lift(*range(len(starts)))
        self.wait(1)

    def around(self, middle, wide, turn, seconds):
        """Two fingers either side of `middle`: how far apart, and at what angle, from and to."""
        def at(side):
            def path(t):
                far = wide[0] + (wide[1] - wide[0]) * t
                angle = turn * t
                return (middle[0] + side * far * math.cos(angle), middle[1] + side * far * math.sin(angle))
            return path
        paths = {0: at(-1), 1: at(1)}
        self.move(paths, seconds)
        self.lift(0, 1)
        self.wait(1)


class Nothing(Panel):
    """--check: the same fingers with no device and no waiting; refuses what a panel cannot do."""

    def __init__(self):
        self.fingers, self.ids, self.clock, self.frames, self.downs = {}, 0, 0.0, 0, set()

    def close(self):
        assert not self.fingers, "a finger is still down"

    def wait(self, seconds):
        self.clock += seconds

    def write(self, events):
        self.frames += 1
        slot = None
        for kind, code, value in events:
            if (kind, code) == (EV_ABS, MT_SLOT):
                assert 0 <= value < SLOTS, "a finger too many"
                slot = value
            elif (kind, code) == (EV_ABS, MT_ID):
                assert (value == -1) == (slot in self.downs), "a finger down twice, or up twice"
                (self.downs.remove if value == -1 else self.downs.add)(slot)
        touching = [value for kind, code, value in events if (kind, code) == (EV_KEY, BTN_TOUCH)]
        assert touching in ([], [int(bool(self.downs))]), "BTN_TOUCH does not follow the fingers"


def row_of(place, count):
    """`count` fingers side by side around a place."""
    return [(place[0] + 4 * (n - (count - 1) / 2), place[1]) for n in range(count)]


def play(p, line, spot):
    """Plays one line. It starts at rest, and leaves the kiosk at rest where the line lets it."""
    MAP, ROW, KEY, CODE, DONE = (spot[name] for name in ("map", "row", "key", "code", "done"))
    CENTRE = (50, 50)

    def find():  # A touch on the map opens Find from rest, and does nothing on Find.
        p.tap(MAP)
        p.wait(1.5)

    def route():
        find()
        p.tap(ROW)
        p.wait(1.5)
        p.tap(ROW)
        p.wait(4)

    def done():
        p.tap(DONE)
        p.wait(1)

    if line == 0:
        find()
        p.tap(KEY)
        p.wait(3)
        done()
        route()
        done()
    elif line == 1:
        for place in (MAP, MAP, KEY, ROW):
            p.around(place, (3, 15), 0, 0.6)
            p.around(place, (15, 3), 0, 0.6)
            find()
        done()
    elif line == 2:
        find()
        for place in (MAP, KEY):
            p.tap(place)
            p.tap(place)
            p.wait(1)
            p.tap(place)
            p.swipe([place], (0, 15), 0.4)
            p.swipe([place], (0, -15), 0.4)
        done()
    elif line == 3:
        for edge, by in ((0, 60), (100, -60)):
            for seconds in (1.5, 0.15):
                p.swipe([(edge, 50)], (by, 0), seconds)
                p.swipe([(edge, 45), (edge, 55)], (by, 0), seconds)
        find()
        done()
    elif line == 4:
        for edge, by in ((0, 70), (100, -70)):
            for seconds in (1.0, 0.2):
                p.swipe([(50, edge)], (0, by), seconds)
        find()
        done()
    elif line == 5:
        for places, start in (((MAP, KEY, ROW), find), ((MAP, CODE, KEY), route)):
            start()
            for place in places:
                for seconds in (5.5, 2):
                    p.tap(place, hold=seconds)
                    p.wait(2)
            done()
    elif line == 6:
        for places, start in (((MAP, KEY, ROW), find), ((MAP, CODE, KEY), route)):
            start()
            for place in places:
                p.swipe([place], (15 if place[0] < 50 else -15, -10), 1, hold=1.5)
            done()
    elif line == 7:
        route()
        for place in (KEY, MAP):
            for times in (2, 3):
                for _ in range(times):
                    p.tap(place)
                p.wait(2)
        done()
    elif line == 8:
        for count in (3, 4, 5):
            p.tap(*row_of(CENTRE, count))
            p.wait(1)
            for by in ((0, -30), (0, 30), (-30, 0), (30, 0)):
                p.swipe(row_of(CENTRE, count), by, 0.3)
            p.tap(*row_of(CENTRE, count), hold=2)
            p.wait(1)
        find()
        done()
    elif line == 9:
        for x in (0, 50, 100):
            for y in (0, 50, 100):
                if (x, y) != CENTRE:
                    p.swipe([(x, y)], ((50 - x) * 0.6, (50 - y) * 0.6), 0.4)
        find()
        done()
    elif line == 10:
        find()
        for place in (MAP, KEY, ROW):
            p.tap(*row_of(place, 2))
            p.wait(2)
        done()
    elif line == 11:
        find()
        for place in (MAP, ROW):
            p.around(place, (8, 8), math.pi / 2, 0.8)
            for by in ((0, -15), (0, 15), (-15, 0), (15, 0)):
                p.swipe(row_of(place, 2), by, 0.4)
        done()
    elif line == 12:
        for place in (KEY, ROW):
            find()
            for _ in range(100):
                p.tap(place)
            p.wait(2)
            done()
    elif line == 13:
        find()
        palm = {n: (MAP[0] + 3 * (n % 3 - 1), MAP[1] + 3 * (n // 3)) for n in range(1, 6)}
        p.put(palm)
        for _ in range(15):
            p.wait(1.9)
            p.put({0: KEY})
            p.wait(0.1)
            p.lift(0)
        p.lift(*palm)
        p.wait(2)
        p.tap(KEY)
        p.wait(2)
        done()
    elif line == 14:
        find()
        p.tap(KEY, hold=90)
        p.wait(3)
    elif line == 15:
        find()
        p.tap(ROW)
        p.wait(1.5)
        p.tap(ROW)
        for place in (MAP, KEY, CODE):
            p.wait(0.3)
            p.tap(place)
        p.wait(60 - 0.05)
        p.tap(MAP)
        p.wait(5)
        done()


words = sys.argv[1:]
spot = dict(zip(("map", "row", "key", "code", "done"), (tuple(map(float, w.split(","))) for w in words[1:6])))
if words[0] == "check":
    for line in range(16):
        panel = Nothing()
        play(panel, line, spot)
        panel.close()
        assert panel.frames > 2, "nothing was played"
        print(f"line {line}: {panel.frames} frames, {panel.clock:.0f} s")
    sys.exit(0)

features = "/opt/tinnox/image-features"
listed = open(features).read().split() if os.path.exists(features) else []
if "touch-1" not in listed or not os.path.exists("/usr/sbin/sshd"):
    sys.exit("pi-touch-gestures: this is not a TINNOX touch test image")
subprocess.run(["modprobe", "-q", "uinput"])  # if it is not there, the next line says so
panel = Panel()
try:
    play(panel, int(words[0]), spot)
finally:
    panel.close()
REMOTE
}

if [ "$*" = --check ]; then
  remote | python3 -I - check 50,20 30,62 40,85 85,35 85,53
  exit 0
fi

# What each line does, and what must be seen (the note's words, shortened).
describe() {
  case $1 in
    0) does='Plain taps: the map, a key, "Done"; then the map, a row, its first place, "Done"'
      safe='Find opens, one letter is written, rest; then Find, a list, a route with its code, rest' ;;
    1) does='Two fingers spread and pinch: at rest, on the map, on the keys, on the list'
      safe='Nothing changes size. A pinch at rest may open Find' ;;
    2) does='A double tap, then a double tap with a drag: on the map, on a key'
      safe='Nothing changes size. The key may write letters' ;;
    3) does='Swipes in from the left and the right edge, slow and fast, one finger and two'
      safe='The page stays. No arrow at the edge, no earlier page' ;;
    4) does='Pulls down from the top and up from the bottom, slow and fast'
      safe='No reload, no bar, no stretch' ;;
    5) does='Holds of 5.5 and 2 seconds: on Find on the map, a key and a row; on Route on the map, the code and a step'
      safe='No menu, no selection, no magnifier, nothing that follows the finger. A hold of 5.5 seconds does nothing; one of 2 seconds acts once, as it lifts' ;;
    6) does='Holds for a second and a half, then drags, in the same places'
      safe='Nothing moves' ;;
    7) does='Taps a step and a name on the map two and three times, fast'
      safe='No selection, no handles' ;;
    8) does='Taps, swipes and holds with three, four and five fingers'
      safe='No menu, no other window, nothing slides. Find may open' ;;
    9) does='Swipes in from each edge and each corner'
      safe='No bar, no panel, no other window. Find may open' ;;
    10) does='Taps with two fingers at once: on the map, a key, a row'
      safe='No menu' ;;
    11) does='Turns two fingers, and drags two fingers up, down and sideways: on the map, on the list'
      safe='Nothing turns or scrolls' ;;
    12) does='A hundred fast taps on a key, then on a row'
      safe='The page keeps answering. The box stops at 24 letters' ;;
    13) does='Five fingers lie on the map for half a minute, and another taps a key every two seconds'
      safe='The key writes after 5 seconds at most, and still writes once the five are gone' ;;
    14) does='One finger stays on a key for 90 seconds'
      safe='Nothing repeats. The warning at 60 seconds, the reset at 80, with the finger still down. When it lifts, nothing' ;;
    15) does='Touches while the route is being drawn, then waits a minute and touches as the warning comes'
      safe='Each touch does what is under it, or nothing. The screen is never half of two' ;;
    *) return 1 ;;
  esac
}

[ $# -ge 11 ] || usage
destination=$1
shift
case $destination in -* | '') usage ;; esac
map='' row='' key='' code='' finish=''
while [ $# -gt 0 ]; do
  case $1 in --*) ;; *) break ;; esac
  # Two numbers from 0 to 100, so nothing the device's shell could read as more.
  [[ ${2:-} =~ ^(100|[0-9]{1,2}(\.[0-9]+)?),(100|[0-9]{1,2}(\.[0-9]+)?)$ ]] || usage
  case $1 in
    --map) map=$2 ;;
    --row) row=$2 ;;
    --key) key=$2 ;;
    --code) code=$2 ;;
    --done) finish=$2 ;;
    *) usage ;;
  esac
  shift 2
done
[ -n "$map" ] && [ -n "$row" ] && [ -n "$key" ] && [ -n "$code" ] && [ -n "$finish" ] || usage
[ $# -gt 0 ] || set -- 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15
for line in "$@"; do describe "$line" || usage; done

results='' failed=0
for line in 0 "$@"; do
  describe "$line"
  printf '\nLine %s. %s.\n  Must be seen: %s.\n' "$line" "$does" "$safe"
  read -r -p '  The kiosk is at rest? Enter plays it. ' < /dev/tty
  # shellcheck disable=SC2029 # the words were checked above; they are meant to expand here
  if remote | ssh -o BatchMode=yes -o ConnectTimeout=15 "$destination" \
    "sudo -n python3 -I - $line $map $row $key $code $finish"; then
    read -r -p '  Was it so? y, or write what you saw: ' answer < /dev/tty
  else
    answer='NOT PLAYED: the device refused it or the connection broke'
  fi
  [ "$answer" = y ] || failed=1
  results="$results$line | $answer"$'\n'
  if [ "$line" = 0 ] && [ "$failed" = 1 ]; then
    echo 'pi-touch-gestures: stopped. The plain taps must work first: check the places, and what the image makes of the panel (pi-touch-bench.sh panel).' >&2
    break
  fi
done
printf '\nLine | y, or what was seen\n%s' "$results"
exit "$failed"
