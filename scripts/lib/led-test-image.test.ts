import { describe, expect, it } from 'vitest';
import { decodePng } from './png.ts';
import { SizeError, ledTestImage, parseSize, sizeTextScale } from './led-test-image.ts';

const WHITE = [255, 255, 255];

describe('ledTestImage', () => {
  const png = decodePng(ledTestImage(768, 448));

  it('has the size, a white border, coloured corners, grid and black background', () => {
    expect([png.width, png.height]).toEqual([768, 448]);
    for (const [x, y] of [
      [0, 100],
      [767, 100],
      [100, 0],
      [100, 447],
      [0, 0],
      [767, 447],
    ] as const) {
      expect(png.pixel(x, y)).toEqual(WHITE);
    }
    expect(png.pixel(1, 1)).toEqual([255, 0, 0]);
    expect(png.pixel(766, 1)).toEqual([0, 255, 0]);
    expect(png.pixel(1, 446)).toEqual([0, 0, 255]);
    expect(png.pixel(766, 446)).toEqual([255, 255, 0]);
    expect(png.pixel(32, 50)).toEqual([96, 96, 96]);
    expect(png.pixel(50, 32)).toEqual([96, 96, 96]);
    expect(png.pixel(50, 50)).toEqual([0, 0, 0]);
  });

  it('draws the size text in the centre, and omits it when it does not fit', () => {
    let white = 0;
    for (let y = 150; y < 300; y += 1) {
      for (let x = 250; x < 520; x += 1) if (png.pixel(x, y)[0] === 255) white += 1;
    }
    expect(white).toBeGreaterThan(50);
    const tiny = decodePng(ledTestImage(16, 16));
    expect(tiny.pixel(8, 8)).toEqual([0, 0, 0]);
    expect(tiny.pixel(1, 1)).toEqual([255, 0, 0]);
    expect(sizeTextScale(16, 16)).toBe(0);
  });

  it.each([
    [64, 32],
    [64, 64],
    [64, 16],
    [448, 32],
  ])(
    'draws the size text at scale 1 on a small %i x %i wall, clear of the corner marks',
    (w, h) => {
      expect(sizeTextScale(w, h)).toBe(1);
      const small = decodePng(ledTestImage(w, h));
      let white = 0;
      for (let y = 1; y < h - 1; y += 1) {
        for (let x = 1; x < w - 1; x += 1)
          if (small.pixel(x, y)[0] === 255 && small.pixel(x, y)[2] === 255) white += 1;
      }
      expect(white).toBeGreaterThan(20);
      expect(small.pixel(1, 1)).toEqual([255, 0, 0]);
      expect(small.pixel(w - 2, h - 2)).toEqual([255, 255, 0]);
    },
  );

  it.each([
    [36, 16],
    [32, 32],
    [16, 448],
  ])('leaves the size text out where it cannot fit (%i x %i)', (w, h) => {
    expect(sizeTextScale(w, h)).toBe(0);
    const small = decodePng(ledTestImage(w, h));
    expect(small.pixel(w >> 1, (h >> 1) + 1)).not.toEqual(WHITE);
  });
});

describe('parseSize', () => {
  it('accepts two arguments or WxH', () => {
    expect(parseSize(['768', '448'])).toEqual({ width: 768, height: 448 });
    expect(parseSize(['768x448'])).toEqual({ width: 768, height: 448 });
    expect(parseSize(['768 448'])).toEqual({ width: 768, height: 448 });
    expect(parseSize(['8192', '16'])).toEqual({ width: 8192, height: 16 });
  });

  it.each([
    ['0', '448'],
    ['15', '448'],
    ['16385', '448'],
    ['8193', '448'],
    ['448', '8193'],
    ['7.5', '448'],
    ['abc', '448'],
    ['4097', '4097'],
  ])('refuses %s x %s', (w, h) => {
    expect(() => parseSize([w, h])).toThrow(SizeError);
  });
});
