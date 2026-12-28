"""Judges one mode of test-kiosk.sh (kiosk/in-container.sh runs it in the tests container).

  python3 judge.py <mode> <expected.json> <page report> <maps> <screenshot.ppm> <report out> <png out>

The report of a mode is what the page sent (its `report`), and what the script saw from outside:

  screenshot   the size of grim's picture of the output
  quadrants    the colour at one point in each quarter of that picture, by name
  mapped       for each library name expected.json lists for the mode, whether a file whose name
               starts with it is mapped by a process of the kiosk (the maps file holds one path a
               line)

It must equal expected.json's entry for the mode, key by key: one line for each key on stdout,
`ok <key>` or `FAIL <key>: ...`, and exit status 1 if any failed. The report and the page's
notes are written as JSON, and the picture as PNG, for a person to compare two runs with.
"""

import json
import os
import struct
import sys
import zlib

mode, expected_file, page_file, maps_file, ppm_file, report_file, png_file = sys.argv[1:8]

# The colours of kiosk/index.html's quadrants and of an empty screen. A channel may be off by
# this much (software rendering gives the exact value today); anything else is reported as hex.
COLOURS = {
    "red": (255, 0, 0),
    "green": (0, 255, 0),
    "blue": (0, 0, 255),
    "yellow": (255, 255, 0),
    "black": (0, 0, 0),
    "white": (255, 255, 255),
}
TOLERANCE = 24
# One point in each quarter, well inside it and clear of the page's panel in the middle: left
# and right at an eighth of the width from the edge, top and bottom the same of the height.
POINTS = [(1, 1), (7, 1), (1, 7), (7, 7)]


def read_ppm(path):
    """A binary PPM (P6, 8 bits a channel), as grim -t ppm writes it."""
    with open(path, "rb") as file:
        data = file.read()
    fields, at = [], 0
    while len(fields) < 4:
        while data[at : at + 1].isspace():
            at += 1
        if data[at : at + 1] == b"#":
            at = data.index(b"\n", at) + 1
            continue
        end = at
        while not data[end : end + 1].isspace():
            end += 1
        fields.append(data[at:end])
        at = end
    if fields[0] != b"P6" or fields[3] != b"255":
        raise ValueError("not an 8-bit binary PPM")
    width, height = int(fields[1]), int(fields[2])
    pixels = data[at + 1 :]
    if len(pixels) != width * height * 3:
        raise ValueError("the PPM is cut short")
    return width, height, pixels


def write_png(path, width, height, pixels):
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

    rows = b"".join(b"\0" + pixels[y * width * 3 : (y + 1) * width * 3] for y in range(height))
    with open(path, "wb") as file:
        file.write(b"\x89PNG\r\n\x1a\n")
        file.write(chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)))
        file.write(chunk(b"IDAT", zlib.compress(rows, 6)))
        file.write(chunk(b"IEND", b""))


def name_of(colour):
    for name, wanted in COLOURS.items():
        if all(abs(got - want) <= TOLERANCE for got, want in zip(colour, wanted)):
            return name
    return "#%02x%02x%02x" % colour


with open(expected_file) as file:
    expected = json.load(file)[mode]

report, notes = {}, {}
if os.path.exists(page_file):
    with open(page_file) as file:
        page = json.load(file)
    report, notes = page["report"], page["notes"]

if os.path.exists(ppm_file):
    width, height, pixels = read_ppm(ppm_file)
    report["screenshot"] = "%dx%d" % (width, height)
    report["quadrants"] = []
    for eighth_x, eighth_y in POINTS:
        at = ((height * eighth_y // 8) * width + width * eighth_x // 8) * 3
        report["quadrants"].append(name_of(tuple(pixels[at : at + 3])))
    write_png(png_file, width, height, pixels)

with open(maps_file) as file:
    names = {os.path.basename(line.rstrip("\n")) for line in file}
report["mapped"] = {
    wanted: any(name.startswith(wanted) for name in names) for wanted in expected.get("mapped", {})
}

with open(report_file, "w") as file:
    json.dump({"report": report, "notes": notes}, file, indent=2, sort_keys=True)
    file.write("\n")

failed = False
for key in sorted(set(report) | set(expected)):
    got, want = report.get(key, "(missing)"), expected.get(key, "(not expected)")
    if got == want:
        print("ok %s" % key)
    else:
        failed = True
        print("FAIL %s: is %s, expected %s" % (key, json.dumps(got), json.dumps(want)))
sys.exit(1 if failed else 0)
