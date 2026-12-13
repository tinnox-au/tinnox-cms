// Writes static/blocks.ttf: a tiny TrueType font where every printable character is a solid
// block. The dashboard page loads it with @font-face, so a heading drawn as blocks proves the web
// font loaded (a fallback font draws readable letters). Run: node make-font.mjs
import { writeFileSync } from 'node:fs';

const u16 = (n) => Buffer.from([(n >> 8) & 255, n & 255]);
const i16 = (n) => u16(n & 0xffff);
const u32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const cat = (...parts) => Buffer.concat(parts);
const pad4 = (buf) => cat(buf, Buffer.alloc((4 - (buf.length % 4)) % 4));
const sum32 = (buf) => {
  const padded = pad4(buf);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) sum = (sum + padded.readUInt32BE(i)) >>> 0;
  return sum;
};

// One rectangle contour, clockwise, as int16 deltas with no short-vector flags.
const box = cat(
  i16(1),
  i16(100),
  i16(0),
  i16(600),
  i16(700), // contours, bounding box
  u16(3),
  u16(0), // last point index of contour 0, instruction length
  Buffer.from([1, 1, 1, 1]), // all points on curve, 16-bit deltas
  i16(100),
  i16(0),
  i16(500),
  i16(0), // x deltas
  i16(0),
  i16(700),
  i16(0),
  i16(-700), // y deltas
);
const glyphs = [pad4(box), Buffer.alloc(0), pad4(box)]; // .notdef, space, block
const loca = [0];
for (const g of glyphs) loca.push(loca[loca.length - 1] + g.length);

const numGlyphs = 3;
const head = cat(
  u32(0x00010000),
  u32(0x00010000),
  u32(0),
  u32(0x5f0f3cf5),
  u16(3),
  u16(1000),
  Buffer.alloc(16), // created, modified
  i16(100),
  i16(0),
  i16(600),
  i16(700),
  u16(0),
  u16(8),
  i16(2),
  i16(1),
  i16(0),
);
const hhea = cat(
  u32(0x00010000),
  i16(800),
  i16(-200),
  i16(0),
  u16(700),
  i16(100),
  i16(100),
  i16(600),
  i16(1),
  i16(0),
  i16(0),
  Buffer.alloc(8),
  i16(0),
  u16(numGlyphs),
);
const maxp = cat(
  u32(0x00010000),
  u16(numGlyphs),
  u16(4),
  u16(1),
  u16(0),
  u16(0),
  u16(1),
  Buffer.alloc(18),
);
const hmtx = cat(u16(700), i16(100), u16(350), i16(0), u16(700), i16(100));
// Format 4: the space maps to glyph 1 by delta; every code from ! to ~ maps to glyph 2 through
// the glyph id array (94 entries), because a delta would give each code its own glyph.
const cmapSub = cat(
  u16(4),
  u16(40 + 94 * 2),
  u16(0),
  u16(6),
  u16(4),
  u16(1),
  u16(2),
  u16(0x20),
  u16(0x7e),
  u16(0xffff), // end codes
  u16(0), // reserved pad
  u16(0x20),
  u16(0x21),
  u16(0xffff), // start codes
  i16(1 - 0x20),
  i16(0),
  i16(1), // deltas
  u16(0),
  u16(4),
  u16(0), // range offsets: the second segment reads the array that follows
  ...Array.from({ length: 94 }, () => u16(2)),
);
const cmap = cat(u16(0), u16(1), u16(3), u16(1), u32(12), cmapSub);

const names = [
  'Blocks',
  'Regular',
  'Blocks Regular',
  'Blocks Regular',
  'Version 1.0',
  'BlocksRegular',
];
const strings = names.map((s) => Buffer.from(s, 'utf16le').swap16());
let offset = 0;
const records = strings.map((s, i) => {
  const rec = cat(u16(3), u16(1), u16(0x409), u16(i + 1), u16(s.length), u16(offset));
  offset += s.length;
  return rec;
});
const name = cat(u16(0), u16(names.length), u16(6 + 12 * names.length), ...records, ...strings);
const post = cat(u32(0x00030000), Buffer.alloc(4), i16(-100), i16(50), Buffer.alloc(20));
const os2 = cat(
  u16(4),
  i16(600),
  u16(400),
  u16(5),
  u16(0),
  Buffer.alloc(24), // version .. strikeout
  i16(0),
  Buffer.alloc(10),
  Buffer.alloc(16),
  Buffer.from('NONE'),
  u16(0x40),
  u16(0x20),
  u16(0x7e),
  i16(800),
  i16(-200),
  i16(0),
  u16(800),
  u16(200),
  Buffer.alloc(8),
  i16(500),
  i16(700),
  u16(0),
  u16(0x20),
  u16(1),
);

const tables = {
  'OS/2': os2,
  cmap,
  glyf: cat(...glyphs),
  head,
  hhea,
  hmtx,
  loca: cat(...loca.map(u32)),
  maxp,
  name,
  post,
};
const tags = Object.keys(tables).sort();
let pos = 12 + 16 * tags.length;
const directory = [];
const bodies = [];
for (const tag of tags) {
  directory.push(cat(Buffer.from(tag), u32(sum32(tables[tag])), u32(pos), u32(tables[tag].length)));
  bodies.push(pad4(tables[tag]));
  pos += bodies[bodies.length - 1].length;
}
const header = cat(
  u32(0x00010000),
  u16(tags.length),
  u16(128),
  u16(3),
  u16(tags.length * 16 - 128),
);
const font = cat(header, ...directory, ...bodies);
// head.checkSumAdjustment sits 8 bytes into the head table.
const headAt =
  12 +
  16 * tags.length +
  tags.slice(0, tags.indexOf('head')).reduce((n, t) => n + pad4(tables[t]).length, 0);
font.writeUInt32BE((0xb1b0afba - sum32(font)) >>> 0, headAt + 8);
writeFileSync(new URL('./static/blocks.ttf', import.meta.url), font);
console.log(`static/blocks.ttf: ${font.length} bytes`);
