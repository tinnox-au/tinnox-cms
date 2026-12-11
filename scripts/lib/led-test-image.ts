// The wall-size test image of the LED install runbook (docs/led-install-runbook.md): installers
// upload it as ordinary media and publish it as a playlist to check an LED wall's crop. Pure
// logic; scripts/led-test-image.ts is the CLI.
import { ABSOLUTE, DEFAULT_LIMITS } from '@tinnox/contracts';
import { encodePng, type Rgb } from './png.ts';

// The image is uploaded as media, so it stays inside what the media worker accepts by default
// (apps/media-worker/src/inspect.ts) as well as inside a canvas; the area is also held to what
// the encoder builds in memory comfortably.
const MIN_SIDE = ABSOLUTE.minCanvasSidePx;
const MAX_SIDE = Math.min(ABSOLUTE.maxCanvasSidePx, DEFAULT_LIMITS.maxImageSidePx);
const MAX_AREA = Math.min(4096 * 4096, DEFAULT_LIMITS.maxImagePixels);

export const USAGE = `Usage: npm run led-test-image -- <width> <height> [--out <file>]
       npm run led-test-image -- <width>x<height> [--out <file>]
Writes a PNG test pattern of exactly that size (${MIN_SIDE} to ${MAX_SIDE} px a side,
at most ${MAX_AREA} pixels): black, grey 16 px grid, white border, coloured corner marks
(top-left red, top-right green, bottom-left blue, bottom-right yellow) and the size as text.
The size text is left out on a wall too small to hold it clear of the corner marks (under
about 13 px high or 35 px wide for a five-character size); the command says so.
Default file: led-test-<width>x<height>.png in the current directory.`;

export class SizeError extends Error {}

/** Parses `[width, height]` or `["WxH"]` (also "W H" in one string) into a checked size. */
export function parseSize(parts: readonly string[]): { width: number; height: number } {
  const tokens = parts.flatMap((p) => p.trim().split(/[x\s]+/i)).filter((t) => t !== '');
  if (tokens.length !== 2)
    throw new SizeError('Give the size as <width> <height> or <width>x<height>.');
  const [width, height] = tokens.map((t) => {
    if (!/^\d+$/.test(t)) throw new SizeError(`"${t}" is not a whole number of pixels.`);
    return Number(t);
  }) as [number, number];
  for (const [name, v] of [
    ['Width', width],
    ['Height', height],
  ] as const) {
    if (v < MIN_SIDE || v > MAX_SIDE) {
      throw new SizeError(`${name} ${v} is outside ${MIN_SIDE} to ${MAX_SIDE} px.`);
    }
  }
  if (width * height > MAX_AREA) {
    throw new SizeError(`${width}x${height} is over ${MAX_AREA} pixels; use a smaller size.`);
  }
  return { width, height };
}

const BLACK: Rgb = [0, 0, 0];
const GREY: Rgb = [96, 96, 96];
const WHITE: Rgb = [255, 255, 255];

// 5x7 glyphs, one string per row, '#' set.
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  x: ['.....', '.....', '#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
};

const PAD = 2;

function markSize(width: number, height: number): number {
  return Math.max(1, Math.min(8, Math.floor((width - 2) / 4), Math.floor((height - 2) / 4)));
}

/**
 * The scale the size text is drawn at: the largest that keeps its box within half the width and
 * a third of the height; on a small wall scale 1, if the box fits inside the border clear of the
 * corner marks; otherwise 0, and the text is left out.
 */
export function sizeTextScale(width: number, height: number): number {
  const textCols = `${width}x${height}`.length * 6 - 1;
  let scale = 0;
  for (let s = 1; textCols * s + 2 * PAD <= width / 2 && 7 * s + 2 * PAD <= height / 3; s += 1) {
    scale = s;
  }
  if (scale > 0) return scale;
  const boxW = textCols + 2 * PAD;
  const boxH = 7 + 2 * PAD;
  if (boxW > width - 2 || boxH > height - 2) return 0;
  const mark = markSize(width, height);
  const clear = Math.floor((width - boxW) / 2) > mark || Math.floor((height - boxH) / 2) > mark;
  return clear ? 1 : 0;
}

/** The PNG of the test pattern for a wall of `width` x `height` pixels. */
export function ledTestImage(width: number, height: number): Buffer {
  const mark = markSize(width, height);
  const label = `${width}x${height}`;
  const textCols = label.length * 6 - 1;
  const scale = sizeTextScale(width, height);
  const boxW = scale > 0 ? textCols * scale + 2 * PAD : 0;
  const boxH = scale > 0 ? 7 * scale + 2 * PAD : 0;
  const boxX = Math.floor((width - boxW) / 2);
  const boxY = Math.floor((height - boxH) / 2);

  const textAt = (x: number, y: number): boolean => {
    const col = Math.floor((x - boxX - PAD) / scale);
    const row = Math.floor((y - boxY - PAD) / scale);
    if (col < 0 || row < 0 || row > 6 || col >= textCols || col % 6 === 5) return false;
    return GLYPHS[label[Math.floor(col / 6)] ?? '']?.[row]?.[col % 6] === '#';
  };

  return encodePng(width, height, (x, y) => {
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return WHITE;
    const left = x <= mark;
    const right = x >= width - 1 - mark;
    const top = y <= mark;
    const bottom = y >= height - 1 - mark;
    if (top && left) return [255, 0, 0];
    if (top && right) return [0, 255, 0];
    if (bottom && left) return [0, 0, 255];
    if (bottom && right) return [255, 255, 0];
    if (scale > 0 && x >= boxX && x < boxX + boxW && y >= boxY && y < boxY + boxH) {
      return textAt(x, y) ? WHITE : BLACK;
    }
    return x % 16 === 0 || y % 16 === 0 ? GREY : BLACK;
  });
}
