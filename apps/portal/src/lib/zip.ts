/**
 * A ZIP archive of stored (not compressed) files, for the IMDF export (docs/wayfinding-plan.md
 * section 14.41). The format is PKWARE's APPNOTE: a header and the bytes of each file, then the
 * central directory. No dependency: a map archive is a dozen text files the browser made itself.
 */

export interface ZipFile {
  readonly name: string;
  readonly data: Uint8Array;
}

/**
 * The only names a map archive has: `manifest.json` and one `<type>.geojson` per type. Anything
 * else is a mistake here and is refused, so no archive this writes can hold a path that leaves
 * its folder, a name that runs, or a word of a map.
 */
const FILE_NAME = /^[a-z]+\.(?:json|geojson)$/;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return value >>> 0;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Version 2.0 of the format, which every tool reads. */
const VERSION = 20;
/** 1 January 1980, the format's first day: the manifest says when the archive was made. */
const FIRST_DAY = 0x21;
/** Unix, and a plain file its owner reads and writes. */
const UNIX = 3 << 8;
const OWNER_FILE = (0o600 << 16) >>> 0;

/** The fields in order, each `[bytes, value]`, little-endian. */
function record(fields: readonly (readonly [2 | 4, number])[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

/** The archive's bytes. Throws a RangeError for a name that is not a map archive's, or twice. */
export function storedZip(files: readonly ZipFile[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  const names = new Set<string>();
  let offset = 0;
  for (const { name, data } of files) {
    // The whole name: `$` alone would let a line break follow it.
    if (FILE_NAME.exec(name)?.[0] !== name || names.has(name)) {
      throw new RangeError('not a file name of a map archive');
    }
    names.add(name);
    const label = new TextEncoder().encode(name);
    // What both headers say alike: version, flags, method 0, time, day, CRC, both sizes, name
    // length and no extra field.
    const shared = [
      [2, VERSION],
      [2, 0],
      [2, 0],
      [2, 0],
      [2, FIRST_DAY],
      [4, crc32(data)],
      [4, data.length],
      [4, data.length],
      [2, label.length],
      [2, 0],
    ] as const;
    const header = record([[4, 0x04034b50], ...shared]);
    parts.push(header, label, data);
    directory.push(
      record([
        [4, 0x02014b50],
        [2, UNIX | VERSION],
        ...shared,
        // No comment, disk 0, no internal attributes, then the mode and where the file starts.
        [2, 0],
        [2, 0],
        [2, 0],
        [4, OWNER_FILE],
        [4, offset],
      ]),
      label,
    );
    offset += header.length + label.length + data.length;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = record([
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, names.size],
    [2, names.size],
    [4, directorySize],
    [4, offset],
    [2, 0],
  ]);
  const zip = new Uint8Array(offset + directorySize + end.length);
  let at = 0;
  for (const part of [...parts, ...directory, end]) {
    zip.set(part, at);
    at += part.length;
  }
  return zip;
}
