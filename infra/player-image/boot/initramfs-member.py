#!/usr/bin/env python3
"""Reads one member out of an initramfs file, for boot/in-container.sh.

    initramfs-member.py <initramfs> <member>     the member's bytes to standard output
    initramfs-member.py <initramfs> --names      every member's name, one per line

An initramfs is one or more cpio archives (newc format) one after the other, each plain or
compressed; the image's is a plain one with the kernel modules, then a zstd one with the
rest. The kernel unpacks them in order, so the last archive that holds a name wins, and so
it does here. Exit status 0 when the member was found (or for --names), 3 when no archive
holds it, 1 when the file is not what this reads.
"""

import gzip
import lzma
import subprocess
import sys

MAGIC = (b"070701", b"070702")


def fail(message):
    print(f"initramfs-member.py: {message}", file=sys.stderr)
    sys.exit(1)


def members(data, start):
    """The (name, content) pairs of the plain cpio archive at `start`, then the offset after it."""
    at = start
    found = []
    while True:
        header = data[at : at + 110]
        if len(header) < 110 or header[:6] not in MAGIC:
            fail(f"no cpio header at byte {at}")
        fields = [int(header[6 + 8 * i : 14 + 8 * i], 16) for i in range(13)]
        size, name_size = fields[6], fields[11]
        name_at = at + 110
        name = data[name_at : name_at + name_size - 1].decode("utf-8", "surrogateescape")
        content_at = (name_at + name_size + 3) & ~3
        at = (content_at + size + 3) & ~3
        if at > len(data):
            fail(f"the member {name} runs past the end of the archive")
        if name == "TRAILER!!!":
            return found, at
        found.append((name, data[content_at : content_at + size]))


def archives(data):
    """Every archive of the file as a list of (name, content) pairs, in the file's order."""
    at = 0
    while at < len(data):
        if data[at] == 0:  # padding between two archives
            at += 1
            continue
        if data[at : at + 6] in MAGIC:
            found, at = members(data, at)
            yield found
            continue
        rest = data[at:]
        if rest[:4] == b"\x28\xb5\x2f\xfd":
            plain = subprocess.run(["zstd", "-dc"], input=rest, capture_output=True, check=False)
            if plain.returncode != 0:
                fail("zstd cannot read the compressed archive: " + plain.stderr.decode().strip())
            plain = plain.stdout
        elif rest[:2] == b"\x1f\x8b":
            plain = gzip.decompress(rest)
        elif rest[:6] == b"\xfd7zXZ\x00":
            plain = lzma.decompress(rest)
        else:
            fail(f"at byte {at}: neither a cpio archive nor zstd, gzip or xz")
        # A compressed archive is the last one of the file: what follows it cannot be told
        # from it without unpacking as the kernel does.
        found, _ = members(plain, 0)
        yield found
        return


def main():
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        sys.exit(64)
    with open(sys.argv[1], "rb") as file:
        data = file.read()
    wanted = sys.argv[2]
    content = None
    for archive in archives(data):
        for name, body in archive:
            name = name.removeprefix("./")
            if wanted == "--names":
                print(name)
            elif name == wanted:
                content = body
    if wanted == "--names":
        return
    if content is None:
        sys.exit(3)
    sys.stdout.buffer.write(content)


main()
