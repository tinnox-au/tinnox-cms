import { describe, expect, it } from 'vitest';
import { decodePng } from './png.ts';
import { SizeError, ledTestImage, parseSize } from './led-test-image.ts';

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
  });
});

describe('parseSize', () => {
  it('accepts two arguments or WxH', () => {
    expect(parseSize(['768', '448'])).toEqual({ width: 768, height: 448 });
    expect(parseSize(['768x448'])).toEqual({ width: 768, height: 448 });
    expect(parseSize(['768 448'])).toEqual({ width: 768, height: 448 });
  });

  it.each([
    ['0', '448'],
    ['15', '448'],
    ['16385', '448'],
    ['7.5', '448'],
    ['abc', '448'],
    ['4097', '4097'],
  ])('refuses %s x %s', (w, h) => {
    expect(() => parseSize([w, h])).toThrow(SizeError);
  });
});
