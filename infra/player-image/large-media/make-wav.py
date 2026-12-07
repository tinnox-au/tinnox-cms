# Writes a WAV file of exactly the size asked for: PCM noise, 16 bits, stereo, 192 kHz, so
# 64 MiB last 87 s. check-large-media.sh needs a large file that Chromium really plays, and the
# builder has no video encoder; to the browser's loader, its cache and its blob store a media file
# is bytes, whatever the codec, and those are what the check measures.
#
#   python3 make-wav.py <file> <bytes>
import os
import struct
import sys

path, size = sys.argv[1], int(sys.argv[2])
rate, channels, bits = 192000, 2, 16
frame = channels * bits // 8
data = (size - 44) // frame * frame
header = b'RIFF' + struct.pack('<I', 36 + data) + b'WAVEfmt ' + struct.pack(
    '<IHHIIHH', 16, 1, channels, rate, rate * frame, frame, bits) + b'data' + struct.pack('<I', data)
with open(path, 'wb') as out:
    out.write(header)
    left = size - len(header)
    while left > 0:
        chunk = os.urandom(min(left, 1 << 20))
        out.write(chunk)
        left -= len(chunk)
