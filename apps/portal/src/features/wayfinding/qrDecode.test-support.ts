/**
 * Reads a drawn QR code back (CMS-210), so a test can say what a phone would open and not only
 * that something was drawn. Written from the QR standard (ISO/IEC 18004), not from the library
 * that draws the code. It takes a clean code of error correction M, versions 1 to 12, in byte
 * mode, which is what `qrPath` draws of a link's address; anything else throws.
 */

/** Of each version, error correction M: data codewords of each block, and the alignment centres. */
const VERSIONS: Readonly<Record<number, { blocks: number[]; centres: number[] }>> = {
  1: { blocks: [16], centres: [] },
  2: { blocks: [28], centres: [6, 18] },
  3: { blocks: [44], centres: [6, 22] },
  4: { blocks: [32, 32], centres: [6, 26] },
  5: { blocks: [43, 43], centres: [6, 30] },
  6: { blocks: [27, 27, 27, 27], centres: [6, 34] },
  7: { blocks: [31, 31, 31, 31], centres: [6, 22, 38] },
  8: { blocks: [38, 38, 39, 39], centres: [6, 24, 42] },
  9: { blocks: [36, 36, 36, 37, 37], centres: [6, 26, 46] },
  10: { blocks: [43, 43, 43, 43, 44], centres: [6, 28, 50] },
  11: { blocks: [50, 51, 51, 51, 51], centres: [6, 30, 54] },
  12: { blocks: [36, 36, 36, 36, 36, 36, 37, 37], centres: [6, 32, 58] },
};

const MASKS: readonly ((row: number, col: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** The text of the code an SVG shows: its dark modules are the `M<x> <y>h1v1h-1z` of its path. */
export function decodeQr(svg: Element): string {
  const quiet = -Number(svg.getAttribute('viewBox')?.split(' ')[0]);
  const size = Number(svg.getAttribute('viewBox')?.split(' ')[2]) - 2 * quiet;
  const version = (size - 17) / 4;
  const shape = VERSIONS[version];
  if (shape === undefined) throw new Error(`a QR code of ${String(size)} modules is not read here`);
  const { blocks, centres } = shape;
  const dark = new Set(
    [...(svg.querySelector('path')?.getAttribute('d') ?? '').matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map(
      ([, x, y]) => `${String(y)},${String(x)}`,
    ),
  );
  const bit = (row: number, col: number): number =>
    dark.has(`${String(row)},${String(col)}`) ? 1 : 0;
  const number = (bits: readonly number[]): number => bits.reduce((sum, one) => sum * 2 + one, 0);

  // The format beside the top left finder: two bits of error correction, three of the mask.
  const format = number([0, 1, 2, 3, 4].map((col) => bit(8, col))) ^ 0b10101;
  if (format >> 3 !== 0) throw new Error('the code is not of error correction M');
  const mask = MASKS[format & 7];

  const last = size - 1;
  const isFunction = (row: number, col: number): boolean => {
    if (row === 6 || col === 6) return true;
    if (row <= 8 && (col <= 8 || col >= last - 7)) return true;
    if (row >= last - 7 && col <= 8) return true;
    if (version >= 7) {
      const [low, high] = row < col ? [row, col] : [col, row];
      if (low <= 5 && high >= last - 10 && high <= last - 8) return true;
    }
    return centres.some((r) =>
      centres.some((c) => {
        const onFinder =
          (r === 6 && c === 6) || (r === 6 && c === last - 6) || (r === last - 6 && c === 6);
        return !onFinder && Math.abs(row - r) <= 2 && Math.abs(col - c) <= 2;
      }),
    );
  };

  // The data, two columns at a time from the right, up and down by turns, past the timing column.
  const bits: number[] = [];
  let up = true;
  for (let right = last; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = up ? last - step : step;
      for (const col of [right, right - 1]) {
        if (!isFunction(row, col)) bits.push(bit(row, col) ^ (mask?.(row, col) === true ? 1 : 0));
      }
    }
    up = !up;
  }

  // The blocks' codewords are written by turns; put each block together again.
  const parts: number[][] = blocks.map(() => []);
  let at = 0;
  for (let index = 0; index < Math.max(...blocks); index += 1) {
    blocks.forEach((length, block) => {
      if (index >= length) return;
      parts[block]?.push(...bits.slice(at, at + 8));
      at += 8;
    });
  }
  const data = parts.flat();
  if (number(data.slice(0, 4)) !== 0b0100) throw new Error('the code is not in byte mode');
  const header = version <= 9 ? 12 : 20;
  const bytes = Array.from({ length: number(data.slice(4, header)) }, (_, index) =>
    number(data.slice(header + index * 8, header + index * 8 + 8)),
  );
  return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
}
